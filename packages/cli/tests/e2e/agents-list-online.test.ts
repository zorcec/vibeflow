/**
 * `vibeflow agents list` against a hosted board (ticket at96t1kc0pqoakmuh0qn8zg1).
 *
 * The command used to read ONLY the local registry (`.vibeflow/agents/`), so a
 * project linked to a hosted board was told "No agents registered on this
 * board" while the board itself listed a full team — `agents list` disagreed
 * with `list_agents` and with the Team panel. It now reads the board's roster
 * through the SAME helper the MCP tool uses (same scope, same rows) and prints
 * it with the same table, tagged `[online · …]`.
 *
 * Driven against the real `dist` binary and a local HTTP double, exactly like
 * `notifications-online.test.ts`: the pointer is the secret-free
 * `.vibeflow/settings.json` workspace link, the secret lives in a temp HOME.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { spawn } from "node:child_process";
import { isolatedCliEnv } from "./spawn-isolated.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const CLI_ENTRY = fileURLToPath(new URL("../../dist/cli/index.js", import.meta.url));

interface Captured {
  path: string;
  authorization: string | undefined;
  scope: string | undefined;
}

let server: Server;
let baseUrl: string;
let captured: Captured[];
let rosterReply: { status: number; body: unknown };

let home: string;
let projectDir: string;

const ROSTER = {
  agents: [
    {
      id: "ag_orch",
      name: "Orca",
      role: "orchestrator",
      harness: "pi",
      harnessVersion: "1.10.0",
      model: null,
      notify: true,
      settings: {},
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      live: true,
      status: "available",
    },
    {
      id: "ag_worker",
      name: "PC",
      role: "worker",
      harness: "pi",
      harnessVersion: "1.10.0",
      model: null,
      notify: false,
      settings: {},
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      live: false,
      status: "unavailable",
    },
  ],
  orchestrator: "Orca",
  frontDoor: { id: "ag_orch", name: "Orca" },
};

beforeEach(async () => {
  captured = [];
  rosterReply = { status: 200, body: ROSTER };
  server = createServer((req, res) => {
    captured.push({
      path: req.url ?? "",
      authorization: req.headers.authorization,
      scope: req.headers["x-vibeflow-scope"] as string | undefined,
    });
    // Board listing for scope auto-select (never reached: the project has a pointer).
    if ((req.url ?? "").startsWith("/api/cli/workspaces")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ items: [], nextCursor: null }));
      return;
    }
    res.writeHead(rosterReply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(rosterReply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${address.port}`;

  home = mkdtempSync(join(tmpdir(), "vf-agents-list-home-"));
  projectDir = mkdtempSync(join(tmpdir(), "vf-agents-list-proj-"));
  mkdirSync(join(home, ".vibeflow"), { recursive: true });
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });

  const credentialsPath = join(home, ".vibeflow", "credentials.json");
  writeFileSync(
    credentialsPath,
    JSON.stringify({
      [baseUrl]: {
        token: "vbf_pat_deadbeef_testonly",
        // The CREDENTIAL's workspace is NOT the board (multi-board account) —
        // the roster must be scoped to the project pointer's board id.
        workspaceId: "credential-workspace",
        account: "e2e@vibeflow.tools",
        updatedAt: "2026-11-22T00:00:00.000Z",
      },
    }),
  );
  chmodSync(credentialsPath, 0o600);

  writeFileSync(
    join(projectDir, ".vibeflow", "settings.json"),
    JSON.stringify({ workspace: { apiUrl: baseUrl, id: "board-xyz" } }),
  );
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(home, { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
});

function runCli(args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
      cwd: projectDir,
      env: isolatedCliEnv({
        home,
        cwd: projectDir,
        env: {
          VIBEFLOW_API_URL: baseUrl,
          VIBEFLOW_EVENTS: "1",
          VIBEFLOW_HOOKS: "0",
        },
      }),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

describe("vibeflow agents list — the hosted board's roster (e2e, local HTTP double)", () => {
  it("lists the board's agents, scoped to the pointer's board — not the credential's workspace", async () => {
    const run = await runCli(["agents", "list", "--json"]);
    expect(run.stderr).not.toContain("legacy global token");
    expect(run.status, run.stderr).toBe(0);

    const body = JSON.parse(run.stdout) as {
      source: string;
      mode: string;
      agents: Array<{ name: string; live: boolean }>;
      orchestrator: string | null;
      frontDoor: { name: string } | null;
      board: { id: string };
      localFile: boolean;
    };
    expect(body.source).toBe("online");
    expect(body.localFile).toBe(false);
    expect(body.mode).toBe("online");
    expect(body.agents.map((a) => [a.name, a.live])).toEqual([
      ["Orca", true],
      ["PC", false],
    ]);
    expect(body.orchestrator).toBe("Orca");
    expect(body.frontDoor?.name).toBe("Orca");
    expect(body.board.id).toBe("board-xyz");

    const rosterCalls = captured.filter((c) => c.path === "/api/v0/agents");
    expect(rosterCalls).toHaveLength(1);
    expect(rosterCalls[0]!.authorization).toBe("Bearer vbf_pat_deadbeef_testonly");
    expect(rosterCalls[0]!.scope).toBe("board-xyz");
  });

  it("prints the human table with the online tag and the front door", async () => {
    const run = await runCli(["agents", "list"]);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain("Board: board-xyz");
    expect(run.stdout).toContain("[online · board board-x… · no local file]");
    expect(run.stdout).toContain("Orca");
    expect(run.stdout).toContain("PC");
    expect(run.stdout).toContain("Front door: Orca");
    expect(run.stdout).not.toContain("No agents registered on this board");
  });

  it("refuses loudly when the board roster cannot be read (never an empty 'no agents' claim)", async () => {
    rosterReply = { status: 500, body: { error: "board is down" } };
    const run = await runCli(["agents", "list"]);
    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toContain("No agents registered on this board");
  });
});
