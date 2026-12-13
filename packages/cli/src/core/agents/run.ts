/**
 * `vibeflow agents run` — the attach an operator STARTS AND FORGETS (P4-1).
 *
 * WHY THIS EXISTS ON TOP OF `agents chat`: chat is a conversation command (flag
 * salad, a JSON envelope, notes on stderr); run is the one line an operator
 * reads once and then stops thinking about. It presents an agent (registering
 * the row when the name is new), holds the same chat/stream attach, prints
 * exactly ONE line of state, and on Ctrl-C or SIGTERM leaves NOTHING behind: the
 * socket is closed, the presence is gone by construction (a socket IS presence),
 * and the project's attach lock is already cleared.
 *
 * WHAT IT IS NOT — and this is the design, not a missing feature:
 *   - **Not a daemon.** It does not fork, detach, double-fork or write a pidfile
 *     of its own. The shell's process management (foreground, `&`, systemd, a
 *     terminal tab) is the supervisor; inventing a second one would fight it.
 *   - **Not a harness.** It spawns no `pi`: the harness the operator is sitting
 *     in is the harness. `agents run` only makes this machine's terminal
 *     PRESENT on the board (the same socket `agents chat` opens), which is what
 *     a row needs to be clickable and what a chat needs to reach a human.
 *   - **Deregistering is NOT deleting the row.** ADR-0008: a row is the durable
 *     identity, presence is computed at read time and never stored. So "clean
 *     exit" means the socket closes and the board stops listing the agent as
 *     live — never that the registry loses an agent a human created.
 *
 * THE LOCK IS THE ONE-ATTACH RULE, reused verbatim (`.vibeflow/pi-extension.lock`,
 * the file the pi extension writes). A second `agents run` in the same project
 * refuses `STREAM_EXTENSION_ATTACHED` naming the holder, `--force` is the
 * deliberate override, and a dead holder's file is removed on read — a ghost can
 * never block a real attach.
 */
import type { AgentErrorCode, AgentRole } from "@vibeflow-tools/shared";
import {
  clearExtensionLock,
  readExtensionLock,
  writeExtensionLock,
  type ExtensionLock,
} from "../../pi-extension/lock.js";
import { readStreamConfig, type StreamConfig } from "../../pi-extension/target.js";
import {
  AgentRegistryError,
  addAgent,
  findAgentByName,
  updateAgent,
} from "./registry.js";
import {
  createStreamAdapter,
  type StreamAdapter,
  type StreamAdapterOptions,
} from "./stream-adapter.js";

/**
 * The refusal codes this command can produce, all named for the fix.
 *
 * The registry's own codes ride through UNCHANGED (`AgentErrorCode`): a code
 * this command invents for a registry refusal is a code that can disagree with
 * the same refusal on the route, which is how `AGENT_NAME_INVALID` used to
 * arrive as `AGENT_NAME_TAKEN` here (ticket broce76v).
 */
export type AgentRunRefusalCode =
  | "STREAM_EXTENSION_ATTACHED"
  | "STREAM_ATTACH_FAILED"
  | "AGENT_REGISTRY_UNREADABLE"
  | AgentErrorCode;

export interface AgentRunRefusal {
  ok: false;
  code: AgentRunRefusalCode;
  message: string;
  suggestion: string;
}

export interface AgentRunStarted {
  ok: true;
  /** The name the board will show — the registry row's spelling when there is one. */
  agent: string;
  /** True when THIS run created the row (a new name), false when it presented one. */
  registered: boolean;
  /** The row's role when it is registered, else null (an unregistered identity). */
  role: AgentRole | null;
  /**
   * The harness version the row now carries (P4-3), or null when it is not
   * knowable. A ROW FACT, never presence: an absent version means "unmeasured",
   * so every surface renders "unknown" rather than inventing a number.
   */
  harnessVersion: string | null;
  input: "on" | "off";
  target: "local" | "online";
  /** The ONE line of state. Empty when `announce` is false. */
  line: string;
  /**
   * Stop everything, idempotent: close the socket, then release the lock. Safe
   * to call twice (SIGINT followed by SIGTERM is one shutdown, not two).
   */
  stop: () => void;
}

export type AgentRunResult = AgentRunStarted | AgentRunRefusal;

/** Seams. Every one of them is a filesystem/process boundary a test must not touch. */
export interface AgentRunDeps {
  createAdapter: (options: StreamAdapterOptions) => StreamAdapter;
  readLock: (projectDir: string) => ExtensionLock | null;
  writeLock: (projectDir: string, lock: { pid: number; agent: string }) => void;
  clearLock: (projectDir: string, pid: number) => void;
  print: (line: string) => void;
}

const defaultDeps: AgentRunDeps = {
  createAdapter: createStreamAdapter,
  readLock: readExtensionLock,
  writeLock: writeExtensionLock,
  clearLock: clearExtensionLock,
  print: (line) => process.stdout.write(`${line}\n`),
};

