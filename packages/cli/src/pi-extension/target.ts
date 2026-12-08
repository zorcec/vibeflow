/**
 * Should this pi session attach its agent to the board — and if not, exactly
 * why not?
 *
 * PURE ON PURPOSE. The wiring (walking up for `.vibeflow`, reading auth,
 * opening the socket) is I/O and belongs to the extension factory; the
 * decision is an expression over five inputs, so every skip reason is a red
 * test instead of a behaviour somebody has to remember. This mirrors
 * `agent-stream-setting.ts`, which made the same call for `agents chat`.
 *
 * THE RULE, IN ORDER (first match wins, and the order is the point):
 *  1. a non-interactive pi never attaches — `json`/`print` write a document or
 *     a stream of text, and a socket in that mode is a leak nobody can see;
 *  2. the operator's kill switch (`VIBEFLOW_PI_EXTENSION=off`) beats config,
 *     because an env var is how a person disables one run without editing files;
 *  3. no `.vibeflow` up-tree = not a vibeflow project = nothing to attach to;
 *  4. the project is local but has no credential for its pinned board
 *     (`unlinked`) — attaching would fail every handshake;
 *  5. the project opted out in `.vibeflow/config.json`.
 *
 * ABSENT IS ON (`stream` missing, or `stream: {}`): this is an opt-OUT switch,
 * the same decision the owner made for `agents chat` on 2026-12-07. A missing
 * value is not a missing feature.
 */

/** `.vibeflow/config.json`'s `stream` field, in either legal shape (D4). */
export type StreamConfig = boolean | { extension?: boolean; input?: "on" | "off" } | undefined;

/** What the caller resolved about this project's board. */
export type ProjectAuth =
  | { kind: "local" }
  | { kind: "saas"; apiUrl: string; workspaceId: string }
  | { kind: "unlinked" };

export interface ExtensionTargetInput {
  /** The `.vibeflow` owner found by walking up from `cwd`; `null` = none. */
  projectDir: string | null;
  /** pi's session mode: `tui`, `rpc`, `json`, `print`. */
  mode: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Parsed `.vibeflow/config.json` `stream` field. */
  stream: StreamConfig;
  auth: ProjectAuth;
  /** The local board's port — only used when `auth.kind === "local"`. */
  localPort?: number;
}

export type ExtensionSkipReason =
  | "mode"
  | "env"
  | "no-project"
  | "unlinked"
  | "disabled";

export type ExtensionTarget =
  | {
      ok: true;
      projectDir: string;
      /** Which board the socket points at. */
      target: "local" | "online";
      /** `ws(s)://…/api/v0/stream/agent` or `…/api/stream/agent`. */
      socketUrl: string;
      /** Typing from the board into this session: opt-in, default off. */
      input: "on" | "off";
    }
  | { ok: false; skip: ExtensionSkipReason; detail: string };

/** Modes that never attach: they do not run an interactive session. */
const NON_INTERACTIVE_MODES = new Set(["json", "print"]);

/** The env kill switch, as a person would type it. */
const ENV_OFF = new Set(["off", "0", "false", "no"]);

/**
 * Normalise the two legal `stream` shapes into two booleans. Exported because
 * the CLI's own reader needs the same answer, and two readers must not drift.
 */
export function readStreamConfig(stream: StreamConfig): { extension: boolean; input: "on" | "off" } {
  if (stream === undefined) return { extension: true, input: "off" };
  if (typeof stream === "boolean") return { extension: stream, input: "off" };
  return { extension: stream.extension ?? true, input: stream.input ?? "off" };
}

/**
 * `https://app.vibeflow.tools` → `wss://app.vibeflow.tools/api/v0/stream/agent`.
 * The hosted board serves the stream under `/api/v0` (v0 is the only version
 * that exists here); a `/api/stream` path would 404 there.
 */
export function onlineSocketUrl(apiUrl: string): string {
  const trimmed = apiUrl.replace(/\/+$/, "");
  const ws = trimmed.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");
  return `${ws}/api/v0/stream/agent`;
}

/** The local board is unauthenticated but still WebSocket-guarded by origin. */
export function localSocketUrl(port: number): string {
  // Loopback only: the local board is a plain ws server by design (no TLS
  // certificate for 127.0.0.1), and the socket never leaves the machine.
  return `ws://127.0.0.1:${port}/api/stream/agent`; // nosemgrep: javascript.lang.security.detect-insecure-websocket.detect-insecure-websocket
}

export function resolveExtensionTarget(input: ExtensionTargetInput): ExtensionTarget {
  const { mode, env, stream, auth, projectDir } = input;

  if (NON_INTERACTIVE_MODES.has(mode)) {
    return { ok: false, skip: "mode", detail: `mode "${mode}" has no interactive session` };
  }

  const kill = env.VIBEFLOW_PI_EXTENSION;
  if (kill !== undefined && ENV_OFF.has(kill.trim().toLowerCase())) {
    return { ok: false, skip: "env", detail: "VIBEFLOW_PI_EXTENSION=off" };
  }

  if (projectDir === null) {
    return { ok: false, skip: "no-project", detail: "no .vibeflow directory above cwd" };
  }

  if (auth.kind === "unlinked") {
    return {
      ok: false,
      skip: "unlinked",
      detail: "project pins a board but has no credential — run `vibeflow login`",
    };
  }

  const { extension, input: inputMode } = readStreamConfig(stream);
  if (!extension) {
    return { ok: false, skip: "disabled", detail: "stream.extension is false in .vibeflow/config.json" };
  }

  if (auth.kind === "saas") {
    return {
      ok: true,
      projectDir,
      target: "online",
      socketUrl: onlineSocketUrl(auth.apiUrl),
      input: inputMode,
    };
  }

  // A local attach needs the board's port; without it there is no endpoint to
  // dial, and guessing 3700 is how a second project silently joins the first.
  if (input.localPort === undefined) {
    return { ok: false, skip: "no-project", detail: "local board port unknown" };
  }

  return {
    ok: true,
    projectDir,
    target: "local",
    socketUrl: localSocketUrl(input.localPort),
    input: inputMode,
  };
}
