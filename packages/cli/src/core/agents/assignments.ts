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

/** Replace the `## Brief` section in place, or append one. */
export function withBriefSection(description: string | undefined, brief: string): string {
  const heading = "## Brief";
  const body = (description ?? "").trimEnd();
  const section = `${heading}\n\n${brief.trim()}`;
  const start = body.indexOf(heading);
  if (start === -1) return body === "" ? section : `${body}\n\n${section}`;
  // The section runs until the next top-level heading, so later sections a human
  // added (Evidence, Notes) survive instead of being swallowed by a rewrite.
  const rest = body.slice(start + heading.length);
  const next = rest.search(/\n##\s/);
  const tail = next === -1 ? "" : rest.slice(next);
  const head = body.slice(0, start).trimEnd();
  // `tail` still carries its leading newline, so adding one more restores the
  // blank line between the brief and the next section.
  const tailPart = tail === "" ? "" : `\n${tail}`;
  return `${head}${head === "" ? "" : "\n\n"}${section}${tailPart}`;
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
export function delegateTaskToAgent(
  projectDir: string,
  taskId: string,
  agentName: string,
  brief?: string,
  /** Set only by a caller that already validated the name against the roster. */
  resolved?: RosterResolvedAgent,
): { taskId: string; agent: string; unchanged: boolean; briefWritten: boolean } {
  const assigned = assignTaskToAgent(projectDir, taskId, agentName, resolved);
  if (brief === undefined || brief.trim() === "") {
    return { ...assigned, briefWritten: false };
  }
  const task = listTasks(projectDir).find((t) => t.id === assigned.taskId);
  if (!task) {
    const err = new Error(`No task ${assigned.taskId} on this board.`);
    err.name = "TASK_NOT_FOUND";
    throw err;
  }
  const next = withBriefSection(task.description, brief);
  if (next === (task.description ?? "")) {
    return { ...assigned, briefWritten: false };
  }
  updateTask(projectDir, task.id, { description: next });
  return { ...assigned, briefWritten: true };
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
export function assignTaskToAgent(
  projectDir: string,
  taskId: string,
  agentName: string,
  /** Already resolved against the board's roster — see {@link RosterResolvedAgent}. */
  resolved?: RosterResolvedAgent,
): AssignResult {
  const agent = resolved
    ? { name: resolved.name }
    : findAgentByName(projectDir, agentName);
  if (!agent) {
    const err = new Error(
      `No agent named "${agentName}" on this board. Add it first (vibeflow agents add --name ${agentName}), or delegate to an agent that exists.`,
    );
    err.name = "AGENT_NOT_FOUND";
    throw err;
  }
  const tasks = listTasks(projectDir);
  const task = tasks.find((t) => t.id === taskId || t.id.startsWith(taskId));
  if (!task) {
    const err = new Error(`No task ${taskId} on this board.`);
    err.name = "TASK_NOT_FOUND";
    throw err;
  }
  if (task.agent === agent.name) {
    return { taskId: task.id, agent: agent.name, unchanged: true };
  }
  const updated = updateTask(projectDir, task.id, { agent: agent.name });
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
export function previewDelegation(
  projectDir: string,
  taskId: string,
  agentName: string,
  /** Already resolved against the board's roster — see {@link RosterResolvedAgent}. */
  resolved?: RosterResolvedAgent,
): { taskId: string; agent: string; unchanged: boolean } {
  const agent = resolved
    ? { name: resolved.name }
    : findAgentByName(projectDir, agentName);
  if (!agent) {
    const err = new Error(`No agent named "${agentName}" on this board.`);
    err.name = "AGENT_NOT_FOUND";
    throw err;
  }
  const task = listTasks(projectDir).find(
    (t) => t.id === taskId || t.id.startsWith(taskId),
  );
  if (!task) {
    const err = new Error(`No task ${taskId} on this board.`);
    err.name = "TASK_NOT_FOUND";
    throw err;
  }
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
