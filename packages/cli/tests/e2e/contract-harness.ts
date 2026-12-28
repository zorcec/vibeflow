/**
 * Real-subprocess harness for the generated CLI/MCP contract cases.
 *
 * WHAT: executes the table-driven cases from docs/contracts/cli-mcp-cases.json
 * against the BUILT CLI (`dist/index.js`, spawned as a child process) and the
 * real local MCP stdio server (`vibeflow mcp --project <tmp>`), each in an
 * isolated temporary project + HOME. No mocks, no in-process server shortcuts,
 * no browser.
 *
 * The generated spec files import `runContractCase`; the expected contract
 * metadata (titles, JSON schemas, annotations, exit codes, case coverage) lives
 * in docs/contracts/cli-mcp-ledger.json so a test failure names the ledger id.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect } from "vitest";
import {
  CLI_ENTRY,
  isolatedCliEnv,
  spawnCliIsolated,
  type SpawnCliResult,
} from "./spawn-isolated.js";

export interface ContractCase {
  id: string;
  entryId: string;
  testId: string;
  title: string;
  kind: string;
  file: string;
  timeoutMs?: number;
  [key: string]: unknown;
}

interface ContractCasesFile {
  schemaVersion: number;
  files: string[];
  cases: ContractCase[];
}

interface LedgerEntry {
  id: string;
  testId: string;
  kind: "cli" | "mcp";
  tool?: string;
  title?: string;
  descriptionSha256?: string;
  annotations?: Record<string, boolean>;
  inputSchema?: Record<string, unknown>;
  [key: string]: unknown;
}

interface LedgerFile {
  schemaVersion: number;
  exitCodes: Record<string, number>;
  entries: LedgerEntry[];
}

interface Workspace {
  projectDir: string;
  home: string;
}

// ── filesystem + ledger/case loading ────────────────────────────────────────

let casesCache: ContractCasesFile | null = null;
let ledgerCache: LedgerFile | null = null;
const ledgerEntriesByTestId = new Map<string, LedgerEntry>();

function readContractJson<T>(relativePath: string, label: string): T {
  const url = new URL(relativePath, import.meta.url);
  try {
    return JSON.parse(readFileSync(url, "utf8")) as T;
  } catch (error) {
    throw new Error(
      `contract harness could not read ${label} at ${url.pathname}: ${String(error)}`,
    );
  }
}

export function loadContractCases(): ContractCasesFile {
  if (!casesCache) {
    casesCache = readContractJson<ContractCasesFile>(
      "../../../../docs/contracts/cli-mcp-cases.json",
      "generated case manifest",
    );
    if (casesCache.schemaVersion !== 1) {
      throw new Error(`unsupported contract cases schemaVersion ${casesCache.schemaVersion}`);
    }
  }
  return casesCache;
}

function getLedgerEntry(testId: string): LedgerEntry {
  if (!ledgerCache) {
    ledgerCache = readContractJson<LedgerFile>(
      "../../../../docs/contracts/cli-mcp-ledger.json",
      "contract ledger",
    );
    for (const entry of ledgerCache.entries) ledgerEntriesByTestId.set(entry.testId, entry);
  }
  const entry = ledgerEntriesByTestId.get(testId);
  if (!entry) throw new Error(`contract ledger has no entry for testId ${testId}`);
  return entry;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function uniqueSuffix(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}

// ── workspace helpers ───────────────────────────────────────────────────────

function makeWorkspace(prefix = "contract"): Workspace {
  const projectDir = mkdtempSync(join(tmpdir(), `${prefix}-proj-`));
  const home = mkdtempSync(join(tmpdir(), `${prefix}-home-`));
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  writeSettings(projectDir);
  return { projectDir, home };
}

function writeSettings(
  projectDir: string,
  extra: Record<string, unknown> = {},
): void {
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  writeFileSync(
    join(projectDir, ".vibeflow", "settings.json"),
    JSON.stringify(
      { autoCommit: false, createBranch: false, autoPush: false, ...extra },
      null,
      2,
    ) + "\n",
  );
}

function removeWorkspace(ws: Workspace): void {
  rmSync(ws.projectDir, { recursive: true, force: true });
  rmSync(ws.home, { recursive: true, force: true });
}

async function withWorkspace<T>(fn: (ws: Workspace) => Promise<T>): Promise<T> {
  const ws = makeWorkspace();
  try {
    return await fn(ws);
  } finally {
    removeWorkspace(ws);
  }
}

function runCli(
  ws: Workspace,
  args: string[],
  env?: Record<string, string>,
): Promise<SpawnCliResult> {
  return spawnCliIsolated(args, {
    cwd: ws.projectDir,
    home: ws.home,
    ...(env ? { env } : {}),
  });
}

function parseSingleJson(stdout: string, label: string): any {
  const trimmed = stdout.trim();
  expect(trimmed.length, `${label}: empty stdout`).toBeGreaterThan(0);
  try {
    return JSON.parse(trimmed);
  } catch (error) {
    throw new Error(
      `${label}: stdout is not one JSON document: ${JSON.stringify(trimmed.slice(0, 240))} (${String(error)})`,
    );
  }
}

function parseErrorEnvelope(stderr: string, label: string): any {
  const trimmed = stderr.trim();
  expect(trimmed.length, `${label}: empty stderr`).toBeGreaterThan(0);
  let parsed: any;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    throw new Error(
      `${label}: stderr is not a JSON refusal envelope: ${JSON.stringify(trimmed.slice(0, 240))} (${String(error)})`,
    );
  }
  expect(parsed.ok, `${label}: refusal envelope ok`).toBe(false);
  expect(typeof parsed.error?.code, `${label}: refusal envelope error.code`).toBe("string");
  expect(parsed.error.code.length, `${label}: empty error.code`).toBeGreaterThan(0);
  return parsed;
}

function findTaskFile(projectDir: string, id: string): string | null {
  const flat = join(projectDir, ".vibeflow", "tasks", `${id}.json`);
  if (existsSync(flat)) return flat;
  const matches = globSync(join(projectDir, ".vibeflow", "tasks", "*", `${id}.json`));
  return matches[0] ?? null;
}

function findTaskFiles(projectDir: string, id: string): string[] {
  const out: string[] = [];
  const flat = join(projectDir, ".vibeflow", "tasks", `${id}.json`);
  if (existsSync(flat)) out.push(flat);
  out.push(...globSync(join(projectDir, ".vibeflow", "tasks", "*", `${id}.json`)));
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── CLI help cache ──────────────────────────────────────────────────────────

let helpWorkspace: Workspace | null = null;
const helpCache = new Map<string, Promise<SpawnCliResult>>();

function getHelp(command: string): Promise<SpawnCliResult> {
  let cached = helpCache.get(command);
  if (!cached) {
    if (!helpWorkspace) helpWorkspace = makeWorkspace("contract-help");
    const ws = helpWorkspace;
    cached = spawnCliIsolated([...command.split(" "), "--help"], {
      cwd: ws.projectDir,
      home: ws.home,
    });
    helpCache.set(command, cached);
  }
  return cached;
}

function assertHelpRenders(
  command: string,
  flags: string[],
  res: SpawnCliResult,
): void {
  expect(res.code, `${command} --help failed: ${res.stderr}`).toBe(0);
  expect(res.stdout, `${command} --help usage line`).toContain(`Usage: vibeflow ${command}`);
  for (const flag of flags) {
    expect(
      res.stdout,
      `${command} --help is missing ${flag}`,
    ).toMatch(new RegExp(`${escapeRegExp(flag)}(?![\\w-])`));
  }
}

// ── MCP stdio client (real spawned server) ──────────────────────────────────

interface PendingRequest {
  resolve: (message: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

class McpStdioSession {
  private child: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private buffer = "";
  private exit: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  private closed: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  readonly frames: any[] = [];
  readonly nonJsonLines: string[] = [];
  readonly invalidFrames: unknown[] = [];
  stderr = "";

  constructor(workspace: Workspace, extraEnv: Record<string, string> = {}) {
    this.child = spawn(
      process.execPath,
      [CLI_ENTRY, "mcp", "--project", workspace.projectDir],
      {
        cwd: workspace.home,
        env: isolatedCliEnv({
          home: workspace.home,
          cwd: workspace.home,
          env: extraEnv,
        }),
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    this.child.stdout?.setEncoding("utf8");
    this.child.stderr?.setEncoding("utf8");
    this.child.stdout?.on("data", (chunk: string) => this.onStdout(chunk));
    this.child.stderr?.on("data", (chunk: string) => {
      this.stderr += chunk;
    });
    this.child.stdin?.on("error", () => {
      /* EPIPE when the child exits before we finish writing */
    });
    this.closed = new Promise((resolveClosed) => {
      this.child.on("close", (code, signal) => {
        this.exit = { code, signal };
        for (const waiter of this.pending.values()) {
          clearTimeout(waiter.timer);
          waiter.reject(
            new Error(
              `MCP server exited (code=${code}, signal=${signal}) before answering; stderr=${this.stderr.slice(0, 240)}`,
            ),
          );
        }
        this.pending.clear();
        resolveClosed({ code, signal });
      });
    });
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        this.nonJsonLines.push(line);
        continue;
      }
      this.frames.push(message);
      if (message.jsonrpc !== "2.0") this.invalidFrames.push(message);
      if (typeof message.id === "number" && this.pending.has(message.id)) {
        const waiter = this.pending.get(message.id)!;
        this.pending.delete(message.id);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    }
  }

  request(
    method: string,
    params?: unknown,
    timeoutMs = 15_000,
  ): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectRequest(
          new Error(`MCP request ${method} timed out after ${timeoutMs}ms`),
        );
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer });
      const frame: Record<string, unknown> = { jsonrpc: "2.0", id, method };
      if (params !== undefined) frame.params = params;
      this.child.stdin?.write(`${JSON.stringify(frame)}\n`);
    });
  }

  notify(method: string, params?: unknown): void {
    const frame: Record<string, unknown> = { jsonrpc: "2.0", method };
    if (params !== undefined) frame.params = params;
    this.child.stdin?.write(`${JSON.stringify(frame)}\n`);
  }

  async initialize(projectDir: string): Promise<any> {
    const response = await this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "contract-suite", version: "0.0.0" },
    });
    expect(response.result, "initialize result").toBeTruthy();
    expect(response.result.serverInfo?.name).toBe("vibeflow");
    expect(response.result.instructions).toContain(`Project root: ${resolve(projectDir)}`);
    this.notify("notifications/initialized");
    return response;
  }

  async listTools(): Promise<any[]> {
    const response = await this.request("tools/list", {});
    expect(response.result?.tools, "tools/list response").toBeTruthy();
    return response.result.tools as any[];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<any> {
    return this.request("tools/call", { name, arguments: args });
  }

  assertCleanStdout(label: string): void {
    expect(this.nonJsonLines, `${label}: non-JSON stdout lines`).toEqual([]);
    expect(this.invalidFrames, `${label}: non-JSON-RPC frames`).toEqual([]);
    for (const frame of this.frames) {
      expect(frame.jsonrpc, `${label}: frame jsonrpc`).toBe("2.0");
    }
  }

  async close(): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
    if (this.exit) return this.exit;
    this.child.stdin?.end();
    const timeout = new Promise<"timeout">((resolveTimeout) => {
      setTimeout(() => resolveTimeout("timeout"), 5_000).unref();
    });
    const outcome = await Promise.race([this.closed, timeout]);
    if (outcome === "timeout") {
      this.child.kill("SIGKILL");
      return this.closed;
    }
    return outcome;
  }
}

