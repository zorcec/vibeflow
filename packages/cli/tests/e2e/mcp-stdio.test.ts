/**
 * W4 stdio e2e — real JSON-RPC frames over the spawned
 * `vibeflow mcp --project <dir>` process.
 *
 * Deliberately raw (no SDK client): the assertions that matter are about the
 * bytes the process writes. Every non-empty stdout line must parse as a
 * JSON-RPC frame — no banner, no announcement, no update notice may leak
 * into the protocol channel — and the process must terminate when the client
 * closes stdin (the helper kills it on deadline and flags `timedOut`).
 *
 * HOME is isolated and the spawn cwd is a directory that is never the
 * `--project` target, so a passing run also proves cwd was ignored.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
// Module-anchored CLI entry + isolated env (ticket 8ac96ef9) — never
// process.cwd(), never the operator's HOME.
import { CLI_ENTRY as CLI, isolatedCliEnv } from "./spawn-isolated.js";
import { getFreePort } from "../ports.js";
/** Deadline per spawn — hitting it means "did not exit on EOF" (killed). */
const DEADLINE_MS = 15_000;

let home: string; // isolated HOME — a client spawn never trusts cwd
let projectDir: string; // the --project target (a .vibeflow store)
let scratch: string; // cwd for the refusal test — never a project

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "mcp-stdio-home-"));
  projectDir = mkdtempSync(join(tmpdir(), "mcp-stdio-proj-"));
  mkdirSync(join(projectDir, ".vibeflow"));
  scratch = mkdtempSync(join(tmpdir(), "mcp-stdio-scratch-"));
});

afterAll(() => {
  for (const dir of [home, projectDir, scratch]) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface Exchange {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  /** true when the deadline fired and the process had to be killed. */
  timedOut: boolean;
}

/**
 * Spawns `node <CLI> mcp ...`, writes one JSON line per input entry, closes
 * stdin (EOF — the case where the spawned server MUST exit) and resolves on
 * process exit. Never leaves the child behind: deadline → SIGKILL.
 *
 * `eofDelayMs` holds stdin open that long AFTER the last frame is written.
 * Zero (the default) is the historical behaviour: write everything, EOF
 * immediately. A non-zero delay is required when a frame's RESPONSE has to be
 * produced before shutdown — `tools/call start_kanban` binds a port and builds
 * a guide, and an immediate EOF would `process.exit(0)` the child out from
 * under the in-flight call.
 */
function runMcp(
  args: string[],
  input: object[],
  opts: { cwd: string; eofDelayMs?: number; env?: Record<string, string> },
): Promise<Exchange> {
  return new Promise((resolvePromise) => {
    // Isolated env (ticket 8ac96ef9) via the shared chokepoint: temp HOME,
    // no GIT_*/redirect inheritance. The SKIP-guard deletes below are
    // belt-and-braces — the builder already drops them unless explicit.
    const env: NodeJS.ProcessEnv = isolatedCliEnv({
      home,
      cwd: opts.cwd,
      env: opts.env,
    });
    // A leaked introspection guard would make the spawn a silent no-op.
    delete env.VIBEFLOW_CLI_SKIP_PARSE;
    delete env.VIBEFLOW_CLI_SKIP_REFRESH;

    const child = spawn("node", [CLI, ...args], {
      cwd: opts.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => (stdout += d));
    child.stderr.on("data", (d: string) => (stderr += d));
    child.stdin.on("error", () => {
      /* EPIPE if the server refuses/exits before we finish writing */
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, DEADLINE_MS);

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolvePromise({ stdout, stderr, code, signal, timedOut });
    });

    for (const msg of input) {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    }
    if (opts.eofDelayMs) {
      setTimeout(() => child.stdin.end(), opts.eofDelayMs);
    } else {
      child.stdin.end(); // EOF
    }
  });
}

/** Every non-empty stdout line must be a JSON-RPC frame; throws otherwise. */
function parseFrames(stdout: string): Record<string, any>[] {
  const lines = stdout.split("\n").filter((l) => l.trim() !== "");
  return lines.map((l, i) => {
    let frame: any;
    try {
      frame = JSON.parse(l);
    } catch (err) {
      throw new Error(
        `stdout line ${i + 1} is not valid JSON (protocol corruption): ${JSON.stringify(l)} — ${String(err)}`,
      );
    }
    expect(frame.jsonrpc, `stdout line ${i + 1} lacks jsonrpc field`).toBe("2.0");
    return frame;
  });
}

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "stdio-e2e", version: "0" },
  },
};
const READY = { jsonrpc: "2.0", method: "notifications/initialized" };
const LIST = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };
const GET_PROJECT = {
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: { name: "get_project", arguments: {} },
};

