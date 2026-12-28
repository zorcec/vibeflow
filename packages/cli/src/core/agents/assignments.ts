/**
 * Ticket assignment for agents (ADR-0008 items 7–8; tickets nzs1rblo, bbhdhsx2).
 *
 * The board's durable coordination channel is the TICKET: `delegate_task` sets
 * the ticket's `agent`, and that is the whole handoff — there is no message to
 * deliver, nothing to lose while the worker is offline, and a human reading the
 * board sees who owns the work. Which is exactly why the two operations here
 * must be honest:
 *
 *  - **assign** refuses an agent that does not exist on the board, by name, so a
 *    typo is a refusal instead of a ticket nobody owns;
 *  - **unassign** runs when an agent is removed: every ticket that named it goes
 *    back to the pool in the same act, because a ticket assigned to a row that no
 *    longer exists is invisible work.
 *
 * Deliberately NOT here: leases. A lease is a runtime claim (`claim_next_task`),
 * not an identity — clearing an assignment must not clear the lease of a worker
 * that is still running, and assigning must not grant one.
 */
import { findAgentByName } from "./registry.js";
import { listTasks, updateTask } from "../tasks.js";
import { resolveReadPorts, resolveWritePorts } from "../operation-context.js";
import type { OperationContext } from "../operations.js";
import type { TaskStore } from "../task-store.js";
import type { Task } from "../types.js";

/**
 * The heading a delegation writes into a ticket. ONE spelling, because the
 * reader and the writer below must agree about which section is the brief.
 */
export const BRIEF_HEADING = "## Brief";

interface BriefSectionSpan {
  /** Offset of the heading itself. */
  start: number;
  /** Offset of the first character after the heading (where the body begins). */
  bodyStart: number;
  /** Offset of the next top-level heading, or the end of the text. */
  end: number;
}

/**
 * Locate the `## Brief` section in a description.
 *
 * LINE-ANCHORED, and shared by the writer and the reader: a description that
 * merely mentions `## Brief` mid-sentence is prose about the brief, not a brief
 * — and if the two operations disagreed about that, `delegate_task` would
 * overwrite a paragraph and the session-start injection would read one back.
 *
 * The section runs until the next top-level heading, so later sections a human
 * added (Evidence, Notes) survive instead of being swallowed by a rewrite.
 */
function findBriefSection(text: string): BriefSectionSpan | null {
  const lines = text.split("\n");
  let offset = 0;
  let headingStart = -1;
  let headingEnd = -1;
  for (const line of lines) {
    if (headingStart === -1 && line.trimEnd() === BRIEF_HEADING) {
      headingStart = offset;
      headingEnd = offset + line.length;
    } else if (headingStart !== -1 && /^##\s/.test(line)) {
      // End on the NEWLINE BEFORE the next heading, so the blank line that
      // separated the sections belongs to neither and `withBriefSection` can
      // restore it exactly (a rewrite must not silently reflow the document).
      return { start: headingStart, bodyStart: headingEnd, end: Math.max(0, offset - 1) };
    }
    offset += line.length + 1;
  }
  if (headingStart === -1) return null;
  return { start: headingStart, bodyStart: headingEnd, end: text.length };
}

/** Replace the `## Brief` section in place, or append one. */
export function withBriefSection(description: string | undefined, brief: string): string {
  const body = (description ?? "").trimEnd();
  const section = `${BRIEF_HEADING}\n\n${brief.trim()}`;
  const span = findBriefSection(body);
  if (span === null) return body === "" ? section : `${body}\n\n${section}`;
  const tail = body.slice(span.end);
  const head = body.slice(0, span.start).trimEnd();
  // `tail` still carries its leading newline, so adding one more restores the
  // blank line between the brief and the next section.
  const tailPart = tail === "" ? "" : `\n${tail}`;
  return `${head}${head === "" ? "" : "\n\n"}${section}${tailPart}`;
}

/**
 * Read the `## Brief` section of a ticket back out — the INVERSE of
 * `withBriefSection`, and the reader the session-start injection uses.
 *
 * `null` when the ticket has no brief section or when the section is empty: an
 * absent brief is not instructions, and returning `""` would make a caller print
 * a labelled block about nothing.
 */
export function briefSection(description: string | undefined): string | null {
  const text = description ?? "";
  const span = findBriefSection(text);
  if (span === null) return null;
  const body = text.slice(span.bodyStart, span.end).trim();
  return body === "" ? null : body;
}

/**
 * A name the CALLER already resolved against the project's board roster
 * (`list_agents` — ticket emv8rdtmca6crrma8jy6v77z).
 *
 * Why it exists: on a project linked to a hosted board the agents live in the
 * BOARD's table, not in `.vibeflow/agents.json`. Re-checking the local file
 * after the roster said yes would refuse a colleague who is registered on the
 * board but not in this checkout — and a local file that DOES carry the name
 * would bless one the board does not have. The roster is the authority; this
 * tells the write that its lookup already happened, and with which spelling.
 */
export interface RosterResolvedAgent {
  /** The agent's name exactly as the board's row spells it. */
  name: string;
}

/**
 * Assign AND brief in one act (ticket nzs1rblo).
 *
 * Two writes, one intention: a delegation whose brief failed halfway would leave
 * a ticket assigned to someone with no idea what to do, which is worse than no
 * delegation at all. The caller surfaces `briefWritten` so the human learns
 * whether the scope actually landed.
 */