function toolText(response: any, label: string): string {
  expect(response.result, `${label}: result object`).toBeTruthy();
  const content = response.result.content;
  expect(Array.isArray(content), `${label}: content array`).toBe(true);
  expect(content[0]?.type, `${label}: content[0].type`).toBe("text");
  expect(typeof content[0].text, `${label}: content[0].text`).toBe("string");
  return content[0].text as string;
}

function callToolJson(response: any, label: string): any {
  return parseSingleJson(toolText(response, label), label);
}

// ── shared read-only MCP session ────────────────────────────────────────────

interface SharedSession {
  workspace: Workspace;
  session: McpStdioSession;
  tools: any[];
}

let sharedSessionPromise: Promise<SharedSession> | null = null;

async function getSharedSession(): Promise<SharedSession> {
  if (!sharedSessionPromise) {
    sharedSessionPromise = (async () => {
      const workspace = makeWorkspace("contract-shared");
      const session = new McpStdioSession(workspace);
      try {
        await session.initialize(workspace.projectDir);
        const tools = await session.listTools();
        return { workspace, session, tools };
      } catch (error) {
        await session.close().catch(() => undefined);
        removeWorkspace(workspace);
        throw error;
      }
    })();
  }
  return sharedSessionPromise;
}

export async function cleanupContractHarness(): Promise<void> {
  if (sharedSessionPromise) {
    const promise = sharedSessionPromise;
    sharedSessionPromise = null;
    try {
      const shared = await promise;
      await shared.session.close();
      removeWorkspace(shared.workspace);
    } catch {
      /* the session spec already failed; nothing more to clean */
    }
  }
  if (helpWorkspace) {
    removeWorkspace(helpWorkspace);
    helpWorkspace = null;
    helpCache.clear();
  }
}

