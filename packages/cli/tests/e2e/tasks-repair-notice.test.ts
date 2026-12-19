/**
 * CLI e2e — listing notices for online vs local task records (ticket
 * o69uccezsw25q29au7q7c7ia).
 *
 * Online rows are server-owned projections. The v0 serializer always sends
 * `links: []` for a task with no edges, and compatibility repairs there are
 * silent: a normal `tasks` listing must never tell the user to run the
 * local-only `tasks --normalize` for online rows, and the notice must never
 * recur as a dead end. Local drift keeps its repaired notice (naming only the
 * locally fixable ids), and genuine quarantine still warns — with
 * board-specific wording for online rows.
 */
import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import { spawnCli } from "./mcp-helpers.js";
import { setupSaaSMode } from "../helpers/saas-auth.js";

const cleanups: Array<() => void> = [];
function freshDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** A row in the exact shape serializeV0Task emits (including links: []). */
function serverShapedRow(
  id: string,
  title: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    externalId: id,
    title,
    description: "",
    type: "Task",
    priority: "Medium",
    status: "todo",
    agent: null,
    model: null,
    selector: "/",
    cssSelector: null,
    file: null,
    line: null,
    col: null,
    component: null,
    url: null,
    reportBack: false,
    commits: null,
    author: "server-author",
    annotatedElementText: null,
    tags: [],
    links: [],
    branchName: null,
    verified: null,
    needsAttention: false,
    attentionReasonId: null,
    createOrigin: "cli",
    assigneeOrigin: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

async function startFakeBoard(rows: Record<string, unknown>[]): Promise<string> {
  const server: Server = createServer((req, res) => {
    const finish = (code: number, payload: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    const pathname = (req.url ?? "/").split("?")[0] as string;
    if (req.method === "GET" && pathname === "/api/v0/boards") {
      finish(200, { items: [{ id: "board-1", name: "B1" }], nextCursor: null });
      return;
    }
    if (req.method === "GET" && pathname === "/api/v0/tasks") {
      finish(200, { items: rows, nextCursor: null });
      return;
    }
    finish(404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );
  const { port } = server.address() as { port: number };
  return `http://127.0.0.1:${port}`;
}

function localRecord(id: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title,
    description: "",
    status: "todo",
    selector: "/",
    created: "2026-01-01T00:00:00.000Z",
    comments: [],
    files: [],
    ...extra,
  };
}

describe("listing repair notices — online vs local (o69uccezsw25q29au7q7c7ia)", () => {
  it("online listing with server-shaped links: [] prints no repair notice (human + --json)", async () => {
    const store = freshDir("repair-notice-online-store-");
    const home = freshDir("repair-notice-online-home-");
    const apiUrl = await startFakeBoard([
      serverShapedRow("online-one", "Online one"),
      serverShapedRow("online-two", "Online two"),
    ]);
    setupSaaSMode({ home, store, apiUrl });

    const human = await spawnCli(["tasks", store], {
      cwd: store,
      home,
      env: { VIBEFLOW_API_URL: apiUrl },
    });
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("Online one");
    expect(human.stderr).not.toContain("repaired in memory");
    expect(human.stderr).not.toContain("--normalize");

    const json = await spawnCli(["tasks", store, "--json"], {
      cwd: store,
      home,
      env: { VIBEFLOW_API_URL: apiUrl },
    });
    expect(json.code).toBe(0);
    const payload = JSON.parse(json.stdout) as {
      ok: boolean;
      tasks: Array<{ id: string }>;
      notices?: Array<{ code: string; message: string }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.tasks.map((t) => t.id).sort()).toEqual([
      "online-one",
      "online-two",
    ]);
    expect(payload.notices ?? []).toEqual([]);
    expect(json.stderr).not.toContain("repaired in memory");
  });

  it("online quarantine still warns with board-specific wording and no local normalize advice", async () => {
    const store = freshDir("repair-notice-online-q-store-");
    const home = freshDir("repair-notice-online-q-home-");
    const apiUrl = await startFakeBoard([
      serverShapedRow("online-good", "Good row"),
      serverShapedRow("online-bad", "Overlong row", {
        description: "x".repeat(20_001),
      }),
    ]);
    setupSaaSMode({ home, store, apiUrl });

    // Human listing is where the CLI renders record warnings (stderr).
    const human = await spawnCli(["tasks", store], {
      cwd: store,
      home,
      env: { VIBEFLOW_API_URL: apiUrl },
    });
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("Good row");
    expect(human.stdout).not.toContain("Overlong row");
    expect(human.stderr).toContain("quarantined on the online board");
    expect(human.stderr).toContain("online-bad");
    expect(human.stderr).not.toContain("repaired in memory");
    expect(human.stderr).not.toContain("disk unchanged");
    expect(human.stderr).not.toContain("Run tasks --normalize");
  });

  it("local drift keeps the notice naming exactly the locally fixable ids; --normalize plans the same set", async () => {
    const store = freshDir("repair-notice-local-store-");
    const home = freshDir("repair-notice-local-home-");
    const dir = join(store, ".vibeflow", "tasks", "2026-01-01");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "clean-local.json"),
      JSON.stringify(localRecord("clean-local", "Clean local")),
      "utf-8",
    );
    writeFileSync(
      join(dir, "repair-local.json"),
      JSON.stringify(localRecord("repair-local", "Repairable local", { links: [] })),
      "utf-8",
    );

    const listing = await spawnCli(["tasks", store, "--json"], {
      cwd: store,
      home,
    });
    expect(listing.code).toBe(0);
    const payload = JSON.parse(listing.stdout) as {
      ok: boolean;
      tasks: Array<{ id: string }>;
      notices?: Array<{ code: string; message: string }>;
    };
    expect(payload.tasks.map((t) => t.id).sort()).toEqual([
      "clean-local",
      "repair-local",
    ]);
    expect(payload.notices).toEqual([
      {
        code: "TASK_RECORD_REPAIRED",
        message:
          "1 task record(s) repaired in memory (disk unchanged): repair-local. Run tasks --normalize for repair details.",
      },
    ]);

    const normalized = await spawnCli(["tasks", store, "--normalize", "--json"], {
      cwd: store,
      home,
    });
    expect(normalized.code).toBe(0);
    const plan = JSON.parse(normalized.stdout) as {
      ok: boolean;
      changes: Array<{ id: string }>;
    };
    expect(plan.changes.map((change) => change.id)).toEqual(["repair-local"]);
  });
});
