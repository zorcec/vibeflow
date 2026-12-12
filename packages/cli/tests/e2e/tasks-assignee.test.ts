/**
 * CLI + MCP e2e — `tasks --assignee` / `--mine` and the `user` doc fix
 * (ticket yvoyu610qga983be03cc7uoy).
 *
 * The board carries TWO people-shaped fields and this suite pins that they do
 * not get mixed up again:
 * - `author` = who CREATED the ticket → `--user` / `list_tasks {user}`;
 * - `agent`  = who the ticket is DELEGATED to → `--assignee` / `{assignee}`;
 * - `--mine` / `{mine}` is shorthand for assignee = $VIBEFLOW_ACTOR, i.e. the
 *   BOARD identity `claim_next_task` uses — refused (`MINE_REQUIRES_ACTOR`)
 *   when that variable is unset, because a silent fall-through would answer
 *   with the whole board and read as "all of this is mine".
 *
 * Runs against the built CLI on a scratch local board, through both surfaces
 * that share the one operation, so the two cannot drift.
 */
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  spawnCli,
  bootMcpServer,
  newClient,
  initialize,
  callTool,
  assertJsonTextContent,
  seedGitUser,
  type McpTestEnv,
} from "./mcp-helpers.js";

const cleanups: Array<() => void> = [];
let mcpEnvs: McpTestEnv[] = [];
afterEach(async () => {
  for (const env of mcpEnvs) await env.instance.close().catch(() => {});
  mcpEnvs = [];
  while (cleanups.length) cleanups.pop()!();
});

function freshStore(): { store: string; home: string } {
  const store = mkdtempSync(join(tmpdir(), "assignee-e2e-store-"));
  const home = mkdtempSync(join(tmpdir(), "assignee-e2e-home-"));
  cleanups.push(() => {
    rmSync(store, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });
  seedGitUser(store);
  return { store, home };
}

async function addTask(
  store: string,
  home: string,
  title: string,
): Promise<string> {
  const add = await spawnCli(
    ["tasks", store, "--add", "--title", title, "--json"],
    { cwd: store, home },
  );
  expect(add.code).toBe(0);
  return JSON.parse(add.stdout).task.id as string;
}

/**
 * Write the assignee through the CLI's own delegation path (`agents delegate
 * --to`), never by editing the store: the agent name is normalised by that
 * operation, and a hand-written json would test the fixture, not the product.
 */
async function delegate(
  store: string,
  home: string,
  taskId: string,
  agent: string,
): Promise<void> {
  const reg = await spawnCli(["agents", "add", "--name", agent], {
    cwd: store,
    home,
  });
  // Registering twice is fine (already exists) — only a hard failure counts.
  expect(reg.code === 0 || reg.code === 1).toBe(true);
  const res = await spawnCli(
    ["agents", "delegate", taskId, "--to", agent],
    { cwd: store, home },
  );
  expect(res.code, res.stderr).toBe(0);
}

describe("tasks --assignee / --mine (local) + list_tasks parity", () => {
  it("assignee filters the agent field; user keeps filtering the author", async () => {
    const { store, home } = freshStore();
    // Both tickets are authored by the seeded git user ("E2E User").
    const anaOnly = await addTask(store, home, "Held by Ana, authored by E2E");
    const boOnly = await addTask(store, home, "Held by Bo, authored by E2E");
    const nobody = await addTask(store, home, "Held by nobody");

    await delegate(store, home, anaOnly, "Ana");
    await delegate(store, home, boOnly, "Bo");

    const byAssignee = await spawnCli(
      ["tasks", store, "--assignee", "ana", "--json"],
      { cwd: store, home },
    );
    expect(byAssignee.code, byAssignee.stderr).toBe(0);
    const assignedIds = JSON.parse(byAssignee.stdout).tasks.map(
      (t: { id: string }) => t.id,
    );
    // Case-insensitive, and it is NOT the author filter: all three rows share
    // one author, yet only Ana's comes back.
    expect(assignedIds).toEqual([anaOnly]);
    expect(assignedIds).not.toContain(boOnly);
    expect(assignedIds).not.toContain(nobody);
    // The author filter is unchanged: every fixture ticket, assignee or not.
    const byAuthor = await spawnCli(
      ["tasks", store, "--user", "E2E User", "--json"],
      { cwd: store, home },
    );
    expect(byAuthor.code, byAuthor.stderr).toBe(0);
    expect(
      JSON.parse(byAuthor.stdout).tasks.map((t: { id: string }) => t.id).sort(),
    ).toEqual([anaOnly, boOnly, nobody].sort());
  });

  it("mine resolves $VIBEFLOW_ACTOR and matches the assignee answer", async () => {
    const { store, home } = freshStore();
    const anaT = await addTask(store, home, "Ana's ticket");
    const boT = await addTask(store, home, "Bo's ticket");
    await delegate(store, home, anaT, "Ana");
    await delegate(store, home, boT, "Bo");

    const explicit = await spawnCli(
      ["tasks", store, "--assignee", "Ana", "--json"],
      { cwd: store, home },
    );
    // " ANA " on purpose: the board identity is normalised like the registry.
    const mine = await spawnCli(["tasks", store, "--mine", "--json"], {
      cwd: store,
      home,
      env: { VIBEFLOW_ACTOR: " ANA " },
    });
    expect(mine.code, mine.stderr).toBe(0);
    expect(JSON.parse(mine.stdout).tasks.map((t: { id: string }) => t.id)).toEqual(
      JSON.parse(explicit.stdout).tasks.map((t: { id: string }) => t.id),
    );
    expect(JSON.parse(mine.stdout).tasks.map((t: { id: string }) => t.id)).toEqual([
      anaT,
    ]);

    // Parity with the MCP surface (same operation, same answer). The MCP
    // server inherits VIBEFLOW_ACTOR from this process.
    const saved = process.env.VIBEFLOW_ACTOR;
    process.env.VIBEFLOW_ACTOR = "ana";
    try {
      const env = await bootMcpServer(store);
      mcpEnvs.push(env);
      const client = newClient(env.mcpUrl);
      await initialize(client);
      const res = await callTool(client, "list_tasks", { mine: true });
      const body = await assertJsonTextContent(res);
      expect(body.tasks.map((t: { id: string }) => t.id)).toEqual([anaT]);
    } finally {
      if (saved === undefined) delete process.env.VIBEFLOW_ACTOR;
      else process.env.VIBEFLOW_ACTOR = saved;
    }
  });

  it("mine without VIBEFLOW_ACTOR REFUSES — it never answers with the board", async () => {
    const { store, home } = freshStore();
    await addTask(store, home, "Somebody's ticket");
    const res = await spawnCli(["tasks", store, "--mine", "--json"], {
      cwd: store,
      home,
      env: { VIBEFLOW_ACTOR: "" },
    });
    // A refusal is a non-zero exit with the code in the envelope — NOT an
    // empty listing and NOT the whole board.
    expect(res.code).not.toBe(0);
    // A `--json` refusal writes its envelope to STDERR (stdout stays empty —
    // the same contract every other refusal in this suite follows).
    expect(res.stdout).toBe("");
    const body = JSON.parse(res.stderr);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("MINE_REQUIRES_ACTOR");
    expect(body.error.suggestion).toContain("VIBEFLOW_ACTOR");
    expect(body.tasks).toBeUndefined();
  });
});