export interface StartAgentRunOptions {
  projectDir: string;
  /**
   * The registry name to present. Absent = present the machine identity without
   * registering anything (the same `pi-<pid>`/`$VIBEFLOW_ACTOR` identity the
   * rest of the CLI stamps on writes).
   */
  name?: string | undefined;
  /** Role used only when this run registers a NEW row (default worker). */
  role?: AgentRole | undefined;
  /** `ws://…/api/stream/agent` or the hosted twin — resolved by the caller. */
  url: string;
  /** The attach credential: hosted PAT, or a per-run UUID on a local board. */
  token: string;
  target: "local" | "online";
  input: "on" | "off";
  /** `--force`: attach even when this project is already attached. */
  force?: boolean | undefined;
  /** False for `--quiet` / `--json`: hold the line, print nothing. */
  announce?: boolean | undefined;
  /** Called AFTER the socket is closed and the lock released, on a server close. */
  onFinished?: ((reason: string) => void) | undefined;
  /** Agent identity fallback when `name` is absent; the caller resolves it. */
  identityName?: string | undefined;
  /**
   * The harness version this run reports (`resolveHarnessVersion`). Recorded on
   * a NEW row, REFRESHED on an existing one — the attach is the `hello`, so it
   * is where drift becomes visible. `null`/absent never overwrites a known
   * version: "we could not ask" is not "the version changed".
   */
  harnessVersion?: string | null | undefined;
  pid?: number | undefined;
  /** Diagnostics channel (stderr on the CLI) — never the protocol. */
  log?: ((line: string) => void) | undefined;
  deps?: Partial<AgentRunDeps> | undefined;
}

/**
 * The ONE line. Pure, so the wording is a red test rather than a habit.
 *
 * `view-only` names the SETTING, not just the state ("stream.input off"), because
 * the operator's next question is always "which file do I fix".
 */
export function agentRunLine(input: {
  agent: string;
  target: "local" | "online";
  input: "on" | "off";
  pid: number;
  registered: boolean;
  role: AgentRole | null;
}): string {
  const board = input.target === "local" ? "local board" : "online board";
  const typing =
    input.input === "on" ? "input on" : "view-only (stream.input off)";
  const parts = [input.agent, board, typing, `pid ${input.pid}`];
  if (input.registered) parts.push(`registered (${input.role ?? "worker"})`);
  parts.push("Ctrl-C to stop");
  return parts.join(" · ");
}

/**
 * The typing permission for this run: an explicit `--input` wins, otherwise the
 * project's own `stream.input` (absent = off, the shipped default).
 *
 * OFF IS THE DEFAULT AND THE LINE SAYS SO. The alternative — inheriting chat's
 * `--input` default of "on" — would silently widen a project that never opted
 * in, which is the one direction this permission must never drift.
 */
export function resolveRunInputMode(input: {
  flag?: "on" | "off" | undefined;
  stored: StreamConfig;
}): "on" | "off" {
  if (input.flag !== undefined) return input.flag;
  return readStreamConfig(input.stored).input;
}

/** Fall out of an `AgentRegistryError` with the code the refusal must carry. */
function registryRefusal(err: unknown): AgentRunRefusal | null {
  if (err instanceof AgentRegistryError) {
    // The CODE travels unchanged. Collapsing everything but ORCHESTRATOR_EXISTS
    // into AGENT_NAME_TAKEN made `agents run --name "   "` report a conflict
    // that did not exist — the same lie the route told (ticket broce76v).
    return {
      ok: false,
      code: err.code,
      message: err.message,
      suggestion:
        err.code === "ORCHESTRATOR_EXISTS"
          ? "One front door per board: `vibeflow agents promote <name>` swaps it in one write."
          : err.code === "AGENT_NAME_INVALID"
            ? "Use a name of 1–64 characters after trimming, with no control characters."
            : "Names are identifiers — an existing name is a different agent, not a second one.",
    };
  }
  return null;
}

/**
 * Start the attach. Resolves once the board has acknowledged the registration.
 *
 * ORDER IS THE POINT: lock read → register/present the row → CLAIM the lock →
 * attach. The lock is claimed BEFORE the socket opens so two `agents run`s racing
 * in one project cannot both attach; the claim is released if the attach then
 * fails, because a lock left behind by a board that was not listening is
 * exactly the stale-lock bug Ctrl-C is supposed to stop causing.
 *
 * `--force` ATTACHES WITHOUT STEALING THE CLAIM: when a live holder exists, the
 * forced run leaves the survivor's lock exactly where it is (it is the
 * survivor's to release), so `--force` cannot turn the first agent's clean exit
 * into somebody else's stale lock. With no holder, --force is simply a plain
 * attach and claims like any other.
 */