// ── CLI cases ───────────────────────────────────────────────────────────────

async function runCliHelp(c: ContractCase): Promise<void> {
  const command = c.command as string;
  const res = await getHelp(command);
  assertHelpRenders(command, c.flags as string[], res);
  expect(res.stderr, `${command} --help wrote to stderr`).not.toMatch(/\berror:/i);
}

async function runCliUnknownFlag(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const args = c.args as string[];
    const res = await runCli(ws, args);
    expect(res.code, `${args.join(" ")} should be refused`).not.toBe(0);
    expect(res.stdout.trim(), "stdout must stay empty on a parse refusal").toBe("");
    expect(res.stderr).toMatch(/unknown option/i);
  });
}

async function runCliMissingRequired(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const command = c.command as string;
    const res = await runCli(ws, command.split(" "));
    expect(res.code, `${command} with missing required args should be refused`).not.toBe(0);
    expect(res.stdout.trim(), "stdout must stay empty on a parse refusal").toBe("");
    expect(res.stderr).toMatch(/missing required|required option|error:/i);
  });
}

async function runCliMissingValue(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const args = c.args as string[];
    const res = await runCli(ws, args);
    expect(res.code, `${args.join(" ")} should be refused`).not.toBe(0);
    expect(res.stdout.trim(), "stdout must stay empty on a parse refusal").toBe("");
    expect(res.stderr).toMatch(/argument missing/i);
  });
}

async function runCliInvalidChoice(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const args = c.args as string[];
    const res = await runCli(ws, args);
    expect(res.code, `${args.join(" ")} should be refused`).not.toBe(0);
    expect(res.stdout.trim(), "stdout must stay empty on a parse refusal").toBe("");
    expect(res.stderr).toMatch(/invalid|allowed choices/i);
  });
}