/** One standard session (initialize → list → call), shared by 4 tests. */
let standard: Promise<Exchange> | null = null;
function standardSession(): Promise<Exchange> {
  standard ??= runMcp(["mcp", "--project", projectDir], [INIT, READY, LIST, GET_PROJECT], {
    cwd: home, // spawn cwd is HOME — never the target
  });
  return standard;
}

describe("stdio transport (W4)", () => {
  it("stdio: stdout carries nothing but valid JSON-RPC frames", async () => {
    const run = await standardSession();
    expect(run.timedOut, "server did not exit on stdin EOF").toBe(false);
    // The hard assertion: no banner, no announcement, no notice on stdout.
    expect(run.stdout).not.toBe("");
    const frames = parseFrames(run.stdout);
    expect(frames.length).toBe(3); // initialize + tools/list + get_project responses
    // The human-facing startup line belongs on stderr, not stdout.
    expect(run.stderr).toContain("Project root:");
    expect(run.stderr).toContain(projectDir);
  });

  it("stdio: initialize reports the project root", async () => {
    const run = await standardSession();
    const init = parseFrames(run.stdout).find((f) => f.id === 1);
    expect(init, "no initialize response").toBeTruthy();
    expect(init!.result.instructions).toContain(`Project root: ${projectDir}`);
    expect(init!.result.serverInfo.name).toBe("vibeflow");
  });

  it("stdio: tools/list returns 18 tools", async () => {
    const run = await standardSession();
    const list = parseFrames(run.stdout).find((f) => f.id === 2);
    expect(list, "no tools/list response").toBeTruthy();
    const names = list!.result.tools.map((t: { name: string }) => t.name);
    // Ticket 53b622fc: export_prompt was REMOVED (breaking) — 12 became 11.
    // Then `pull` was added (board -> local additive sync), back to 12.
    // Then `get_file` (attachment download, mirror of attach_file), now 13.
    // Then the agents/team tools took it to 17, and `steer_agent` (P2-5) to 18.
    expect(names.length).toBe(18);
    expect(names).toContain("get_project");
    expect(names).toContain("pull");
  });

  it("stdio: tools/call get_project returns the --project root", async () => {
    const run = await standardSession();
    const call = parseFrames(run.stdout).find((f) => f.id === 3);
    expect(call, "no tools/call response").toBeTruthy();
    const text = call!.result.content[0].text;
    expect(typeof text).toBe("string");
    const project = JSON.parse(text as string);
    expect(project.root).toBe(resolve(projectDir));
    expect(project.root).not.toBe(home);
  });

  it("stdio: process exits when the client closes stdin (EOF)", async () => {
    // Only initialize, then EOF. runMcp resolves on exit; on a hang it
    // SIGKILLs at the deadline and timedOut flips this assertion.
    const run = await runMcp(["mcp", "--project", projectDir], [INIT], {
      cwd: scratch,
    });
    expect(run.timedOut, "spawned server hung after stdin EOF").toBe(false);
    expect(run.code).toBe(0);
    parseFrames(run.stdout); // still protocol-only
  });

  it("stdio: cwd is ignored (spawn from scratch, target is --project)", async () => {
    const run = await runMcp(["mcp", "--project", projectDir], [INIT], {
      cwd: scratch,
    });
    expect(run.code).toBe(0);
    const init = parseFrames(run.stdout).find((f) => f.id === 1);
    expect(init!.result.instructions).toContain(`Project root: ${projectDir}`);
    expect(init!.result.instructions).not.toContain(`Project root: ${scratch}`);
    // Nothing may be created in the untrusted cwd.
    expect(existsSync(join(scratch, ".vibeflow"))).toBe(false);
  });

  it("stdio: bare `mcp` (no --project) refuses, names --project, writes no stdout", async () => {
    const run = await runMcp(["mcp"], [], { cwd: scratch });
    expect(run.timedOut).toBe(false);
    expect(run.code).toBe(2); // ExitCode.USAGE
    expect(run.stdout).toBe(""); // the refusal must not touch the channel
    expect(run.stderr).toContain("--project");
    expect(run.stderr).toContain("--project <dir> is required");
    expect(existsSync(join(scratch, ".vibeflow"))).toBe(false);
  });

// ── start_kanban over the real stdio transport ──────────────────────────────
//
// The stdout-corruption regression. `serve()` used to print its whole startup
// guide (kanban URL, BOARDS & APIS, INTEGRATE INTO YOUR APP, bookmarklet) via
// console.log; under this transport stdout IS the JSON-RPC channel, so calling
// it from a tool corrupted the stream and broke the client. `ServeOptions.quiet`
// is the fix.
//
// This test MUST drive the real transport. Calling the `run:` function
// in-process would pass even with stdout polluted — the corruption only exists
// in what the SPAWNED PROCESS writes to fd 1, so only a spawn can see it.

/**
 * Ephemeral board ports (ticket o870o58w), assigned in `beforeAll`.
 *
 * These used to be a fixed 45731 / 45732 — "high, non-default" was the whole
 * safety argument, and it is not one: any leftover `vibeflow serve -p 45731`
 * from an earlier lane makes `start_kanban` refuse, and the spec then fails as
 * "did not bind a reachable kanban URL" in a lane that changed nothing here.
 * Two distinct OS-assigned ports cannot collide with a stranger's leftover.
 */
let KANBAN_PORT = 0;
let SECOND_KANBAN_PORT = 0;

/**
 * Markers that appear ONLY in `serve()`'s raw console output, never in a tool
 * payload.
 *
 * "INTEGRATE INTO YOUR APP" is deliberately absent: the guide text legitimately
 * contains it, so asserting on it would be a false positive. These four are
 * printed by nothing but the banner.
 */
const BANNER_ONLY = [
  "\u2713 Vibeflow running",
  "BOARDS & APIS",
  "Press Ctrl+C to stop",
  "  Kanban board    ",
];

/** Polls `url` until it answers or the budget runs out. The spawned server
 * lives only as long as the child process, so reachability has to be probed
 * WHILE the session is in flight — not after it resolves on exit. */
async function pollUntilOk(url: string, budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function startKanbanCall(id: number, port: number) {
  return {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "start_kanban", arguments: { port } },
  };
}

/** initialize → notifications/initialized → tools/call start_kanban, holding
 * stdin open long enough for the call to be answered. */
function startKanbanSession(port: number): Promise<Exchange> {
  return runMcp(
    ["mcp", "--project", projectDir],
    [INIT, READY, startKanbanCall(2, port)],
    { cwd: home, eofDelayMs: 8000 },
  );
}

describe("start_kanban over stdio (stdout-corruption regression)", () => {
  beforeAll(async () => {
    KANBAN_PORT = await getFreePort();
    // A second, DIFFERENT port: `getFreePort()` releases what it probes, so two
    // consecutive calls can return the same number, and these two servers must
    // not share one.
    do {
      SECOND_KANBAN_PORT = await getFreePort();
    } while (SECOND_KANBAN_PORT === KANBAN_PORT);
  });

  let session: Promise<Exchange> | null = null;
  function session_(): Promise<Exchange> {
    session ??= startKanbanSession(KANBAN_PORT);
    return session;
  }

  afterAll(async () => {
    // The child binds a port and exits on EOF; runMcp's deadline kills it if
    // it somehow outlives the test, so nothing is left listening.
    await session_().catch(() => {});
  });

  it("does NOT corrupt the JSON-RPC stream when it starts the server", async () => {
    const run = await session_();
    // The hard assertion. `serve()` printing its banner here would put a
    // non-JSON line ("  ✓ Vibeflow running · http://…") on the protocol
    // channel, and parseFrames throws naming the offending line.
    const frames = parseFrames(run.stdout);
    expect(frames.length).toBe(2); // initialize + tools/call
    // Belt-and-braces: no banner-only string reached the channel either.
    for (const marker of BANNER_ONLY) {
      expect(run.stdout, `banner leaked to stdout: ${marker}`).not.toContain(
        marker,
      );
    }
  });

  it("answers start_kanban with a real kanban URL, and the board is reachable", async () => {
    // Its OWN session, not session_(): the shared one is resolved by now and
    // runMcp resolves on process EXIT, so the port it bound is already gone.
    // Reachability has to be probed while the child is alive.
    //
    // The budget is 60 s, not 20 s (ticket o870o58w): MEASURED on a box
    // running four lanes at once, the spawned child could not reach a served
    // board inside 20 s and this spec failed with "did not bind a reachable
    // kanban URL" while the product was fine (it passed alone and on the next
    // push). The URL assertions below are unchanged — only the patience is.
    const pending = startKanbanSession(SECOND_KANBAN_PORT);
    const reachable = await pollUntilOk(
      `http://localhost:${SECOND_KANBAN_PORT}/kanban`,
      60_000,
    );
    expect(reachable, "start_kanban did not bind a reachable kanban URL").toBe(
      true,
    );

    const run = await pending;
    const call = parseFrames(run.stdout).find((f) => f.id === 2);
    expect(call, "no tools/call response for start_kanban").toBeTruthy();
    expect(call!.error, "start_kanban refused").toBeUndefined();
    const payload = JSON.parse(call!.result.content[0].text as string);
    expect(payload.started).toBe(true);
    expect(payload.kanbanUrl).toBe(`http://localhost:${SECOND_KANBAN_PORT}/kanban`);
    expect(payload.injectUrl).toBe(`http://localhost:${SECOND_KANBAN_PORT}/inject`);
    expect(payload.guide.scriptTag).toBe(
      `<script src="http://localhost:${SECOND_KANBAN_PORT}/vibeflow-overlay.js" data-vibeflow-overlay></script>`,
    );
    // The instruction block the CLI prints, ANSI-free.
    expect(payload.instructions).toContain(
      `Kanban board: http://localhost:${SECOND_KANBAN_PORT}/kanban`,
    );
    expect(payload.instructions).toContain(
      "npx @vibeflow-tools/cli tasks --next",
    );
    // Budget for the 60 s reachability poll (ticket o870o58w) — the e2e
    // default is 30 s, which would cut the poll short and re-create the flake.
  }, 90_000);

  it("both new tools are discoverable over stdio tools/list", async () => {
    const run = await runMcp(
      ["mcp", "--project", projectDir],
      [INIT, READY, LIST],
      { cwd: home, eofDelayMs: 3000 },
    );
    const list = parseFrames(run.stdout).find((f) => f.id === 2);
    const names = (list!.result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toContain("start_kanban");
    expect(names).toContain("get_integration_guide");
  });
});

describe("get_integration_guide over stdio", () => {
  it("reports that the server is not running and names start_kanban", async () => {
    const call = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_integration_guide", arguments: {} },
    };
    const run = await runMcp(
      ["mcp", "--project", projectDir],
      [INIT, READY, call],
      { cwd: home, eofDelayMs: 3000 },
    );
    parseFrames(run.stdout); // protocol-only, like every other tool
    const res = parseFrames(run.stdout).find((f) => f.id === 2);
    const payload = JSON.parse(res!.result.content[0].text as string);
    expect(payload.serverRunning).toBe(false);
    // Instructions against the DEFAULT port, plus the explicit signal.
    expect(payload.kanbanUrl).toBe("http://localhost:3700/kanban");
    expect(payload.instructions).toContain("NOT running");
    expect(payload.instructions).toContain("start_kanban");
  });
});
});

