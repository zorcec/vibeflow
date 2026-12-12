/**
 * `list_agents` — who is on this board, and which of them is the front door.
 *
 * The fourth (and read-only) verb of the agent protocol (ADR-0008 item 7). It
 * exists so a client can VALIDATE a delegate target instead of guessing one:
 * `delegate_task(agent)` resolves a NAME, and a name that was invented is a
 * ticket assigned to nobody.
 *
 * WHAT IT MUST NOT ANSWER: "what is each agent doing". There is no stored
 * status and no last-seen — an agent's work is its tickets and leases, read with
 * `list_tasks(assignee)`. `live` here is socket-backed liveness at read time.
 *
 * LOCAL ONLY for now, and it says so rather than pretending: the local board's
 * registry is `.vibeflow/agents.json`; a hosted board's registry is served by
 * `/api/v0/agents` and needs the online client, which is its own ticket (P2-9's
 * hosted half). An honest refusal beats an empty list that reads as "no agents".
 */
import { readConfig } from "../config.js";
import { getOrchestrator, listAgents } from "../agents/registry.js";
import { resolveFrontDoor, type AgentWithPresence } from "@vibeflow-tools/shared";
import type {
  DelegateTaskInputType,
  OperationContext,
  OperationResult,
  SteerAgentInputType,
} from "../operations.js";
import { getStreamStore, isAgentSocketLive } from "../../server/stream-socket.js";
import { planSteer, steerAgentCall, type SteerBoardActs } from "../agents/steer.js";

export interface ListAgentsOperationResult {
  agents: AgentWithPresence[];
  /** Name of the single orchestrator, or null when the board has none. */
  orchestrator: string | null;
  /** Who owns the header chip right now, or null (falls back to Watching). */
  frontDoor: { id?: string; name: string } | null;
}

/** Liveness at read time: a registration is not a socket (see stream-roster). */
function liveAgentNames(): Set<string> {
  const store = getStreamStore();
  if (!store) return new Set();
  return new Set(
    store
      .listAgents()
      .filter((agent) => isAgentSocketLive(agent.agentId))
      .map((agent) => agent.agent),
  );
}

export async function listAgentsOp(
  ctx: OperationContext,
  _input: Record<string, never>,
): Promise<OperationResult<ListAgentsOperationResult>> {
  const rows = listAgents(ctx.projectDir);
  const live = liveAgentNames();
  const orchestrator = getOrchestrator(ctx.projectDir);
  const frontDoor = resolveFrontDoor({
    orchestrator: orchestrator ? { id: orchestrator.id, name: orchestrator.name } : null,
    frontAgent: readConfig(ctx.projectDir).frontAgent ?? null,
    live,
  });
  return {
    ok: true,
    data: {
      agents: rows.map((row) => ({ ...row, live: live.has(row.name) })),
      orchestrator: orchestrator?.name ?? null,
      frontDoor,
    },
  };
}

/**
 * `delegate_task` — hand work to a named agent (ADR-0008 item 7; ticket nzs1rblo).
 *
 * The handoff is a TICKET WRITE, and that is the whole point: an assignment the
 * board shows is durable, claimable and visible to a human days later, while a
 * message that nobody is running to read is neither. So this operation does two
 * things and neither of them is "send":
 *
 *  1. sets the ticket's `agent` (refusing a name the board does not have), and
 *  2. when a brief is given, writes it into the ticket's `## Brief` section —
 *     replaced in place, so re-delegating the same ticket updates the scope
 *     instead of stacking three contradicting paragraphs.
 *
 * It deliberately does NOT move the ticket's status. Claiming is the assignee's
 * act (and `claim_next_task` honours the assignment), so a delegation cannot make
 * work look started that nobody has started.
 */
export interface DelegateTaskOperationResult {
  taskId: string;
  agent: string;
  /** True when the ticket already belonged to that agent. */
  unchanged: boolean;
  /** True when the brief was written (false when none was given). */
  briefWritten: boolean;
}