async function runCliHappy(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const command = c.command as string;
    const args = [...command.split(" "), ...(c.args as string[])];
    const res = await runCli(ws, args);
    expect(res.code, `${args.join(" ")} failed: ${res.stderr}`).toBe(0);

    if (c.expect === "json-envelope" || c.expect === "json-raw") {
      const body = parseSingleJson(res.stdout, args.join(" "));
      expect(typeof body, `${args.join(" ")}: JSON object`).toBe("object");
      if (c.expect === "json-envelope") {
        expect(body.ok, `${args.join(" ")}: ok:true`).toBe(true);
      }
      if (c.check === "tasks-list-empty") expect(Array.isArray(body.tasks)).toBe(true);
      if (c.check === "notifications-empty") {
        expect(Array.isArray(body.notifications)).toBe(true);
      }
      if (c.check === "agents-list-array") expect(Array.isArray(body.agents)).toBe(true);
      if (c.check === "brief-object") expect(body).toHaveProperty("brief");
      return;
    }
    if (c.expect === "text") {
      expect(res.stdout).toContain(c.contains as string);
      return;
    }
    if (c.expect === "openapi-json") {
      const doc = parseSingleJson(res.stdout, "vibeflow openapi");
      expect(typeof doc.openapi).toBe("string");
      expect(typeof doc.paths).toBe("object");
      return;
    }
    throw new Error(`unknown cli-happy expectation ${String(c.expect)}`);
  });
}

async function runCliMcpStdio(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const session = new McpStdioSession(ws);
    try {
      await session.initialize(ws.projectDir);
      const tools = await session.listTools();
      expect(tools.length, "tools/list count vs ledger").toBe(c.mcpToolCount);
      const names = tools.map((t) => t.name).sort();
      expect(new Set(names).size, "tools/list has duplicate names").toBe(names.length);
      session.assertCleanStdout("mcp stdio handshake");
      const exit = await session.close();
      expect(exit.code, "mcp server must exit cleanly on stdin EOF").toBe(0);
    } finally {
      await session.close().catch(() => undefined);
    }
  });
}

async function runCliV0Openapi(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const jsonRes = await runCli(ws, ["openapi"]);
    expect(jsonRes.code, jsonRes.stderr).toBe(0);
    const doc = parseSingleJson(jsonRes.stdout, "vibeflow openapi");
    const methods = new Set(["get", "post", "put", "patch", "delete"]);
    let operationCount = 0;
    for (const pathItem of Object.values(doc.paths ?? {})) {
      for (const method of Object.keys(pathItem as Record<string, unknown>)) {
        if (methods.has(method)) operationCount += 1;
      }
    }
    expect(operationCount, "bundled OpenAPI operations vs v0-contract.json").toBe(
      c.v0OperationCount,
    );

    const yamlRes = await runCli(ws, ["openapi", "--yaml"]);
    expect(yamlRes.code, yamlRes.stderr).toBe(0);
    expect(yamlRes.stdout).toMatch(/^openapi:/m);
    expect(yamlRes.stdout).toContain("paths:");
  });
}

async function runCliRefusalEnvelope(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const res = await runCli(ws, ["verify", "deadbeef", "--json"]);
    expect(res.code, "verify unknown task exits GENERAL").toBe(1);
    expect(res.stdout.trim(), "refusal keeps stdout empty").toBe("");
    const envelope = parseErrorEnvelope(res.stderr, "verify unknown task");
    expect(envelope.error.code).toBe("E_NOT_FOUND");
  });
}

async function runCliLifecycle(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const suffix = uniqueSuffix();
    const title = `contract lifecycle ${suffix}`;
    const add = await runCli(ws, ["tasks", "--add", "--title", title, "--json"]);
    expect(add.code, add.stderr).toBe(0);
    const created = parseSingleJson(add.stdout, "tasks --add");
    expect(created.ok).toBe(true);
    expect(typeof created.task?.id).toBe("string");
    const id = created.task.id as string;
    expect(id).toMatch(/^[0-9a-f]{30}$/);

    const got = await runCli(ws, ["tasks", "--get", id, "--json"]);
    expect(got.code, got.stderr).toBe(0);
    const readBack = parseSingleJson(got.stdout, "tasks --get");
    expect(readBack.task.id).toBe(id);
    expect(readBack.task.title).toBe(title);
    expect(readBack.task.status).toBe("todo");

    const comment = `contract note ${suffix}`;
    const renamed = `contract renamed ${suffix}`;
    const edit = await runCli(ws, [
      "tasks", "--edit", id, "--title", renamed, "--comment", comment, "--json",
    ]);
    expect(edit.code, edit.stderr).toBe(0);
    const edited = parseSingleJson(edit.stdout, "tasks --edit");
    expect(edited.ok).toBe(true);

    const afterEdit = await runCli(ws, ["tasks", "--get", id, "--json"]);
    expect(afterEdit.code, afterEdit.stderr).toBe(0);
    const taskAfterEdit = parseSingleJson(afterEdit.stdout, "tasks --get after edit").task;
    expect(taskAfterEdit.title).toBe(renamed);
    expect(
      (taskAfterEdit.comments ?? []).some((c: any) => c.text === comment),
      "comment reads back on the task",
    ).toBe(true);

    const filename = `contract-report-${suffix}.md`;
    const sourcePath = join(ws.projectDir, filename);
    const fileContent = `# contract report ${suffix}\n`;
    writeFileSync(sourcePath, fileContent);
    const attach = await runCli(ws, [
      "tasks", "--attach", sourcePath, "--task", id, "--json",
    ]);
    expect(attach.code, attach.stderr).toBe(0);
    const attached = parseSingleJson(attach.stdout, "tasks --attach");
    expect(attached.ok).toBe(true);
    expect(attached.name).toBe(filename);

    const outPath = join(ws.projectDir, `restored-${suffix}.md`);
    const getFile = await runCli(ws, [
      "tasks", "--get-file", id, filename, "--out", outPath, "--json",
    ]);
    expect(getFile.code, getFile.stderr).toBe(0);
    expect(parseSingleJson(getFile.stdout, "tasks --get-file").ok).toBe(true);
    expect(readFileSync(outPath, "utf8")).toBe(fileContent);

    const del = await runCli(ws, ["tasks", "--delete", id, "--yes", "--json"]);
    expect(del.code, del.stderr).toBe(0);
    const deleted = parseSingleJson(del.stdout, "tasks --delete");
    expect(deleted.ok).toBe(true);
    expect(deleted.deleted).toBe(true);
    expect(deleted.id).toBe(id);

    const gone = await runCli(ws, ["tasks", "--get", id, "--json"]);
    expect(gone.code, "deleted task is NOT_FOUND").toBe(3);
    expect(gone.stdout.trim(), "refusal keeps stdout empty").toBe("");
    expect(parseErrorEnvelope(gone.stderr, "tasks --get after delete").error.code).toBe(
      "TASK_NOT_FOUND",
    );
    expect(findTaskFiles(ws.projectDir, id), "task file removed after delete").toEqual([]);
  });
}

