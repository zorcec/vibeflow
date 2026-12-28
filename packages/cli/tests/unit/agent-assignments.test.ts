/**
 * Delegation is a TICKET WRITE (ADR-0008 item 7; ticket nzs1rblo).
 *
 * These tests use the real task store, because the claim being pinned is not
 * "the function returns a value" — it is that a human reading the board sees who
 * owns the work, that delegating never moves a ticket's status, and that
 * removing an agent does not strand tickets on a row that no longer exists.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { addAgent } from "../../src/core/agents/registry";
import { assignTaskToAgent, unassignAgentTickets } from "../../src/core/agents/assignments";
import { createTask, listTasks, updateTask } from "../../src/core/tasks";

/** Read one task from the store the same way a command does. */
function getTask(dir: string, id: string) {
  return listTasks(dir).find((t) => t.id === id) ?? null;
}

function project(): string {
  return mkdtempSync(join(tmpdir(), "vf-assign-"));
}

/** Operation context for a local project (the authoritative local store). */
function ctx(dir: string) {
  return { projectDir: dir, mode: "local" as const };
}

describe("delegate_task is a ticket write, not a message", () => {
  let dir: string;
  let taskId: string;

  beforeEach(() => {
    dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "Fix the port resolver" });
    taskId = task.id;
  });

  it("records the assignee on the ticket, which is what a human reads", async () => {
    const result = await assignTaskToAgent(ctx(dir), taskId, "Ana");
    expect(result).toEqual({ taskId, agent: "Ana", unchanged: false });
    expect(getTask(dir, taskId)?.agent).toBe("Ana");
  });

  it("never moves the ticket's status — claiming is the assignee's act", async () => {
    const before = getTask(dir, taskId)?.status;
    await assignTaskToAgent(ctx(dir), taskId, "Ana");
    expect(getTask(dir, taskId)?.status).toBe(before);
  });

  it("resolves the agent case-insensitively, so a mention and the row agree", async () => {
    expect((await assignTaskToAgent(ctx(dir), taskId, " ana ")).agent).toBe("Ana");
  });

  it("re-asserting the same assignment is a no-op, not an error", async () => {
    await assignTaskToAgent(ctx(dir), taskId, "Ana");
    expect((await assignTaskToAgent(ctx(dir), taskId, "Ana")).unchanged).toBe(true);
  });

  it("refuses an agent that does not exist, instead of creating invisible work", async () => {
    await expect(assignTaskToAgent(ctx(dir), taskId, "Ghost")).rejects.toThrow(
      /No agent named "Ghost"/,
    );
    expect(getTask(dir, taskId)?.agent).toBeUndefined();
  });

  it("refuses a task that does not exist", async () => {
    await expect(assignTaskToAgent(ctx(dir), "nope", "Ana")).rejects.toThrow(
      /No task nope/,
    );
  });

  it("resolves a short id prefix the way every other task command does", async () => {
    expect((await assignTaskToAgent(ctx(dir), taskId.slice(0, 8), "Ana")).taskId).toBe(taskId);
  });
});

describe("removing an agent releases its tickets", () => {
  it("clears the assignment on every ticket it held, and only those", async () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    addAgent(dir, { name: "Bo" });
    const a = createTask(dir, { title: "A" });
    const b = createTask(dir, { title: "B" });
    const c = createTask(dir, { title: "C" });
    await assignTaskToAgent(ctx(dir), a.id, "Ana");
    await assignTaskToAgent(ctx(dir), b.id, "Ana");
    await assignTaskToAgent(ctx(dir), c.id, "Bo");

    expect(unassignAgentTickets(dir, "Ana")).toBe(2);

    const byId = Object.fromEntries(listTasks(dir).map((t) => [t.id, t.agent]));
    expect(byId[a.id]).toBeUndefined();
    expect(byId[b.id]).toBeUndefined();
    expect(byId[c.id]).toBe("Bo");
  });

  it("releases nothing when the agent held nothing", () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    createTask(dir, { title: "unassigned" });
    expect(unassignAgentTickets(dir, "Ana")).toBe(0);
  });

  it("does not disturb a lease or a status while releasing", () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "in flight" });
    updateTask(dir, task.id, { status: "in-progress", agent: "Ana" });
    unassignAgentTickets(dir, "Ana");
    const after = getTask(dir, task.id);
    expect(after?.agent).toBeUndefined();
    expect(after?.status).toBe("in-progress");
  });
});