export async function delegateTask(
  ctx: OperationContext,
  input: DelegateTaskInputType,
): Promise<OperationResult<DelegateTaskOperationResult>> {
  // Dynamic import: the assignment module owns the task store, so this module
  // reaches storage through a named adapter rather than importing it (check 5).
  const { delegateTaskToAgent, previewDelegation } = await import("../agents/assignments.js");
  let assigned: { taskId: string; agent: string; unchanged: boolean; briefWritten: boolean };
  try {
    assigned =
      input.dryRun === true
        ? { ...previewDelegation(ctx.projectDir, input.taskId, input.agent), briefWritten: false }
        : delegateTaskToAgent(ctx.projectDir, input.taskId, input.agent, input.brief);
  } catch (err) {
    const name = (err as Error).name;
    if (name === "AGENT_NOT_FOUND") {
      return {
        ok: false,
        error: {
          code: "AGENT_NOT_FOUND",
          message: (err as Error).message,
          suggestion:
            "Register the agent first (vibeflow agents add --name <name>), or delegate to an agent that exists — an assignment to nobody is invisible work.",
        },
      };
    }
    if (name === "TASK_NOT_FOUND") {
      return {
        ok: false,
        error: { code: "TASK_NOT_FOUND", message: (err as Error).message },
      };
    }
    throw err;
  }

  return { ok: true, data: assigned };
}

/**
 * `steer_agent` — a correction into a live worker's running turn (ADR-0008
 * item 7; ticket kr4dkgqumwwfegvmacq2w7tx).
 *
 * A THIN ADAPTER, on purpose: every refusal lives in `agents/steer.ts` where it
 * is a unit test over a registry, and the only thing this function adds is the
 * dry-run path and the operation envelope.
 */
export interface SteerAgentOperationResult {
  /** True when the line reached a running turn. False is a legitimate ANSWER, not an error. */
  delivered: boolean;
  /** The board identity the role was resolved from (`$VIBEFLOW_ACTOR`). */
  caller: string | null;
  agent: string;
  chatId?: string;
  seq?: number;
  turn?: number;
  /** Echoed when the caller declared the steer is about a ticket. */
  taskId?: string;
  /** Present when `delivered` is false: why, and the board acts that replace a message. */
  boardActs?: SteerBoardActs;
  /** Present on a dry run: nothing was delivered and nothing was written. */
  dryRun?: true;
}

export async function steerAgent(
  ctx: OperationContext,
  input: SteerAgentInputType,
): Promise<OperationResult<SteerAgentOperationResult>> {
  // A DRY RUN runs the same refusals and stops before the relay — that is the
  // whole value of it here: the caller learns `STEER_NOT_DOWNWARD` /
  // `STEER_INPUT_DISABLED` without a live socket to test against.
  if (ctx.dryRun === true || input.dryRun === true) {
    const planned = planSteer({
      projectDir: ctx.projectDir,
      caller: undefined,
      agent: input.agent,
      text: input.text,
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
    });
    if (!planned.ok) return { ok: false, error: planned.error };
    return {
      ok: true,
      data: {
        delivered: false,
        dryRun: true,
        caller: planned.caller,
        agent: planned.agent,
        ...(planned.taskId !== undefined ? { taskId: planned.taskId } : {}),
      },
    };
  }

  const outcome = await steerAgentCall({
    projectDir: ctx.projectDir,
    agent: input.agent,
    text: input.text,
    ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
  });
  if (!outcome.ok) return { ok: false, error: outcome.error };

  if (!outcome.delivered) {
    return {
      ok: true,
      data: {
        delivered: false,
        caller: outcome.caller,
        agent: outcome.agent,
        boardActs: outcome.boardActs,
        ...(outcome.taskId !== undefined ? { taskId: outcome.taskId } : {}),
      },
    };
  }

  return {
    ok: true,
    data: {
      delivered: true,
      caller: outcome.caller,
      agent: outcome.agent,
      chatId: outcome.chatId,
      seq: outcome.seq,
      turn: outcome.turn,
      ...(outcome.taskId !== undefined ? { taskId: outcome.taskId } : {}),
    },
  };
}