async function runCliExitCodes(c: ContractCase): Promise<void> {
  const exitCodes = c.exitCodes as Record<string, number>;
  await withWorkspace(async (ws) => {
    // SUCCESS (0) + JSON envelope
    const okRes = await runCli(ws, ["tasks", "--json"]);
    expect(okRes.code, okRes.stderr).toBe(exitCodes.SUCCESS);
    expect(parseSingleJson(okRes.stdout, "tasks --json").ok).toBe(true);

    // USAGE (2)
    const usageRes = await runCli(ws, ["tasks", "--comment", "x", "--json"]);
    expect(usageRes.code, "bare --comment refusal").toBe(exitCodes.USAGE);
    expect(usageRes.stdout.trim()).toBe("");
    expect(parseErrorEnvelope(usageRes.stderr, "usage refusal").error.code).toBe("E_USAGE");

    // NOT_FOUND (3)
    const missing = await runCli(ws, ["tasks", "--get", "deadbeef", "--json"]);
    expect(missing.code, "missing task").toBe(exitCodes.NOT_FOUND);
    expect(missing.stdout.trim()).toBe("");
    expect(parseErrorEnvelope(missing.stderr, "not-found refusal").error.code).toBe(
      "TASK_NOT_FOUND",
    );

    // GENERAL (1) — verify's own E_NOT_FOUND maps to GENERAL in that renderer.
    const general = await runCli(ws, ["verify", "deadbeef", "--json"]);
    expect(general.code, "verify refusal").toBe(exitCodes.GENERAL);
    expect(general.stdout.trim()).toBe("");
    expect(parseErrorEnvelope(general.stderr, "verify refusal").error.code).toBe(
      "E_NOT_FOUND",
    );

    // AUTH (4) — a linked board pointer with no credential.
    const apiUrl = "http://127.0.0.1:9";
    writeSettings(ws.projectDir, {
      workspace: { apiUrl, id: "contract-board" },
    });
    const auth = await runCli(ws, ["tasks", "--json"], { VIBEFLOW_API_URL: apiUrl });
    expect(auth.code, "unlinked board pointer").toBe(exitCodes.AUTH);
    expect(auth.stdout.trim()).toBe("");
    expect(parseErrorEnvelope(auth.stderr, "auth refusal").error.code).toBe(
      "NOT_CONNECTED",
    );

    // CONFLICT (5) — a stale lease token on a claimed task.
    writeSettings(ws.projectDir);
    const add = await runCli(ws, ["tasks", "--add", "--title", "lease conflict", "--json"]);
    expect(add.code, add.stderr).toBe(0);
    const id = parseSingleJson(add.stdout, "tasks --add for lease").task.id as string;
    const claim = await runCli(ws, ["tasks", "--next", "--json"]);
    expect(claim.code, claim.stderr).toBe(0);
    expect(parseSingleJson(claim.stdout, "tasks --next").task.id).toBe(id);
    const conflict = await runCli(ws, [
      "tasks", "--edit", id, "--set-status", "in-progress",
      "--comment", "lease check", "--lease-token", "1", "--json",
    ]);
    expect(conflict.code, "stale lease token").toBe(exitCodes.CONFLICT);
    expect(conflict.stdout.trim()).toBe("");
    expect(parseErrorEnvelope(conflict.stderr, "lease conflict refusal").error.code).toBe(
      "LEASE_STALE",
    );
  });
}

function normalizedTaskFields(task: any): Record<string, unknown> {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    type: task.type,
    priority: task.priority,
    selector: task.selector,
    sortKey: task.sortKey,
    author: task.author,
    tags: task.tags ?? [],
  };
}

