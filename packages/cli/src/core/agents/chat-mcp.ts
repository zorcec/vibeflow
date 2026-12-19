/**
 * Auto-registers the vibeflow MCP server for EVERY chat harness (orchestrator
 * and worker), so a chat never falls back to bash because `vibeflow_*` tools
 * were missing (owner report, 2026-12-19, follow-up to vu3fc89swv7ms0h52xf62hwk).
 *
 * WHY AN EXPLICIT `--mcp-config` FILE AND NOT `.pi/mcp.json`: pi reads project
 * MCP files only from its cwd and skips unapproved project servers in RPC
 * sessions; the chat harness runs in the project dir, which often has no
 * `.pi/mcp.json` at all. A generated merged config is passed via pi's
 * `--mcp-config`, so the vibeflow server is an explicit server (always loaded)
 * while the user's own global MCP servers are preserved in the same file
 * (`--mcp-config` replaces the adapter's global config file).
 *
 * WHY THE PROJECT DIR MAY WALK UP TO THE BOARD POINTER: a chat started in a
 * repo nested inside a linked workspace (e.g. the public `vibeflow/` checkout
 * inside a workspace root whose `.vibeflow/settings.json` holds the board
 * pointer) must point `mcp --project` at the directory whose pointer resolves
 * the board; pointing at the pointer-less child left the tools on the wrong
 * (unselected) board. When no enclosing pointer exists the chat's own project
 * dir is used, so local boards keep working unchanged.
 *
 * The generated file lives in a 0700 temp directory (0600 file), never in the
 * repo working tree, and is removed when the pi session ends/kills.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findEnclosingProject } from "../../auth/project-auth.js";
import { readProjectPointer } from "../../auth/project-pointer.js";

/** The server name the assistant sees as the vibeflow tool namespace. */
export const CHAT_MCP_SERVER_NAME = "vibeflow";

/** Pi's own global MCP file (the servers a human configured for every session). */
export const PI_GLOBAL_MCP_FILE = join(".pi", "agent", "mcp.json");

/** The pi-mcp-adapter global config path `--mcp-config` replaces. */
export const PI_ADAPTER_MCP_FILE = join(".pi", "agent", "mcp-adapter.json");

export interface ChatMcpConfigOptions {
  /** The project the chat belongs to (the `agents chat` command's cwd/root). */
  projectDir: string;
  /** CLI entry script the MCP server command runs; default resolves this CLI. */
  cliEntry?: string | null;
  /** Node executable; default the current process's executable. */
  nodeBinary?: string;
  /** Pi's global MCP file; default ~/.pi/agent/mcp.json (HOME at call time). */
  globalPiMcpPath?: string;
  /** Adapter global config path; default ~/.pi/agent/mcp-adapter.json. */
  adapterMcpPath?: string;
  /** Home used for the default global paths (tests isolate HOME). */
  homeDir?: string;
  /** Directory under which the temp config dir is created; default tmpdir. */
  tmpRoot?: string;
}

export interface ChatMcpConfig {
  /** The file passed to pi as `--mcp-config <path>`. */
  filePath: string;
  /** The temp directory holding it. */
  directory: string;
  /** The exact document written (for tests/diagnostics). */
  document: Record<string, unknown>;
  /** Idempotent removal of the temp directory. */
  cleanup: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readObject(path: string | undefined): Record<string, unknown> {
  if (path === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Servers from either schema spelling pi/adapter accepts (`mcpServers` wins). */
function serversFrom(doc: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  if (isRecord(doc["mcp-servers"])) Object.assign(merged, doc["mcp-servers"]);
  if (isRecord(doc.mcpServers)) Object.assign(merged, doc.mcpServers);
  return merged;
}

/**
 * Resolve the directory `vibeflow mcp --project` should be pinned to: the
 * nearest project with a board pointer (the chat's own dir when it has one,
 * otherwise the enclosing linked project), falling back to the chat's own dir
 * (a local board with no pointer).
 */
export function resolveChatMcpProjectDir(projectDir: string): string {
  const abs = resolve(projectDir);
  try {
    if (readProjectPointer(abs) !== null) return abs;
  } catch {
    // unreadable pointer: fall through to the enclosing-project walk
  }
  return findEnclosingProject(abs) ?? abs;
}

/** The running CLI entry, or null when this process is not a runnable build. */
export function resolveCliEntry(explicit?: string | null): string | null {
  if (typeof explicit === "string") {
    const trimmed = explicit.trim();
    if (trimmed === "") return null;
    const abs = resolve(trimmed);
    return /\.[cm]?js$/.test(abs) ? abs : null;
  }
  if (explicit === null) return null;
  const candidate = process.argv[1];
  if (typeof candidate !== "string" || candidate.length === 0) return null;
  const abs = resolve(candidate);
  if (!existsSync(abs) || !/\.[cm]?js$/.test(abs)) return null;
  return abs;
}

function homeDir(): string {
  return process.env.HOME && process.env.HOME.length > 0 ? process.env.HOME : homedir();
}

export function buildChatMcpConfigDocument(opts: {
  projectDir: string;
  cliEntry: string | null;
  nodeBinary: string;
  globalPiMcpPath: string;
  adapterMcpPath: string;
}): Record<string, unknown> {
  const globalPi = readObject(opts.globalPiMcpPath);
  const adapter = readObject(opts.adapterMcpPath);
  // Pi's global MCP entries first, then adapter-global entries (the adapter
  // file has the higher precedence in pi-mcp-adapter), then our vibeflow
  // server, which must always point at THIS chat's project.
  const servers: Record<string, unknown> = {
    ...serversFrom(globalPi),
    ...serversFrom(adapter),
  };
  const mcpProjectDir = resolveChatMcpProjectDir(opts.projectDir);
  servers[CHAT_MCP_SERVER_NAME] =
    opts.cliEntry !== null
      ? {
          command: opts.nodeBinary,
          args: [opts.cliEntry, "mcp", "--project", mcpProjectDir],
        }
      : {
          command: "vibeflow",
          args: ["mcp", "--project", mcpProjectDir],
        };
  const document: Record<string, unknown> = { ...adapter };
  delete document["mcp-servers"];
  document.mcpServers = servers;
  return document;
}

export function writeChatMcpConfig(opts: ChatMcpConfigOptions): ChatMcpConfig {
  const home = opts.homeDir ?? homeDir();
  const document = buildChatMcpConfigDocument({
    projectDir: opts.projectDir,
    cliEntry: resolveCliEntry(opts.cliEntry),
    nodeBinary: opts.nodeBinary ?? process.execPath,
    globalPiMcpPath: opts.globalPiMcpPath ?? join(home, PI_GLOBAL_MCP_FILE),
    adapterMcpPath: opts.adapterMcpPath ?? join(home, PI_ADAPTER_MCP_FILE),
  });
  const tmpRoot = resolve(opts.tmpRoot ?? tmpdir());
  mkdirSync(tmpRoot, { recursive: true });
  const directory = mkdtempSync(join(tmpRoot, "vibeflow-chat-mcp-"));
  const filePath = join(directory, "mcp.json");
  writeFileSync(filePath, `${JSON.stringify(document, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch {
      // temp cleanup must never fail a chat session
    }
  };
  return { filePath, directory, document, cleanup };
}
