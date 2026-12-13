/**
 * "Queued N tickets" — the ONE rule behind the chat panel's queue chrome
 * (P2-2, ticket hpgyflru9hi11qvlin9g3nx6).
 *
 * WHAT IT COUNTS: the tickets ASSIGNED to one agent that are still waiting for
 * it — `status === "todo"` on a row whose `agent` is that name. That is the
 * same assignment field `claim_next_task`, `tasks --assignee` and the card's
 * agent badge already read (`agent`, normalised with `agentNameKey` so "Ana",
 * " ana " and "ANA" are one agent per ADR-0008 item 3). No new store, no new
 * endpoint, no invented status.
 *
 * WHY ONLY `todo`:
 *  - `in-progress` is already being worked on — the board says so, and chrome
 *    calling it "queued" would contradict the lane it sits in;
 *  - `review` and `done` are behind the agent, not in front of it;
 *  - `backlog` is parked work that is not the agent's to run yet.
 * Counting any of those is the same mistake as a stored presence field: chrome
 * stating a work state the board does not have.
 *
 * WHY IT IS NOT A FRAME: frames are agent → server only and `STREAM_FRAME_KINDS`
 * is a closed set, so a "queued" line on the wire would be a protocol change —
 * and ADR-0008 forbids the chat narrating work state. A frame carrying the
 * number is a REJECTION, not an optimisation.
 *
 * WHY IT IS COMPUTED BY THE HOST, ONCE PER DATA READ: a panel that derives this
 * while rendering recounts on every unrelated re-render (an incoming WS patch, a
 * streamed token) and would flicker. Hosts memoise on their own task list and
 * hand the panel the number.
 */
import { agentNameKey } from "@vibeflow-tools/shared";
import type { TaskStatus } from "./types";

/** The only slice of a board row this rule reads — nothing else can move it. */
export interface QueueRow {
  status: TaskStatus;
  /** Who the ticket is handed to: a NAME (ADR-0008), not a user id. */
  agent?: string;
}

/** The status that means "waiting for this agent". Deliberately ONE value. */
export const QUEUED_TICKET_STATUS: TaskStatus = "todo";

/**
 * How many tickets are queued for `agentName` — 0 when it has none, when it has
 * no name to match (an empty name is not an agent), or when the board is empty.
 *
 * Note what is NOT here: comments, commit messages, chat frames, timestamps. A
 * ticket that says "3 in progress" in its body is still one queued ticket — the
 * number only ever comes from the board's own status.
 */
export function queuedTicketCount(
  tasks: readonly QueueRow[],
  agentName: string,
): number {
  const who = agentNameKey(agentName);
  if (who === "") return 0;
  let queued = 0;
  for (const task of tasks) {
    if (task.status !== QUEUED_TICKET_STATUS) continue;
    if (agentNameKey(task.agent ?? "") !== who) continue;
    queued += 1;
  }
  return queued;
}

/**
 * The chrome's copy for `count`, or `null` when there is nothing to say.
 *
 * A queue of zero is SILENT, never "Queued 0 tickets": a panel that announces
 * an empty queue turns every quiet agent into a screen full of zeroes, and the
 * absence of the line is the honest state. Singular is spelled out so the line
 * never reads "Queued 1 tickets".
 */
export function queuedTicketsLabel(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const n = Math.floor(count);
  return `Queued ${n} ticket${n === 1 ? "" : "s"}`;
}
