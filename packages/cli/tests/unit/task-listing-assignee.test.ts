/**
 * Assignee + `mine` listing contract, and the `user` doc drift it fixes
 * (ticket yvoyu610qga983be03cc7uoy).
 *
 * The board has TWO different people-shaped fields and they were documented as
 * one: `author` is who CREATED the ticket (`user` filters it — behaviour
 * unchanged here, deliberately: the worker loop the skills teach depends on it)
 * and `agent` is who the ticket is DELEGATED to (`assignee` filters it, and
 * `mine` is shorthand for `assignee: $VIBEFLOW_ACTOR`).
 *
 * `mine` is the caller's BOARD identity — the same one `claim_next_task` uses —
 * which is NOT the echo identity `pi-<pid>`. With no VIBEFLOW_ACTOR it refuses
 * (MINE_REQUIRES_ACTOR) instead of answering with the whole board, which a
 * caller could not tell apart from "all of this is mine".
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ListTasksInput } from "@vibeflow-tools/api-core";
import { queryTaskList } from "../../src/core/task-listing.js";
import { resolveBoardActor } from "../../src/core/agent-identity.js";
import { resolveAssigneeFilter } from "../../src/core/operations/tasks.js";
import type { Task } from "../../src/core/types.js";

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    title: `task ${overrides.id}`,
    description: "plain description",
    status: "todo",
    type: "Task",
    priority: "Medium",
    selector: "/",
    created: "2026-12-12T10:00:00.000Z",
    updated: "2026-12-12T10:00:00.000Z",
    ...overrides,
  } as Task;
}

const BOARD: Task[] = [
  makeTask({ id: "ana1", agent: "Ana", author: "bo@example.com" }),
  // Same agent, different spelling and padding: ONE agent, because the
  // registry's unique key is `agentNameKey`.
  makeTask({ id: "ana2", agent: "  aNA ", author: "ana@example.com" }),
  makeTask({ id: "bo1", agent: "Bo", author: "ana@example.com" }),
  // Assigned to nobody, authored by Ana.
  makeTask({ id: "pool1", author: "ana@example.com" }),
];

describe("queryTaskList assignee filter", () => {
  it("matches the ticket's `agent` field, not its author", () => {
    const res = queryTaskList(BOARD, { assignee: "Ana" });
    expect(res.tasks.map((t) => t.id).sort()).toEqual(["ana1", "ana2"]);
  });

  it("normalises like the registry key (padding, inner spaces, case)", () => {
    for (const spelling of ["ana", " ANA ", "a  na".replace("  ", ""), "Ana"]) {
      const res = queryTaskList(BOARD, { assignee: spelling });
      expect(res.tasks.map((t) => t.id).sort(), spelling).toEqual([
        "ana1",
        "ana2",
      ]);
    }
    // "  aNA " carries a single space either side — the same ticket set.
    expect(
      queryTaskList(BOARD, { assignee: "  aNA " }).tasks.map((t) => t.id).sort(),
    ).toEqual(["ana1", "ana2"]);
  });

  it("never matches an unassigned ticket", () => {
    const res = queryTaskList(BOARD, { assignee: "nobody" });
    expect(res.tasks).toEqual([]);
    expect(res.totalMatching).toBe(0);
  });

  it("counts as a filtered query, so a matching CHILD is included", () => {
    const board = [
      ...BOARD,
      makeTask({
        id: "child1",
        agent: "Ana",
        links: [{ type: "parent", taskId: "bo1" }],
      }),
    ];
    const res = queryTaskList(board, { assignee: "Ana" });
    expect(res.tasks.map((t) => t.id).sort()).toEqual([
      "ana1",
      "ana2",
      "child1",
    ]);
    // Unfiltered the same board hides the child, which is why the filter has
    // to count: an assignee query must not lose a row.
    const unfiltered = queryTaskList(board, {});
    expect(unfiltered.tasks.map((t) => t.id)).not.toContain("child1");
  });

  it("keeps `user` on the AUTHOR (no silent semantic change)", () => {
    // ana@example.com authored three of the four tickets — including one
    // assigned to Bo and one assigned to nobody.
    const res = queryTaskList(BOARD, { user: "ana@example.com" });
    expect(res.tasks.map((t) => t.id).sort()).toEqual([
      "ana2",
      "bo1",
      "pool1",
    ]);
  });

  it("a blank assignee is no filter (the rule `user` already follows)", () => {
    const res = queryTaskList(BOARD, { assignee: "   " });
    expect(res.totalMatching).toBe(BOARD.length);
  });
});

describe("ListTasksInput.assignee / .mine", () => {
  it("accepts both and keeps them", () => {
    expect(ListTasksInput.parse({ assignee: "Ana" }).assignee).toBe("Ana");
    expect(ListTasksInput.parse({ mine: true }).mine).toBe(true);
    expect(ListTasksInput.parse({}).mine).toBeUndefined();
  });

  it("documents `user` as the AUTHOR, never as an assignee match", () => {
    const userDoc = (ListTasksInput.shape.user.description ?? "").toLowerCase();
    expect(userDoc).toContain("author");
    expect(userDoc).toContain("not the assignee");
    expect(userDoc).not.toMatch(/^assignee match/);
    const assigneeDoc = (
      ListTasksInput.shape.assignee.description ?? ""
    ).toLowerCase();
    expect(assigneeDoc).toContain("assignee");
    expect(assigneeDoc).toContain("registry");
  });
});

describe("resolveAssigneeFilter (mine → board identity)", () => {
  const saved = process.env.VIBEFLOW_ACTOR;
  afterEach(() => {
    if (saved === undefined) delete process.env.VIBEFLOW_ACTOR;
    else process.env.VIBEFLOW_ACTOR = saved;
  });

  // Ticket prrdscuqf4cr1rgwao81lc6b: ONE resolver, TWO sources. The env var is
  // still first; `projectDir` is pinned to a directory with no attach lock so
  // these assertions answer from the variable alone (the attach branch has its
  // own tests in tests/unit/core/agent-identity.test.ts).
  const bareProject = (): string => mkdtempSync(join(tmpdir(), "mine-actor-"));

  it("resolveBoardActor reads VIBEFLOW_ACTOR first", () => {
    const projectDir = bareProject();
    expect(resolveBoardActor({ VIBEFLOW_ACTOR: " Ana " }, { projectDir })).toEqual({
      name: "Ana",
      source: "env",
    });
    expect(
      resolveBoardActor({ VIBEFLOW_ACTOR: "   " }, { projectDir }),
    ).toBeUndefined();
    expect(resolveBoardActor({}, { projectDir })).toBeUndefined();
  });

  it("mine alone resolves to VIBEFLOW_ACTOR", () => {
    process.env.VIBEFLOW_ACTOR = "Ana";
    expect(
      resolveAssigneeFilter({ mine: true }, { projectDir: bareProject() }),
    ).toMatchObject({ ok: true, assignee: "Ana", actor: { source: "env" } });
  });

  it("mine without VIBEFLOW_ACTOR refuses instead of listing the board", () => {
    delete process.env.VIBEFLOW_ACTOR;
    const res = resolveAssigneeFilter({ mine: true }, { projectDir: bareProject() });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("MINE_REQUIRES_ACTOR");
    expect(res.error.message).toContain("VIBEFLOW_ACTOR");
    // The suggestion must tell the caller how to fix it, not just refuse.
    expect(res.error.suggestion).toContain("VIBEFLOW_ACTOR");
  });

  it("mine + the SAME assignee in another spelling agrees", () => {
    process.env.VIBEFLOW_ACTOR = "Ana";
    expect(
      resolveAssigneeFilter(
        { mine: true, assignee: " ana " },
        { projectDir: bareProject() },
      ),
    ).toMatchObject({ ok: true, assignee: "Ana" });
  });

  it("mine + a DIFFERENT assignee is refused, not silently overridden", () => {
    process.env.VIBEFLOW_ACTOR = "Ana";
    const res = resolveAssigneeFilter({ mine: true, assignee: "Bo" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("MINE_ASSIGNEE_CONFLICT");
  });

  it("assignee alone needs no identity; blank is no filter", () => {
    delete process.env.VIBEFLOW_ACTOR;
    expect(resolveAssigneeFilter({ assignee: "Bo" })).toEqual({
      ok: true,
      assignee: "Bo",
    });
    expect(resolveAssigneeFilter({ assignee: "  " })).toEqual({
      ok: true,
      assignee: undefined,
    });
  });
});