describe("module hooks over local stdio MCP (Stage 1.5, ADR-0006)", () => {
  const HOOK_ENV = { VIBEFLOW_HOOKS: "1", VIBEFLOW_TRUST_HOOKS: "1" };

  function writeModuleHook(project: string, body: string): void {
    // v2: one file per TOOL — the MCP key is update_task (not the
    // task.update activity), flat in .vibeflow-hooks/.
    const dir = join(project, ".vibeflow-hooks");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "update_task.after.hook.mjs"), body);
  }

  function freshProject(): string {
    const dir = mkdtempSync(join(tmpdir(), "mcp-hook-proj-"));
    mkdirSync(join(dir, ".vibeflow"));
    return dir;
  }

  function createCall(id: number, title: string) {
    return {
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "create_task", arguments: { title } },
    };
  }

  function updateCall(id: number, taskId: string, status: string) {
    return {
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "update_task", arguments: { id: taskId, status } },
    };
  }

  it("update_task carries the module instruction; every stdout line stays a JSON-RPC frame", async () => {
    const project = freshProject();
    // Marker OUTSIDE the project: proves the hook ran exactly once here.
    const marker = join(mkdtempSync(join(tmpdir(), "mcp-hook-marker-")), "runs.log");
    writeModuleHook(
      project,
      `import { appendFileSync } from "node:fs";\n` +
        `export default async (envelope) => {\n` +
        `  appendFileSync(${JSON.stringify(marker)}, "run\\n");\n` +
        `  return { instructions: "mcp saw " + envelope.payload.taskId };\n` +
        `};`,
    );
    // create first (response id 11 carries its task id), then update (id 12).
    // The create runs hook-free: task.create's shipped default is a no-op,
    // so its payload must carry NO instructions key at all.
    const created = await runMcp(
      ["mcp", "--project", project],
      [INIT, READY, createCall(11, "mcp hook task")],
      { cwd: home, eofDelayMs: 8000, env: HOOK_ENV },
    );
    expect(created.timedOut).toBe(false);
    const createFrames = parseFrames(created.stdout);
    const createRes = createFrames.find((f) => f.id === 11);
    expect(createRes, "no create_task response").toBeTruthy();
    expect(createRes!.error).toBeUndefined();
    const createdTask = JSON.parse(createRes!.result.content[0].text as string) as {
      id: string;
      instructions?: string[];
    };
    expect(typeof createdTask.id).toBe("string");
    expect("instructions" in createdTask).toBe(false);

    const updated = await runMcp(
      ["mcp", "--project", project],
      [INIT, READY, updateCall(12, createdTask.id, "in-progress")],
      { cwd: home, eofDelayMs: 8000, env: HOOK_ENV },
    );
    expect(updated.timedOut).toBe(false);
    // Protocol purity first: a hook instruction must never become a frame.
    const updateFrames = parseFrames(updated.stdout);
    const updateRes = updateFrames.find((f) => f.id === 12);
    expect(updateRes, "no update_task response (match by request id)").toBeTruthy();
    expect(updateRes!.error).toBeUndefined();
    const payload = JSON.parse(updateRes!.result.content[0].text as string) as {
      id: string;
      status?: string;
      instructions?: string[];
    };
    expect(payload.id).toBe(createdTask.id);
    expect(payload.status).toBe("in-progress");
    expect(payload.instructions).toEqual([`mcp saw ${createdTask.id}`]);
    expect(readFileSync(marker, "utf-8")).toBe("run\n");
    rmSync(project, { recursive: true, force: true });
  });

  it("two sequential updates in one MCP process EACH run (action scope, count 2)", async () => {
    const project = freshProject();
    const marker = join(mkdtempSync(join(tmpdir(), "mcp-hook-marker2-")), "runs.log");
    writeModuleHook(
      project,
      `import { appendFileSync } from "node:fs";\n` +
        `export default async () => { appendFileSync(${JSON.stringify(marker)}, "run\\n"); return {}; };\n`,
    );
    const created = await runMcp(
      ["mcp", "--project", project],
      [INIT, READY, createCall(21, "twice-updated")],
      { cwd: home, eofDelayMs: 8000, env: HOOK_ENV },
    );
    const taskId = (
      JSON.parse(
        parseFrames(created.stdout).find((f) => f.id === 21)!.result.content[0].text as string,
      ) as { id: string }
    ).id;
    // Both updates ride ONE session: same process, two actions, two runs.
    // (Both are plain writes — the review transition has its own gates and
    // a refused write correctly emits nothing.)
    const secondUpdate = {
      jsonrpc: "2.0",
      id: 23,
      method: "tools/call",
      params: { name: "update_task", arguments: { id: taskId, title: "twice-updated-2" } },
    };
    const run = await runMcp(
      ["mcp", "--project", project],
      [INIT, READY, updateCall(22, taskId, "in-progress"), secondUpdate],
      { cwd: home, eofDelayMs: 8000, env: HOOK_ENV },
    );
    expect(run.timedOut).toBe(false);
    const frames = parseFrames(run.stdout);
    const first = frames.find((f) => f.id === 22);
    expect(first, "no response for request 22").toBeTruthy();
    expect(first!.error).toBeUndefined();
    expect(
      (JSON.parse(first!.result.content[0].text as string) as { status?: string }).status,
    ).toBe("in-progress");
    const second = frames.find((f) => f.id === 23);
    expect(second, "no response for request 23").toBeTruthy();
    expect(second!.error).toBeUndefined();
    expect(
      (JSON.parse(second!.result.content[0].text as string) as { title?: string }).title,
    ).toBe("twice-updated-2");
    // The {} no-op carries no instructions — but BOTH hooks executed.
    expect(readFileSync(marker, "utf-8")).toBe("run\nrun\n");
    rmSync(project, { recursive: true, force: true });
  });

  it("import-time console chatter stays stderr-only and never becomes a frame", async () => {
    const project = freshProject();
    writeModuleHook(
      project,
      `console.log('{"fake":"protocol"}');\nexport default async () => ({});`,
    );
    const created = await runMcp(
      ["mcp", "--project", project],
      [INIT, READY, createCall(31, "chatty hook task")],
      { cwd: home, eofDelayMs: 8000, env: HOOK_ENV },
    );
    const taskId = (
      JSON.parse(
        parseFrames(created.stdout).find((f) => f.id === 31)!.result.content[0].text as string,
      ) as { id: string }
    ).id;
    const run = await runMcp(
      ["mcp", "--project", project],
      [INIT, READY, updateCall(32, taskId, "in-progress")],
      { cwd: home, eofDelayMs: 8000, env: HOOK_ENV },
    );
    expect(run.timedOut).toBe(false);
    // Still protocol-only: the chatter never reaches the channel.
    const frames = parseFrames(run.stdout);
    const res = frames.find((f) => f.id === 32);
    expect(res, "no update_task response").toBeTruthy();
    expect(res!.error).toBeUndefined();
    // The write still landed (fail-open); the loader-top console guard
    // rerouted the chatter to stderr (owner ticket c478fd86), so there is
    // no HOOK_BAD_OUTPUT and the {} no-op carries no instructions.
    const payload = JSON.parse(res!.result.content[0].text as string) as {
      status?: string;
      instructions?: string[];
    };
    expect(payload.status).toBe("in-progress");
    expect(payload.instructions).toBeUndefined();
    expect(run.stderr).toContain('{"fake":"protocol"}');
    expect(run.stderr).not.toContain("HOOK_BAD_OUTPUT");
    rmSync(project, { recursive: true, force: true });
  });
});