export async function delegateTaskToAgent(
  ctx: OperationContext,
  taskId: string,
  agentName: string,
  brief?: string,
  /** Set only by a caller that already validated the name against the roster. */
  resolved?: RosterResolvedAgent,
): Promise<{ taskId: string; agent: string; unchanged: boolean; briefWritten: boolean }> {
  const assigned = await assignTaskToAgent(ctx, taskId, agentName, resolved);
  if (brief === undefined || brief.trim() === "") {
    return { ...assigned, briefWritten: false };
  }
  const task = await requireTaskOnStore(
    resolveReadPorts(ctx).store,
    ctx.projectDir,
    assigned.taskId,
  );
  const next = withBriefSection(task.description, brief);
  if (next === (task.description ?? "")) {
    return { ...assigned, briefWritten: false };
  }
  const updated = await resolveWritePorts(ctx).store.updateTask(
    ctx.projectDir,
    task.id,
    { description: next },
  );
  if (!updated) {
    const err = new Error(`Task ${task.id} could not be written.`);
    err.name = "TASK_NOT_FOUND";
    throw err;
  }
  return { ...assigned, briefWritten: true };
}

/**
 * Resolve a task id through the authoritative store (online board or local
 * files) and refuse it by the delegation error name when it is not found.
 *
 * Delegation used to read/write `listTasks`/`updateTask` directly, so a
 * hosted-board task with no local mirror file was refused with
 * `No task <id> on this board.` even though `tasks --get` resolved it online
 * (ticket r8j28p5gn9wm5mio4yvjv1ks).
 */
async function requireTaskOnStore(
  store: TaskStore,
  projectDir: string,
  taskId: string,
): Promise<Task> {
  const outcome = await store.resolveTask(projectDir, taskId);
  if (outcome.status !== "found") {
    const err = new Error(`No task ${taskId} on this board.`);
    err.name = "TASK_NOT_FOUND";
    throw err;
  }
  return outcome.task;
}

export interface AssignResult {
  taskId: string;
  agent: string;
  /** True when the ticket already belonged to that agent (a no-op, not an error). */
  unchanged: boolean;
}

/**
 * Assign a ticket to an agent BY NAME.
 *
 * Refuses an unknown name with `AGENT_NOT_FOUND` so `delegate_task` cannot
 * create an assignment that nothing can claim.
 */
export async function assignTaskToAgent(
  ctx: OperationContext,
  taskId: string,
  agentName: string,
  /** Already resolved against the board's roster — see {@link RosterResolvedAgent}. */
  resolved?: RosterResolvedAgent,
): Promise<AssignResult> {
  const agent = resolved
    ? { name: resolved.name }
    : findAgentByName(ctx.projectDir, agentName);
  if (!agent) {
    const err = new Error(
      `No agent named "${agentName}" on this board. Add it first (vibeflow agents add --name ${agentName}), or delegate to an agent that exists.`,
    );
    err.name = "AGENT_NOT_FOUND";
    throw err;
  }
  const task = await requireTaskOnStore(
    resolveReadPorts(ctx).store,
    ctx.projectDir,
    taskId,
  );
  if (task.agent === agent.name) {
    return { taskId: task.id, agent: agent.name, unchanged: true };
  }
  const updated = await resolveWritePorts(ctx).store.updateTask(
    ctx.projectDir,
    task.id,
    { agent: agent.name },
  );
  if (!updated) {
    const err = new Error(`Task ${task.id} could not be written.`);
    err.name = "TASK_NOT_FOUND";
    throw err;
  }
  // Status is deliberately untouched: delegating work never moves it. A ticket
  // that was `todo` stays `todo` for the assignee to claim.
  return { taskId: updated.id, agent: agent.name, unchanged: false };
}

/**
 * Resolve a delegation WITHOUT writing (the `dryRun` half).
 *
 * Same refusals as the real call — an unknown agent or task must fail here too,
 * or the preview would bless a delegation the write then refuses.
 */
export async function previewDelegation(
  ctx: OperationContext,
  taskId: string,
  agentName: string,
  /** Already resolved against the board's roster — see {@link RosterResolvedAgent}. */
  resolved?: RosterResolvedAgent,
): Promise<{ taskId: string; agent: string; unchanged: boolean }> {
  const agent = resolved
    ? { name: resolved.name }
    : findAgentByName(ctx.projectDir, agentName);
  if (!agent) {
    const err = new Error(`No agent named "${agentName}" on this board.`);
    err.name = "AGENT_NOT_FOUND";
    throw err;
  }
  const task = await requireTaskOnStore(
    resolveReadPorts(ctx).store,
    ctx.projectDir,
    taskId,
  );
  return { taskId: task.id, agent: agent.name, unchanged: task.agent === agent.name };
}

/**
 * Release every ticket that named `agentName` back to the pool.
 *
 * Returns how many were released — the caller reports it, because "removed Ana
 * and released 3 tickets" is a fact a human can check, while "removed Ana" hides
 * the tickets that would otherwise be stranded.
 */
export function unassignAgentTickets(projectDir: string, agentName: string): number {
  const owned = listTasks(projectDir).filter((t) => t.agent === agentName);
  let released = 0;
  for (const task of owned) {
    // `undefined` is how a local record drops a field: the record writer
    // spreads the patch over the stored task and JSON omits undefined keys.
    if (updateTask(projectDir, task.id, { agent: undefined })) released += 1;
  }
  return released;
}