export async function startAgentRun(
  options: StartAgentRunOptions,
): Promise<AgentRunResult> {
  const deps: AgentRunDeps = { ...defaultDeps, ...options.deps };
  const pid = options.pid ?? process.pid;
  const log = options.log ?? (() => {});

  // 1. ONE ATTACH PER PROJECT (decision D2) — the same lock the pi extension holds.
  //    Read unconditionally: the read is also what reaps a DEAD holder's file,
  //    so a ghost can never block a real attach (and --force needs to know
  //    whether a survivor is out there whose claim it must not take).
  const holder = deps.readLock(options.projectDir);
  if (holder !== null && options.force !== true) {
    return {
      ok: false,
      code: "STREAM_EXTENSION_ATTACHED",
      message:
        `This project is already attached as ${holder.agent || `pid ${holder.pid}`}` +
        ` (pid ${holder.pid}) — one attach per project.`,
      suggestion:
        "Stop that process (Ctrl-C), then start again. Pass --force only when the second agent is deliberate.",
    };
  }
  /** Only an attach that OWNS the project writes (and later removes) the claim. */
  const claiming = holder === null;

  // 2. PRESENT THE AGENT — register a new name, never a second row for a name
  //    that already exists (`addAgent` is the uniqueness authority; a local
  //    registry row is board state, so a duplicate is a refusal, not a merge).
  let agent = options.name?.trim() || options.identityName?.trim() || "";
  if (agent === "") agent = `cli-${pid}`;
  let registered = false;
  let role: AgentRole | null = null;
  let harnessVersion: string | null = options.harnessVersion ?? null;
  if (options.name !== undefined && options.name.trim() !== "") {
    const wanted = options.name.trim();
    try {
      // Read + write are ONE failure surface: a corrupt registry must come back
      // as a NAMED refusal, not an uncaught throw (found by the unit suite — the
      // lookup threw before the write path was ever reached).
      const existing = findAgentByName(options.projectDir, wanted);
      if (existing !== null) {
        // The ROW's spelling wins: the socket's agent name is what the roster
        // matches against `live`, and "Ada" vs "ada" would be a dot on nobody.
        agent = existing.name;
        role = existing.role;
        // REFRESH ON HELLO (P4-3): the row keeps reporting the harness it was
        // created with until an attach measures it again, so "Ada pi 1.5.0"
        // never silently means "Ada pi 1.6.2 since last Tuesday".
        const reported = options.harnessVersion ?? null;
        if (reported !== null && reported !== existing.harnessVersion) {
          harnessVersion = updateAgent(options.projectDir, existing.id, {
            harnessVersion: reported,
          }).harnessVersion;
        } else {
          // Keep what the row knows — a probe that could not run must not erase
          // a version a previous attach measured.
          harnessVersion = existing.harnessVersion;
        }
      } else {
        const row = addAgent(options.projectDir, {
          name: wanted,
          harness: "pi",
          harnessVersion,
          ...(options.role !== undefined ? { role: options.role } : {}),
        });
        agent = row.name;
        role = row.role;
        harnessVersion = row.harnessVersion;
        registered = true;
      }
    } catch (err) {
      const refusal = registryRefusal(err);
      if (refusal !== null) return refusal;
      return {
        ok: false,
        code: "AGENT_REGISTRY_UNREADABLE",
        message: err instanceof Error ? err.message : String(err),
        suggestion:
          "Fix or remove the file — the registry is never silently replaced, because that would delete agents a human created.",
      };
    }
  }

  // 3. CLAIM the attach before the socket opens (see the ordering note above).
  if (claiming) deps.writeLock(options.projectDir, { pid, agent });

  let stopped = false;
  let adapter: StreamAdapter | null = null;
  /** Idempotent teardown: socket first, then OUR claim on the project. */
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    try {
      adapter?.stop();
    } finally {
      // Only release a claim WE took: a --force second agent never took one, and
      // `clearLock` is pid-guarded anyway, so a survivor keeps its own file.
      if (claiming) deps.clearLock(options.projectDir, pid);
    }
  };

  adapter = deps.createAdapter({
    url: options.url,
    token: options.token,
    agent,
    pid,
    ...(options.input === "off" ? { input: "off" as const } : {}),
    cwd: options.projectDir,
    // Attaching IS watching: the row in the Watching popover and the chat are
    // one presence (owner, 2026-12-07), so run holds the follower row too.
    follower: {
      projectDir: options.projectDir,
      target: options.target === "online" ? ("online" as const) : ("local" as const),
    },
    log,
    // The server closing the socket for good is a shutdown too: clean up
    // FIRST, then let the caller decide what to print and how to exit. A
    // survivor that kept the lock after the board went away would make the
    // next start refuse for a project nobody is attached to.
    onFinished: (reason: string) => {
      stop();
      options.onFinished?.(reason);
    },
  });

  try {
    await adapter.start();
  } catch (err) {
    // A board that is not listening is a refusal, and it must not leave the
    // lock behind — that is the stale-lock-after-Ctrl-C bug in its other form.
    stop();
    return {
      ok: false,
      code: "STREAM_ATTACH_FAILED",
      message: err instanceof Error ? err.message : String(err),
      suggestion:
        "Is the board running? Start it with `vibeflow serve`, then run this again.",
    };
  }

  // The ONE line is built either way: `--quiet` suppresses the PRINT, not the
  // state, so `--json` can carry the same sentence in its payload.
  const line = agentRunLine({
    agent,
    target: options.target,
    input: options.input,
    pid,
    registered,
    role,
  });
  if (options.announce !== false) deps.print(line);

  return {
    ok: true,
    agent,
    registered,
    role,
    harnessVersion,
    input: options.input,
    target: options.target,
    line,
    stop,
  };
}
