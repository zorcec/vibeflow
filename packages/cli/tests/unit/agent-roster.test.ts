/**
 * `list_agents`' hosted half, and the delegation that depends on it (ticket
 * emv8rdtmca6crrma8jy6v77z, plan §P2-9).
 *
 * The tool is the fourth verb of the agent protocol (ADR-0008 item 7), and its
 * job is VALIDATION: `delegate_task` resolves a NAME, so a roster that cannot
 * answer is a delegation that guesses. These tests drive the REAL wire path —
 * a local HTTP stub standing in for the hosted board — because the failure this
 * ticket fixes was exactly a client that never made the request.
 *
 * The three rules pinned here:
 *  1. an OFFLINE agent is listed as `live: false`, never omitted;
 *  2. nothing is invented — no status, no last-seen: only the row and presence;
 *  3. `delegate_task` refuses an unknown / cross-board name using THIS lookup,
 *     and writes nothing when it does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";

vi.mock("../../src/auth/project-auth.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/auth/project-auth.js")>();
  return { ...actual, resolveProjectAuth: vi.fn() };
});

import { resolveProjectAuth } from "../../src/auth/project-auth.js";
import { localAuth, saasAuth } from "./helpers/mock-project-auth.js";
import { listAgentsOp, delegateTask } from "../../src/core/operations/agents.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { createTask, listTasks } from "../../src/core/tasks.js";
import { writeProjectPointer } from "../../src/auth/project-pointer.js";

let projectDir: string;
let server: Server | null = null;
let requests: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
let reply: { status: number; body: unknown } = { status: 200, body: {} };
/** Mutable hosted-board task row for delegation write tests. */
let hostedTask: Record<string, unknown> | null = null;

/** A stub board on a real socket: the roster read is an HTTP call, so it is tested as one. */
async function startBoard(): Promise<void> {
  requests = [];
  server = createServer((req, res) => {
    requests.push({
      method: req.method ?? "",
      url: req.url ?? "",
      headers: req.headers as Record<string, string>,
    });
    // The board-scope resolver lists boards when the project has no pointer
    // (ticket at96t1kc0pqoakmuh0qn8zg1): an empty list means "no auto-select",
    // so the roster falls back to the credential's scope exactly as before.
    if ((req.url ?? "").startsWith("/api/cli/workspaces")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: [], nextCursor: null }));
      return;
    }
    const path = (req.url ?? "").split("?")[0] as string;
    if (hostedTask !== null && path === `/api/v0/tasks/${String(hostedTask.id)}`) {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        if (req.method === "PATCH") {
          hostedTask = {
            ...hostedTask,
            ...(JSON.parse(body || "{}") as Record<string, unknown>),
          };
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...hostedTask!, comments: [], files: [] }));
      });
      return;
    }
    res.writeHead(reply.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const { port } = server!.address() as AddressInfo;
  process.env.VIBEFLOW_API_URL = `http://127.0.0.1:${port}`;
}

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vf-roster-"));
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  vi.mocked(resolveProjectAuth).mockResolvedValue(localAuth(projectDir));
  delete process.env.VIBEFLOW_ACTOR;
  // Each test owns its request log; a test that expects NO request must not see
  // one left behind by the previous stub.
  requests = [];
  hostedTask = null;
});

afterEach(async () => {
  vi.mocked(resolveProjectAuth).mockReset();
  if (server !== null) {
    await new Promise<void>((r) => server!.close(() => r()));
    server = null;
  }
  rmSync(projectDir, { recursive: true, force: true });
  delete process.env.VIBEFLOW_API_URL;
  delete process.env.VIBEFLOW_ACTOR;
});

/** One hosted row, exactly as `GET /api/v0/agents` serializes it. */
function hostedRow(patch: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "ag_1",
    name: "Ada",
    role: "orchestrator",
    harness: "pi",
    harnessVersion: "1.2.0",
    notify: true,
    settings: {},
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    live: false,
    ...patch,
  };
}

