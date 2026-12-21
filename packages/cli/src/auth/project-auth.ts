import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { PROTO_DIR } from "../core/types.js";
import { getApiUrl } from "../core/api-url.js";
import {
  getCredentialsPath,
  normalizeApiUrl,
  readCredential,
} from "./credentials.js";
import {
  getProjectPointerPath,
  readProjectPointer,
} from "./project-pointer.js";
import { getLegacyTokenPath } from "./token.js";

/**
 * Project-scoped auth resolution (ADR-0005).
 *
 * ONE function, used everywhere the old global `getMode()` was used:
 *
 *   explicit `--project <dir>` / positional dir (resolved by the caller)
 *     → `<project>/.vibeflow/settings.json` workspace pointer
 *       → credential for that apiUrl
 *         → saas; otherwise local.
 *
 * The pointer picks the board; the credential only proves account
 * identity (ADR-0005). The credential store is keyed by apiUrl (ONE
 * entry per host), so `cred.workspaceId` is advisory metadata — a
 * default for future links — and a mismatch with this project's pointer
 * never unlinks the project: two linked projects on two boards of one
 * account share one credential and each resolve saas on their own board.
 *
 * A project that declares nothing is local, even when the credential
 * store holds entries for other projects — a global credential is never
 * consulted for a pointer-less project. A pointer whose credential is
 * missing resolves `unlinked`: the CLI maps that to local-with-a-notice,
 * the MCP server to a NOT_CONNECTED refusal — never to another
 * project's token, never to silent local.
 */

export type ProjectAuthMode = "local" | "saas";

