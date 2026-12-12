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
): AssignResult {
  const agent = findAgentByName(projectDir, agentName);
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