async function runCliParity(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const suffix = uniqueSuffix();
    const session = new McpStdioSession(ws);
    try {
      await session.initialize(ws.projectDir);

      // CLI create → MCP read + list
      const cliTitle = `parity cli ${suffix}`;
      const cliAdd = await runCli(ws, ["tasks", "--add", "--title", cliTitle, "--json"]);
      expect(cliAdd.code, cliAdd.stderr).toBe(0);
      const cliId = parseSingleJson(cliAdd.stdout, "tasks --add").task.id as string;
      const mcpReadCli = callToolJson(
        await session.callTool("get_task", { id: cliId }),
        "get_task(cli-created)",
      );
      expect(mcpReadCli.title).toBe(cliTitle);

      // MCP create → CLI read + list
      const mcpTitle = `parity mcp ${suffix}`;
      const mcpCreated = callToolJson(
        await session.callTool("create_task", { title: mcpTitle }),
        "create_task",
      );
      const mcpId = mcpCreated.id as string;
      const cliReadMcp = await runCli(ws, ["tasks", "--get", mcpId, "--json"]);
      expect(cliReadMcp.code, cliReadMcp.stderr).toBe(0);
      expect(parseSingleJson(cliReadMcp.stdout, "tasks --get(mcp-created)").task.title).toBe(
        mcpTitle,
      );
      const cliList = parseSingleJson(
        (await runCli(ws, ["tasks", "--json"])).stdout,
        "tasks --json parity",
      );
      const mcpList = callToolJson(
        await session.callTool("list_tasks", {}),
        "list_tasks",
      );
      expect(cliList.tasks.map((t: any) => t.id).sort()).toEqual(
        mcpList.tasks.map((t: any) => t.id).sort(),
      );

      // CLI edit → MCP read
      const cliEditedTitle = `cli edited ${suffix}`;
      const edit = await runCli(ws, [
        "tasks", "--edit", mcpId, "--title", cliEditedTitle, "--json",
      ]);
      expect(edit.code, edit.stderr).toBe(0);
      const afterCliEdit = callToolJson(
        await session.callTool("get_task", { id: mcpId }),
        "get_task(after cli edit)",
      );
      expect(afterCliEdit.title).toBe(cliEditedTitle);

      // MCP edit → CLI read, and normalized projections agree.
      const mcpDescription = `mcp description ${suffix}`;
      const update = callToolJson(
        await session.callTool("update_task", { id: cliId, description: mcpDescription }),
        "update_task",
      );
      expect(update.description).toBe(mcpDescription);
      const cliTask = parseSingleJson(
        (await runCli(ws, ["tasks", "--get", cliId, "--json"])).stdout,
        "tasks --get(after mcp edit)",
      ).task;
      const mcpTask = callToolJson(
        await session.callTool("get_task", { id: cliId }),
        "get_task(after mcp edit)",
      );
      expect(normalizedTaskFields(cliTask)).toEqual(normalizedTaskFields(mcpTask));

      // CLI comment → MCP read; MCP comment → CLI read.
      const cliComment = `cli parity comment ${suffix}`;
      const commentRes = await runCli(ws, [
        "tasks", "--edit", cliId, "--comment", cliComment, "--json",
      ]);
      expect(commentRes.code, commentRes.stderr).toBe(0);
      const mcpWithCliComment = callToolJson(
        await session.callTool("get_task", { id: cliId }),
        "get_task(after cli comment)",
      );
      expect(
        (mcpWithCliComment.comments ?? []).some((c: any) => c.text === cliComment),
      ).toBe(true);

      const mcpComment = `mcp parity comment ${suffix}`;
      callToolJson(
        await session.callTool("add_comment", { id: mcpId, comment: mcpComment }),
        "add_comment",
      );
      const cliWithMcpComment = parseSingleJson(
        (await runCli(ws, ["tasks", "--get", mcpId, "--json"])).stdout,
        "tasks --get(after mcp comment)",
      ).task;
      expect(
        (cliWithMcpComment.comments ?? []).some((c: any) => c.text === mcpComment),
      ).toBe(true);

      // Attach/get-file parity in both directions.
      const cliFile = `cli-file-${suffix}.md`;
      const cliFileContent = `# cli file ${suffix}\n`;
      const cliFilePath = join(ws.projectDir, cliFile);
      writeFileSync(cliFilePath, cliFileContent);
      const attachCli = await runCli(ws, [
        "tasks", "--attach", cliFilePath, "--task", mcpId, "--json",
      ]);
      expect(attachCli.code, attachCli.stderr).toBe(0);
      const viaMcp = callToolJson(
        await session.callTool("get_file", { id: mcpId, filename: cliFile }),
        "get_file(cli-attached)",
      );
      expect(viaMcp.contentB64).toBe(Buffer.from(cliFileContent).toString("base64"));

      const mcpFile = `mcp-file-${suffix}.md`;
      const mcpFileContent = `# mcp file ${suffix}\n`;
      callToolJson(
        await session.callTool("attach_file", {
          id: cliId,
          filename: mcpFile,
          contentB64: Buffer.from(mcpFileContent).toString("base64"),
        }),
        "attach_file",
      );
      const cliOut = join(ws.projectDir, `mcp-restored-${suffix}.md`);
      const getMcpFile = await runCli(ws, [
        "tasks", "--get-file", cliId, mcpFile, "--out", cliOut, "--json",
      ]);
      expect(getMcpFile.code, getMcpFile.stderr).toBe(0);
      expect(readFileSync(cliOut, "utf8")).toBe(mcpFileContent);

      // Claim parity in both directions (use higher priority to pick deterministically).
      const claimViaMcp = await runCli(ws, [
        "tasks", "--add", "--title", `claim via mcp ${suffix}`,
        "--priority", "High", "--json",
      ]);
      expect(claimViaMcp.code, claimViaMcp.stderr).toBe(0);
      const claimViaMcpId = parseSingleJson(claimViaMcp.stdout, "tasks --add high").task.id as string;
      const claimedMcp = callToolJson(
        await session.callTool("claim_next_task", {}),
        "claim_next_task",
      );
      expect(claimedMcp.id).toBe(claimViaMcpId);
      expect(callToolJson(await session.callTool("get_task", { id: claimViaMcpId }), "get_task(claimed mcp)").status).toBe(
        "in-progress",
      );

      const claimViaCli = await runCli(ws, [
        "tasks", "--add", "--title", `claim via cli ${suffix}`,
        "--priority", "Critical", "--json",
      ]);
      expect(claimViaCli.code, claimViaCli.stderr).toBe(0);
      const claimViaCliId = parseSingleJson(claimViaCli.stdout, "tasks --add critical").task.id as string;
      const cliNext = await runCli(ws, ["tasks", "--next", "--json"]);
      expect(cliNext.code, cliNext.stderr).toBe(0);
      expect(parseSingleJson(cliNext.stdout, "tasks --next").task.id).toBe(claimViaCliId);
      expect(callToolJson(await session.callTool("get_task", { id: claimViaCliId }), "get_task(claimed cli)").status).toBe(
        "in-progress",
      );

      // Delete via CLI is visible as NOT_FOUND over MCP and CLI.
      const del = await runCli(ws, ["tasks", "--delete", cliId, "--yes", "--json"]);
      expect(del.code, del.stderr).toBe(0);
      const afterDelete = await session.callTool("get_task", { id: cliId });
      expect(afterDelete.result?.isError, "MCP sees deleted task as error").toBe(true);
      expect(callToolJson(afterDelete, "get_task(deleted)").error?.code).toBe(
        "TASK_NOT_FOUND",
      );
      const cliGone = await runCli(ws, ["tasks", "--get", cliId, "--json"]);
      expect(cliGone.code).toBe(3);

      session.assertCleanStdout("cli-mcp parity");
    } finally {
      await session.close().catch(() => undefined);
    }
  });
}