export interface ProjectAuth {
  mode: ProjectAuthMode;
  /** Pointer present but no usable credential for it. */
  unlinked: boolean;
  token: string | null;
  workspaceId: string | null;
  /** Effective apiUrl the lookup ran against. */
  apiUrl: string;
  projectDir: string;
  /** One-line human explanation when the resolution is noteworthy. */
  notice: string | null;
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export async function resolveProjectAuth(
  projectDir: string,
  opts?: { apiUrl?: string },
): Promise<ProjectAuth> {
  const abs = resolve(projectDir);
  const apiUrl = opts?.apiUrl ?? getApiUrl();
  const base = {
    apiUrl,
    projectDir: abs,
  };
  await warnLegacyTokenOnce();
  let pointer: { apiUrl: string; id: string } | null = null;
  try {
    pointer = readProjectPointer(abs);
  } catch {
    pointer = null;
  }
  if (!pointer) {
    // A DIRECTORY THAT CARRIES ITS OWN `.vibeflow` STORE IS A PROJECT OF ITS
    // OWN (ticket jtpq1sf10m3zxl8flrhu14hv): it declares no link, so it is
    // LOCAL and must never inherit an enclosing project's board pointer —
    // `demo-board` nested in an online repository is its own local board.
    if (hasOwnStore(abs)) {
      return {
        ...base,
        mode: "local",
        unlinked: false,
        token: null,
        workspaceId: null,
        notice: null,
      };
    }
    // WALK UP, like git (ticket jnvy30lo180ttvxklp0m9vai). A CLI started inside
    // a subdirectory of a project is still IN that project: without this, a
    // follower launched with cwd=<repo>/packages/cli read no pointer, sent no
    // credential, got HTTP 403 from the board and restarted in a loop. Explicit
    // flags and env vars still win — this only fills a gap the caller left.
    const enclosing = findEnclosingProject(abs);
    if (enclosing !== null) {
      let enclosingPointer: { apiUrl: string; id: string } | null = null;
      try {
        enclosingPointer = readProjectPointer(enclosing);
      } catch {
        enclosingPointer = null;
      }
      if (enclosingPointer !== null) {
        // The resolved projectDir is the ENCLOSING one, not the subdirectory we
        // were started in: every downstream reader (the board-scope header, the
        // feed's board id, the store path) derives from it, and a token without
        // its board is exactly the 403 this walk-up exists to avoid.
        return {
          apiUrl,
          projectDir: enclosing,
          mode: "saas",
          unlinked: false,
          token: (await readCredential(enclosingPointer.apiUrl))?.token ?? null,
          workspaceId: enclosingPointer.id,
          notice: null,
        };
      }
    }
    return {
      ...base,
      mode: "local",
      unlinked: false,
      token: null,
      workspaceId: null,
      notice: null,
    };
  }
  if (
    !isHttpUrl(pointer.apiUrl) ||
    normalizeApiUrl(pointer.apiUrl) !== normalizeApiUrl(apiUrl)
  ) {
    return {
      ...base,
      mode: "local",
      unlinked: true,
      token: null,
      workspaceId: pointer.id,
      notice:
        `This project is linked to board ${pointer.id} on ${pointer.apiUrl}, ` +
        `but the API in use is ${apiUrl} — run \`vibeflow login\` in ${abs} to link it.`,
    };
  }
  let cred: { token: string; workspaceId?: string } | null = null;
  try {
    cred = await readCredential(apiUrl);
  } catch {
    cred = null;
  }
  if (!cred || !cred.token) {
    return {
      ...base,
      mode: "local",
      unlinked: true,
      token: null,
      workspaceId: pointer.id,
      notice:
        `This project is linked to board ${pointer.id} but has no credential — ` +
        `run \`vibeflow login\` in ${abs} to link it.`,
    };
  }
  // POINTER_GOVERNS_BOARD: a credential whose stored workspaceId names a
  // different board is still this project's proof of identity — the token
  // is account-scoped, and the credential store holds ONE entry per host
  // for every project on that host. Resolve saas on the POINTER's board;
  // the stored workspaceId stays advisory metadata (a default for future
  // links), never a hard unlink. (The mismatch gate that used to return
  // local+unlinked here broke every multi-project/multi-board account.)
  return {
    ...base,
    mode: "saas",
    unlinked: false,
    token: cred.token,
    workspaceId: pointer.id,
    notice: null,
  };
}


/**
 * The nearest ANCESTOR (never `dir` itself) holding a project pointer. Bounded
 * so a pathological tree cannot make this walk forever, and never past the
 * filesystem root.
 *
 * A directory that carries its OWN `.vibeflow` store is a project boundary —
 * like `.git` for git, the walk STOPS there and never inherits an enclosing
 * project's board (ticket jtpq1sf10m3zxl8flrhu14hv): `demo-board` nested in an
 * online repository is its own LOCAL board, not part of the enclosing project.
 * A boundary that holds a pointer still answers itself (the pointer check comes
 * first), and a plain subdirectory with no store of its own still resolves the
 * enclosing pointer.
 */
export function findEnclosingProject(dir: string): string | null {
  let current = dir;
  for (let depth = 0; depth < 32; depth += 1) {
    const parent = resolve(current, "..");
    if (parent === current) return null;
    current = parent;
    try {
      if (readProjectPointer(current) !== null) return current;
    } catch {
      // an unreadable pointer is not this walk's problem
    }
    if (hasOwnStore(current)) return null;
  }
  return null;
}

/** True when `dir` is itself a vibeflow project (carries its own `.vibeflow/`). */
function hasOwnStore(dir: string): boolean {
  try {
    return existsSync(resolve(dir, PROTO_DIR));
  } catch {
    return false;
  }
}

// ── Legacy global token: ignored, announced once ──────────────────────────

let legacyWarned = false;

/** Test seam: re-arm the once-per-process legacy warning. */
export function resetLegacyTokenWarning(): void {
  legacyWarned = false;
}

async function warnLegacyTokenOnce(): Promise<void> {
  if (legacyWarned) return;
  legacyWarned = true;
  try {
    await fs.access(getLegacyTokenPath());
  } catch {
    return;
  }
  // STDERR, never stdout (ticket utmnjlcvwsv5ofyy51s6yu5b). This is a
  // diagnostic about THIS process's credential resolution, not the answer:
  // stdout must stay parseable alone — `--json` promises "empty or exactly one
  // JSON document" (README §Machine-readable output), and the MCP stdio
  // transport (src/mcp/stdio.ts) carries JSON-RPC frames on stdout, where a
  // prose line is protocol corruption. The resolver is shared by both
  // surfaces, so there is one rule here rather than a per-caller split.
  console.error(
    "  Legacy global token is ignored — run `vibeflow login` in this project to link it.",
  );
}

// ── mtime-checked cache (MCP long-lived servers) ───────────────────────────

interface CachedAuth {
  pointerMtime: number | null;
  credMtime: number | null;
  auth: ProjectAuth;
}

const authCache = new Map<string, CachedAuth>();

async function mtimeOrNull(p: string): Promise<number | null> {
  try {
    return (await fs.stat(p)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Cached `resolveProjectAuth` for long-lived servers: the project
 * pointer and the credential store are re-read only when either file's
 * mtime moved, so `vibeflow login` / `logout` take effect WITHOUT
 * restarting the MCP server — while a pinned root can never drift onto
 * another project's credential (the read is always scoped to this
 * project's pointer).
 */
export async function resolveProjectAuthCached(
  projectDir: string,
  opts?: { apiUrl?: string },
): Promise<ProjectAuth> {
  const abs = resolve(projectDir);
  const key = opts?.apiUrl !== undefined ? `${abs}\n${opts.apiUrl}` : abs;
  const cached = authCache.get(key);
  const [pointerMtime, credMtime] = await Promise.all([
    mtimeOrNull(getProjectPointerPath(abs)),
    mtimeOrNull(getCredentialsPath()),
  ]);
  if (
    cached !== undefined &&
    cached.pointerMtime === pointerMtime &&
    cached.credMtime === credMtime
  ) {
    return cached.auth;
  }
  const auth = await resolveProjectAuth(abs, opts);
  authCache.set(key, { pointerMtime, credMtime, auth });
  return auth;
}

/** Test seam: drop the mtime cache (whole map, or one project). */
export function dropProjectAuthCache(projectDir?: string): void {
  if (projectDir === undefined) {
    authCache.clear();
    return;
  }
  const abs = resolve(projectDir);
  for (const key of [...authCache.keys()]) {
    if (key === abs || key.startsWith(`${abs}\n`)) authCache.delete(key);
  }
}