describe("list_agents — the hosted board", () => {
  it("lists an OFFLINE agent as live:false (never omitted) and reports the front door", async () => {
    await startBoard();
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    reply = {
      status: 200,
      body: {
        agents: [
          hostedRow({ id: "ag_orch", name: "Ada", role: "orchestrator", live: true }),
          // Not streaming: the one case a naive client would drop.
          hostedRow({ id: "ag_worker", name: "Bo", role: "worker", live: false }),
        ],
        orchestrator: "Ada",
        frontDoor: { id: "ag_orch", name: "Ada" },
      },
    };

    const result = await listAgentsOp(
      { projectDir, mode: "saas" } as never,
      {},
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // One roster request, the v0 roster path, scoped to the board.
    const rosterRequests = requests.filter((r) => r.url === "/api/v0/agents");
    expect(rosterRequests).toHaveLength(1);
    expect(rosterRequests[0]!.method).toBe("GET");
    expect(rosterRequests[0]!.headers.authorization).toBe(
      `Bearer ${saasAuth().token}`,
    );
    expect(rosterRequests[0]!.headers["x-vibeflow-scope"]).toBe(
      saasAuth().workspaceId,
    );

    expect(result.data.source).toBe("online");
    expect(result.data.agents.map((a) => [a.name, a.live])).toEqual([
      ["Ada", true],
      ["Bo", false],
    ]);
    expect(result.data.orchestrator).toBe("Ada");
    expect(result.data.frontDoor).toEqual({ id: "ag_orch", name: "Ada" });
    // No invented status: the row carries no "working on X" and no last-seen,
    // because the board does not send one (ADR-0008 items 1-2).
    for (const agent of result.data.agents) {
      expect(Object.keys(agent)).not.toContain("status");
      expect(Object.keys(agent)).not.toContain("lastSeenAt");
      expect(Object.keys(agent)).not.toContain("currentTask");
    }
  });

  it("scopes the roster to the project's board pointer, not the credential's workspace", async () => {
    await startBoard();
    vi.mocked(resolveProjectAuth).mockResolvedValue(
      saasAuth({ workspaceId: "credential-workspace" }),
    );
    writeProjectPointer(projectDir, {
      apiUrl: process.env.VIBEFLOW_API_URL!,
      id: "board-7",
    });
    reply = {
      status: 200,
      body: {
        agents: [hostedRow({ id: "ag_orch", name: "Ada", role: "orchestrator", live: true })],
        orchestrator: "Ada",
        frontDoor: { id: "ag_orch", name: "Ada" },
      },
    };

    const result = await listAgentsOp({ projectDir, mode: "saas" } as never, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The pointer is the scope (the credential's workspace id is NOT the
    // board — sending it on a multi-board account answers an empty roster).
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe("/api/v0/agents");
    expect(requests[0]!.headers["x-vibeflow-scope"]).toBe("board-7");
    expect(result.data.agents.map((a) => a.name)).toEqual(["Ada"]);
  });

  it("refuses rather than answering an empty roster when the board cannot be read", async () => {
    await startBoard();
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    reply = { status: 500, body: { error: "board is down" } };

    const result = await listAgentsOp({ projectDir, mode: "saas" } as never, {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // "No agents on this board" is a CLAIM; a board that did not answer has not
    // made it.
    expect(result.error.code).toBe("HTTP_ERROR");
    expect(result.error.message).toContain("board is down");
  });

  it("keeps the LOCAL twin when the project is not linked", async () => {
    addAgent(projectDir, { name: "Bo" });
    const result = await listAgentsOp({ projectDir, mode: "local" } as never, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.source).toBe("local");
    expect(result.data.agents.map((a) => [a.name, a.live])).toEqual([["Bo", false]]);
    expect(requests).toHaveLength(0);
  });
});

describe("delegate_task — validates against the board's own roster", () => {
  beforeEach(async () => {
    await startBoard();
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    reply = {
      status: 200,
      body: {
        agents: [hostedRow({ id: "ag_worker", name: "Bo", role: "worker" })],
        orchestrator: null,
        frontDoor: null,
      },
    };
  });

  it("refuses an unknown (or cross-board) name using the roster, writing nothing", async () => {
    // A stale local registry is exactly the trap: the name exists in THIS
    // checkout but not on the board the ticket belongs to.
    addAgent(projectDir, { name: "Ghost" });
    const task = createTask(projectDir, { title: "Ship the roster" });

    const result = await delegateTask(
      { projectDir, mode: "saas" } as never,
      { taskId: task.id, agent: "Ghost" },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("AGENT_NOT_FOUND");
    expect(result.error.message).toContain("on this board");
    expect(result.error.suggestion).toContain("list_agents");
    // Nothing was written: no assignment, no brief, no status change.
    expect(listTasks(projectDir).find((t) => t.id === task.id)?.agent).toBeUndefined();
  });

  it("assigns when the roster HAS the name — matched like the registry's name key", async () => {
    // Hosted delegation resolves and writes the BOARD's task (not a local
    // mirror), so the board stub carries the task for this case.
    hostedTask = {
      id: "hostedtask00000000000000000001",
      title: "Ship the roster",
      description: "",
      status: "todo",
      agent: null,
      createdAt: "2026-12-27T22:00:00.000Z",
      updatedAt: "2026-12-27T22:00:00.000Z",
    };
    const result = await delegateTask(
      { projectDir, mode: "saas" } as never,
      { taskId: String(hostedTask.id), agent: " bo " },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The ROW's spelling is stored, not the caller's — one name, one identity.
    expect(result.data.agent).toBe("Bo");
    expect(hostedTask.agent).toBe("Bo");
  });

  it("does not reach the network for a local project", async () => {
    addAgent(projectDir, { name: "Bo" });
    const task = createTask(projectDir, { title: "Local handoff" });
    const result = await delegateTask(
      { projectDir, mode: "local" } as never,
      { taskId: task.id, agent: "Bo" },
    );
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(0);
  });
});