// ── MCP cases ───────────────────────────────────────────────────────────────

async function runMcpToolsList(c: ContractCase): Promise<void> {
  const shared = await getSharedSession();
  const entry = getLedgerEntry(c.testId);
  const tool = shared.tools.find((t) => t.name === c.tool);
  expect(tool, `tools/list is missing ${c.tool}`).toBeTruthy();
  expect(tool.title, `${c.tool} title`).toBe(entry.title);
  expect(sha256(tool.description ?? ""), `${c.tool} description hash`).toBe(
    entry.descriptionSha256,
  );
  expect(tool.annotations, `${c.tool} annotations`).toEqual(entry.annotations);
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value as Record<string, unknown>).sort()) {
        out[key] = canonical((value as Record<string, unknown>)[key]);
      }
      return out;
    }
    return value;
  };
  expect(
    canonical(tool.inputSchema),
    `${c.tool} inputSchema vs ledger`,
  ).toEqual(entry.inputSchema);
}

async function runMcpInvalidArgs(c: ContractCase): Promise<void> {
  const shared = await getSharedSession();
  const tool = c.tool as string;
  const probes = c.probes as Array<{ label: string; args: Record<string, unknown> }>;
  expect(probes.length, `${tool}: schema-derived probes`).toBeGreaterThan(0);
  for (const probe of probes) {
    const response = await shared.session.callTool(tool, probe.args);
    expect(
      response.result?.isError,
      `${tool} ${probe.label} must be rejected (args=${JSON.stringify(probe.args)})`,
    ).toBe(true);
    const text = toolText(response, `${tool} ${probe.label}`);
    expect(
      text,
      `${tool} ${probe.label} expected a -32602 validation error, got: ${text.slice(0, 200)}`,
    ).toMatch(/^MCP error -32602: /);
  }
}

async function runMcpCall(c: ContractCase): Promise<void> {
  const shared = await getSharedSession();
  const tool = c.tool as string;
  const response = await shared.session.callTool(
    tool,
    c.args as Record<string, unknown>,
  );
  const label = `tools/call ${tool}`;
  const text = toolText(response, label);
  const parsed = parseSingleJson(text, label);
  if (parsed === null) {
    expect(c.mode, `${label}: only a dry-run preview may answer null`).toBe("dry-run");
    return;
  }
  expect(typeof parsed, `${label}: JSON payload type`).toBe("object");
  if (response.result?.isError === true || parsed.ok === false) {
    expect(parsed.ok, `${label}: error envelope ok`).toBe(false);
    expect(typeof parsed.error?.code, `${label}: error envelope code`).toBe("string");
    expect(parsed.error.code.length, `${label}: error envelope code non-empty`).toBeGreaterThan(0);
  }
}

async function runMcpCliRef(c: ContractCase): Promise<void> {
  const cliCommand = c.cliCommand as string;
  const res = await getHelp(cliCommand);
  assertHelpRenders(cliCommand, c.cliFlags as string[], res);
}

