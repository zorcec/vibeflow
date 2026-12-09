/**
 * The extension's REAL dependency readers — deliberately standalone.
 *
 * WHY NOT IMPORT THE CLI'S OWN READERS: `core/types.ts` imports values from
 * `@vibeflow-tools/api-core`, which brings zod into the graph. Measured: the
 * extension bundle went from ~130 KB to **1.24 MB / 677 zod references** just by
 * importing `readConfig`, `readProjectPointer` and `readCredential`. pi loads
 * this file on every session start, so that difference is startup cost, not
 * vanity. Everything below touches only JSON files that already exist:
 *
 *   <projectDir>/.vibeflow/config.json     → port, stream
 *   <projectDir>/.vibeflow/settings.json   → { workspace: { apiUrl, id } }
 *   ~/.vibeflow/credentials.json           → { "<apiUrl>": { token, ... } }
 *   $VIBEFLOW_API_URL                      → which board (default production)
 *
 * THE COST, STATED: these four readers can drift from the CLI's. That is what
 * `pi-extension-real-deps-parity.test.ts` is for — it compares them against the
 * real implementations, so a divergence is a red test rather than a mystery in
 * production. Keep them dumb; keep the parity test honest.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionWiringDeps } from "./index.js";
import type { ProjectAuth, StreamConfig } from "./target.js";

/** Mirrors `core/types.ts` (asserted by the parity test, not imported here). */
export const PROTO_DIR = ".vibeflow";

/** Mirrors `core/api-url.ts`'s default. */
export const DEFAULT_API_URL = "https://app.vibeflow.tools";

/** Read a JSON object, or `null` for missing/broken/non-object files. */
function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The same scheme/protocol guard the CLI applies, without its dependencies. */
export function apiUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.VIBEFLOW_API_URL ?? DEFAULT_API_URL;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return DEFAULT_API_URL;
    return raw.replace(/\/+$/, "");
  } catch {
    return DEFAULT_API_URL;
  }
}

/** Trailing slashes off and host lowercased — enough to compare two board URLs. */
export function normalizeApiUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return trimmed;
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return trimmed;
  }
}

/** Read `<projectDir>/.vibeflow/config.json`'s two fields the extension needs. */
export function readProjectConfig(projectDir: string): { stream: StreamConfig; port: number } {
  const config = readJsonObject(join(projectDir, PROTO_DIR, "config.json"));
  const port = config?.["port"];
  return {
    stream: config?.["stream"] as StreamConfig,
    // `0` would be a port nobody chose; the resolver refuses a missing one.
    port: typeof port === "number" && port > 0 ? port : 0,
  };
}

/** The pinned board, from `.vibeflow/settings.json`'s `workspace` key. */
export function readProjectBoard(projectDir: string): { apiUrl: string; id: string } | null {
  const settings = readJsonObject(join(projectDir, PROTO_DIR, "settings.json"));
  const workspace = settings?.["workspace"];
  if (typeof workspace !== "object" || workspace === null) return null;
  const { apiUrl, id } = workspace as { apiUrl?: unknown; id?: unknown };
  if (typeof apiUrl !== "string" || typeof id !== "string") return null;
  return { apiUrl, id };
}

/** The stored credential for a board, if any. */
export function readBoardToken(apiUrl: string, home: string = homedir()): string | null {
  const credentials = readJsonObject(join(home, PROTO_DIR, "credentials.json"));
  if (credentials === null) return null;
  const wanted = normalizeApiUrl(apiUrl);
  for (const [key, value] of Object.entries(credentials)) {
    if (normalizeApiUrl(key) !== wanted) continue;
    const token = (value as { token?: unknown } | null)?.token;
    if (typeof token === "string" && token.length > 0) return token;
  }
  return null;
}

/** Walk up from cwd for the `.vibeflow` owner. */
export function findProjectDir(cwd: string): string | null {
  let dir = cwd;
  for (;;) {
    if (existsSync(join(dir, PROTO_DIR, "config.json"))) return dir;
    const parent = join(dir, "..");
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The wiring, wired to the readers above and nothing else. */
export const REAL_DEPS: ExtensionWiringDeps = {
  findProjectDir,
  readProject: readProjectConfig,
  readBoard: readProjectBoard,
  async resolveAuth(projectDir: string): Promise<{ auth: ProjectAuth; token: string | null }> {
    const board = readProjectBoard(projectDir);
    if (board === null) {
      // A local board is unauthenticated — but the hello contract still demands a
      // NON-EMPTY token (`streamAgentHelloSchema`: `z.string().min(1)`) and closes
      // the socket otherwise. `agents chat` sends a random UUID for exactly this
      // reason; an empty string here cost an hour of "connection closed" loops.
      return { auth: { kind: "local" }, token: randomUUID() };
    }
    const apiUrl = apiUrlFromEnv();
    if (normalizeApiUrl(board.apiUrl) !== normalizeApiUrl(apiUrl)) {
      // Linked to a board this CLI is not pointed at: a credential for the
      // OTHER board must never be sent here.
      return { auth: { kind: "unlinked" }, token: null };
    }
    const token = readBoardToken(apiUrl);
    if (token === null) return { auth: { kind: "unlinked" }, token: null };
    return { auth: { kind: "saas", apiUrl, workspaceId: board.id }, token };
  },
};
