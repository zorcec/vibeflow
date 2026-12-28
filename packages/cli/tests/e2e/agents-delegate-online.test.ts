/**
 * `vibeflow agents delegate` against a hosted board (ticket
 * r8j28p5gn9wm5mio4yvjv1ks).
 *
 * Repro pinned here: a project linked to a hosted board delegates an
 * ONLINE-ONLY task (no local `.vibeflow/tasks/*.json` mirror). Delegation
 * used to resolve the task through the local task store, so it refused with
 * `No task <id> on this board.` while `tasks --get` resolved the same task
 * online. The operation must write the assignee + `## Brief` to the board
 * (same authority as `tasks --edit`), keep the brief section replaced in
 * place, and validate the agent against the board's roster.
 *
 * Driven against the real `dist` binary and a local HTTP double, exactly
 * like `agents-list-online.test.ts`: the pointer is the secret-free
 * `.vibeflow/settings.json` workspace link, the secret lives in a temp
 * HOME, and the fake board keeps mutable task state so PATCHes are proven
 * durable.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli } from "./mcp-helpers.js";
import { setupSaaSMode } from "../helpers/saas-auth.js";

const TASK_ID = "onlineonly0000000000000000001";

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

interface RecordedRequest {
  method: string;
  path: string;
  body: string;
}

function boardTask(description = "Initial description."): Record<string, unknown> {
  return {
    id: TASK_ID,
    title: "Online-only feature task",
    description,
    status: "todo",
    type: "Feature",
    priority: "High",
    agent: null,
    author: "owner@example.com",
    boardId: "board-xyz",
    createdAt: "2026-12-27T22:00:00.000Z",
    updatedAt: "2026-12-27T22:00:00.000Z",
  };
}

let server: Server;
let baseUrl: string;
let requests: RecordedRequest[];
let taskState: Record<string, unknown>;
let home: string;
let projectDir: string;

beforeEach(async () => {
  requests = [];
  taskState = boardTask();
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0] as string;
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push({ method: req.method ?? "", path, body });
      const finish = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.method === "GET" && path === "/api/v0/agents") {
        finish(200, ROSTER);
        return;
      }
      if (req.method === "GET" && path === `/api/v0/tasks/${TASK_ID}`) {
        // comments/files arrays make hydrateSaasTask skip extra reads.
        finish(200, { ...taskState, comments: [], files: [] });
        return;
      }
      if (req.method === "PATCH" && path === `/api/v0/tasks/${TASK_ID}`) {
        const patch = JSON.parse(body || "{}") as Record<string, unknown>;
        taskState = { ...taskState, ...patch };
        finish(200, taskState);
        return;
      }
      finish(404, { error: "not found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${address.port}`;

  home = mkdtempSync(join(tmpdir(), "vf-agents-delegate-home-"));
  projectDir = mkdtempSync(join(tmpdir(), "vf-agents-delegate-proj-"));
  setupSaaSMode({ home, store: projectDir, apiUrl: baseUrl, workspaceId: "board-xyz" });
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(home, { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
});

function patches(): Array<Record<string, unknown>> {
  return requests
    .filter((r) => r.method === "PATCH" && r.path === `/api/v0/tasks/${TASK_ID}`)
    .map((r) => JSON.parse(r.body || "{}") as Record<string, unknown>);
}

function runDelegate(args: string[]) {
  return spawnCli(["agents", "delegate", ...args], {
    cwd: projectDir,
    home,
    env: { VIBEFLOW_API_URL: baseUrl, VIBEFLOW_HOOKS: "0" },
  });
}

describe("vibeflow agents delegate — online-only task on a hosted board", () => {
  it("resolves the board task and writes assignee + ## Brief to the board", async () => {
    // No local task mirror exists — this is the ticket's repro condition.
    expect(existsSync(join(projectDir, ".vibeflow", "tasks"))).toBe(false);

    const run = await runDelegate([
      TASK_ID,
      "--to",
      "PC",
      "--brief",
      "Ship the v0 route.",
      "--json",
    ]);
    expect(run.stderr).not.toContain("legacy global token");
    expect(run.code, run.stderr).toBe(0);

    expect(JSON.parse(run.stdout)).toEqual({
      taskId: TASK_ID,
      agent: "PC",
      unchanged: false,
      briefWritten: true,
    });

    // One PATCH for the assignee and one for the brief — both targeting the
    // board, with no local task file minted as a side effect.
    expect(patches()).toEqual([
      { agent: "PC" },
      { description: "Initial description.\n\n## Brief\n\nShip the v0 route." },
    ]);
    expect(taskState.agent).toBe("PC");
    expect(taskState.description).toBe(
      "Initial description.\n\n## Brief\n\nShip the v0 route.",
    );
    expect(taskState.status).toBe("todo");
    expect(existsSync(join(projectDir, ".vibeflow", "tasks"))).toBe(false);
  });

  it("replaces an existing ## Brief in place on the board, keeping later sections", async () => {
    taskState = boardTask(
      "Intro paragraph.\n\n## Brief\n\nold scope\n\n## Evidence\n\nproof",
    );

    const run = await runDelegate([
      TASK_ID,
      "--to",
      "PC",
      "--brief",
      "new scope",
      "--json",
    ]);
    expect(run.code, run.stderr).toBe(0);

    const description = taskState.description as string;
    expect(description).toBe(
      "Intro paragraph.\n\n## Brief\n\nnew scope\n\n## Evidence\n\nproof",
    );
    expect(description.match(/## Brief/g)).toHaveLength(1);
    expect(description).not.toContain("old scope");
    expect(description).toContain("## Evidence\n\nproof");
  });

  it("validates the agent against the hosted roster and writes nothing on refusal", async () => {
    const run = await runDelegate([
      TASK_ID,
      "--to",
      "Ghost",
      "--brief",
      "should not land",
      "--json",
    ]);
    expect(run.code).not.toBe(0);
    const refusal = JSON.parse(run.stderr) as {
      ok: boolean;
      error: { message: string };
    };
    expect(refusal.ok).toBe(false);
    expect(refusal.error.message).toContain('No agent named "Ghost" on this board.');
    expect(patches()).toHaveLength(0);
    expect(taskState.agent).toBeNull();
    expect(taskState.description).toBe("Initial description.");
  });
});