async function runMcpLifecycle(c: ContractCase): Promise<void> {
  await withWorkspace(async (ws) => {
    const suffix = uniqueSuffix();
    // Opt into the local notification feed for THIS throwaway project so the
    // lifecycle can assert the feed records the mutations it just made (the
    // e2e setup disables events globally for hermeticity).
    const session = new McpStdioSession(ws, { VIBEFLOW_EVENTS: "1" });
    try {
      await session.initialize(ws.projectDir);

      const title = `mcp lifecycle ${suffix}`;
      const created = callToolJson(
        await session.callTool("create_task", {
          title,
          description: `created ${suffix}`,
          priority: "High",
          tags: ["contract", suffix],
        }),
        "create_task",
      );
      expect(created.title).toBe(title);
      expect(created.status).toBe("todo");
      expect(created.id).toMatch(/^[0-9a-f]{30}$/);
      const id = created.id as string;

      const readBack = callToolJson(
        await session.callTool("get_task", { id }),
        "get_task",
      );
      expect(readBack.id).toBe(id);
      expect(readBack.title).toBe(title);
      const taskFile = findTaskFile(ws.projectDir, id);
      expect(taskFile, "task persists to disk").toBeTruthy();
      expect(JSON.parse(readFileSync(taskFile!, "utf8")).title).toBe(title);

      const updated = callToolJson(
        await session.callTool("update_task", {
          id,
          status: "in-progress",
          description: `updated ${suffix}`,
        }),
        "update_task",
      );
      expect(updated.status).toBe("in-progress");
      expect(updated.description).toBe(`updated ${suffix}`);
      const listed = callToolJson(
        await session.callTool("list_tasks", { status: "in-progress" }),
        "list_tasks(in-progress)",
      );
      expect(listed.tasks.map((t: any) => t.id)).toContain(id);

      const commentText = `mcp comment ${suffix}`;
      const comment = callToolJson(
        await session.callTool("add_comment", { id, comment: commentText }),
        "add_comment",
      );
      expect(comment.text).toBe(commentText);
      const afterComment = callToolJson(
        await session.callTool("get_task", { id }),
        "get_task(after comment)",
      );
      expect(
        (afterComment.comments ?? []).some((c: any) => c.text === commentText),
      ).toBe(true);

      const filename = `mcp-report-${suffix}.md`;
      const content = `# mcp attached ${suffix}\n`;
      const contentB64 = Buffer.from(content).toString("base64");
      const attached = callToolJson(
        await session.callTool("attach_file", { id, filename, contentB64 }),
        "attach_file",
      );
      expect(attached.name).toBe(filename);
      const fetched = callToolJson(
        await session.callTool("get_file", { id, filename }),
        "get_file",
      );
      expect(fetched.contentB64).toBe(contentB64);
      expect(fetched.filename).toBe(filename);

      const secondTitle = `mcp claim ${suffix}`;
      const second = callToolJson(
        await session.callTool("create_task", { title: secondTitle, priority: "High" }),
        "create_task(second)",
      );
      const claimed = callToolJson(
        await session.callTool("claim_next_task", {}),
        "claim_next_task",
      );
      expect(claimed.id).toBe(second.id);
      expect(claimed.status).toBe("in-progress");
      const claimedReadBack = callToolJson(
        await session.callTool("get_task", { id: second.id as string }),
        "get_task(claimed)",
      );
      expect(claimedReadBack.status).toBe("in-progress");
      const secondFile = findTaskFile(ws.projectDir, second.id as string);
      expect(JSON.parse(readFileSync(secondFile!, "utf8")).status).toBe("in-progress");

      const notifications = callToolJson(
        await session.callTool("get_notifications", {}),
        "get_notifications",
      );
      expect(Array.isArray(notifications.notifications)).toBe(true);
      expect(
        notifications.notifications.some(
          (event: any) => event.taskId === id || event.taskId === second.id,
        ),
        `notification feed records lifecycle events (ids=${id},${second.id} body=${JSON.stringify(notifications).slice(0, 400)})`,
      ).toBe(true);

      session.assertCleanStdout("mcp lifecycle");
    } finally {
      await session.close().catch(() => undefined);
    }
  });
}

// ── dispatch ────────────────────────────────────────────────────────────────

export async function runContractCase(c: ContractCase): Promise<void> {
  switch (c.kind) {
    case "cli-help":
      return runCliHelp(c);
    case "cli-unknown-flag":
      return runCliUnknownFlag(c);
    case "cli-missing-required":
      return runCliMissingRequired(c);
    case "cli-missing-value":
      return runCliMissingValue(c);
    case "cli-invalid-choice":
      return runCliInvalidChoice(c);
    case "cli-happy":
      return runCliHappy(c);
    case "cli-lifecycle":
      return runCliLifecycle(c);
    case "cli-exit-codes":
      return runCliExitCodes(c);
    case "cli-parity":
      return runCliParity(c);
    case "cli-mcp-stdio":
      return runCliMcpStdio(c);
    case "cli-v0-openapi":
      return runCliV0Openapi(c);
    case "cli-refusal-envelope":
      return runCliRefusalEnvelope(c);
    case "mcp-tools-list":
      return runMcpToolsList(c);
    case "mcp-invalid-args":
      return runMcpInvalidArgs(c);
    case "mcp-call":
      return runMcpCall(c);
    case "mcp-cli-ref":
      return runMcpCliRef(c);
    case "mcp-lifecycle":
      return runMcpLifecycle(c);
    default:
      throw new Error(`contract harness has no dispatch for case kind ${c.kind}`);
  }
}
