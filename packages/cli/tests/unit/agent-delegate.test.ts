/**
 * `delegate_task` — the handoff IS the ticket write (ADR-0008 item 7; P2-4).
 *
 * Pinned here: the brief lands in ONE section that is replaced rather than
 * stacked, a delegation never moves status, and an unregistered name is refused
 * instead of creating an owner nobody can claim.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addAgent } from "../../src/core/agents/registry";
import {
  delegateTaskToAgent,
  withBriefSection,
} from "../../src/core/agents/assignments";
import { createTask, listTasks, updateTask } from "../../src/core/tasks";

const project = (): string => mkdtempSync(join(tmpdir(), "vf-delegate-"));
const read = (dir: string, id: string) => listTasks(dir).find((t) => t.id === id) ?? null;
/** Operation context for a local project (the authoritative local store). */
const ctx = (dir: string) => ({ projectDir: dir, mode: "local" as const });

describe("withBriefSection", () => {
  it("appends a section to an empty description", () => {
    expect(withBriefSection(undefined, "do it")).toBe("## Brief\n\ndo it");
  });

  it("replaces an existing brief instead of stacking a second one", () => {
    const once = withBriefSection("Intro paragraph.\n\n## Brief\n\nold scope", "new scope");
    expect(once).toBe("Intro paragraph.\n\n## Brief\n\nnew scope");
    expect(once.match(/## Brief/g)).toHaveLength(1);
  });

  it("keeps the sections a human added after the brief", () => {
    const withEvidence = "## Brief\n\nold\n\n## Evidence\n\nproof";
    expect(withBriefSection(withEvidence, "new")).toBe(
      "## Brief\n\nnew\n\n## Evidence\n\nproof",
    );
  });
});

describe("delegateTaskToAgent", () => {
  it("assigns without touching status — claiming stays the assignee's act", async () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "Fix the resolver" });
    const before = read(dir, task.id)?.status;
    const result = await delegateTaskToAgent(ctx(dir), task.id, "Ana");
    expect(result).toMatchObject({ agent: "Ana", unchanged: false, briefWritten: false });
    expect(read(dir, task.id)?.agent).toBe("Ana");
    expect(read(dir, task.id)?.status).toBe(before);
  });

  it("writes the brief into the ticket, where the human will read it later", async () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "Fix the resolver" });
    const result = await delegateTaskToAgent(ctx(dir), task.id, "Ana", "Only the v0 route.");
    expect(result.briefWritten).toBe(true);
    expect(read(dir, task.id)?.description).toContain("Only the v0 route.");
  });

  it("re-delegating updates the scope rather than appending a second brief", async () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "Fix the resolver" });
    await delegateTaskToAgent(ctx(dir), task.id, "Ana", "first scope");
    await delegateTaskToAgent(ctx(dir), task.id, "Ana", "second scope");
    const description = read(dir, task.id)?.description ?? "";
    expect(description.match(/## Brief/g)).toHaveLength(1);
    expect(description).toContain("second scope");
    expect(description).not.toContain("first scope");
  });

  it("refuses an agent the board does not have", async () => {
    const dir = project();
    const task = createTask(dir, { title: "orphan" });
    await expect(delegateTaskToAgent(ctx(dir), task.id, "Ghost")).rejects.toThrow(
      /No agent named "Ghost"/,
    );
    expect(read(dir, task.id)?.agent).toBeUndefined();
  });

  it("is idempotent for the same agent and brief", async () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "same" });
    await delegateTaskToAgent(ctx(dir), task.id, "Ana", "scope");
    expect(await delegateTaskToAgent(ctx(dir), task.id, "Ana", "scope")).toMatchObject({
      unchanged: true,
      briefWritten: false,
    });
  });

  it("leaves a ticket's lease and status alone while writing the brief", async () => {
    const dir = project();
    addAgent(dir, { name: "Ana" });
    const task = createTask(dir, { title: "in flight" });
    updateTask(dir, task.id, { status: "in-progress" });
    await delegateTaskToAgent(ctx(dir), task.id, "Ana", "scope");
    expect(read(dir, task.id)?.status).toBe("in-progress");
  });
});
