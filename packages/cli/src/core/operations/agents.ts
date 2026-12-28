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
 * ONE READ, TWO BACKENDS (ticket emv8rdtmca6crrma8jy6v77z, plan §P2-9): the
 * board that answers is the project's own — a hosted project reads
 * `GET /api/v0/agents` (which already returns the rows, the computed `live` and
 * `frontDoor`), a local project reads `.vibeflow/agents.json`. Both are
 * `agents/roster.ts`, so this tool and `delegate_task`'s validation cannot
 * disagree about who is on the team. An offline agent is LISTED as
 * `live: false`: presence is computed, never stored, and never a filter —
 * dropping it would make delegation refuse a colleague who is merely not
 * running this second.
 */
import { resolveAgentRoster } from "../agents/roster.js";
import { isRemoteReadError } from "../remote-task-store.js";
import type { AgentWithPresence } from "@vibeflow-tools/shared";
import type {
  DelegateTaskInputType,
  OperationContext,
  OperationResult,
  SteerAgentInputType,
} from "../operations.js";
import { planSteer, steerAgentCall, type SteerBoardActs } from "../agents/steer.js";

export interface ListAgentsOperationResult {
  agents: AgentWithPresence[];
  /** Name of the single orchestrator, or null when the board has none. */
  orchestrator: string | null;
  /** Who owns the header chip right now, or null (the header then shows no chip). */
  frontDoor: { id?: string; name: string } | null;
  /**
   * Which board answered — `online` for a hosted board's `/api/v0/agents`,
   * `local` for `.vibeflow/agents.json`. Carried so a caller can tell a board
   * roster apart from a checkout's, which matters when the two disagree.
   */
  source: "local" | "online";
}

export async function listAgentsOp(
  ctx: OperationContext,
  _input: Record<string, never>,
): Promise<OperationResult<ListAgentsOperationResult>> {
  const roster = await resolveAgentRoster({
    projectDir: ctx.projectDir,
    ...(ctx.mode !== undefined ? { mode: ctx.mode } : {}),
    ...(ctx.boardId !== undefined ? { boardId: ctx.boardId } : {}),
  });
  if (!roster.ok) return { ok: false, error: roster.error };
  return {
    ok: true,
    data: {
      agents: roster.roster.agents,
      orchestrator: roster.roster.orchestrator,
      frontDoor: roster.roster.frontDoor,
      source: roster.roster.source,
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
  // VALIDATE AGAINST THE BOARD'S OWN ROSTER FIRST (ticket
  // emv8rdtmca6crrma8jy6v77z). On a project linked to a board, the names that
  // exist are the BOARD's — a name read from a stale local `agents.json` is a
  // guess, and a guess is how a ticket gets assigned to nobody. This is the same
  // `list_agents` lookup the tool answers with; a local project reads the local
  // file through it, so both modes refuse identically, by name, before anything
  // is written.
  const roster = await resolveAgentRoster({
    projectDir: ctx.projectDir,
    ...(ctx.mode !== undefined ? { mode: ctx.mode } : {}),
    ...(ctx.boardId !== undefined ? { boardId: ctx.boardId } : {}),
  });
  if (!roster.ok) {
    // A roster that could not be read is nothing to delegate against: the
    // refusal names the reason instead of falling back to a file that may
    // disagree with the board.
    return { ok: false, error: roster.error };
  }
  const wanted = input.agent.trim().toLowerCase();
  const target = roster.roster.agents.find(
    (agent) => agent.name.trim().toLowerCase() === wanted,
  );
  if (target === undefined) {
    const where =
      roster.roster.source === "online" ? "on this board" : "in this project";
    return {
      ok: false,
      error: {
        code: "AGENT_NOT_FOUND",
        message: `No agent named "${input.agent}" ${where}.`,
        suggestion:
          roster.roster.source === "online"
            ? "Call list_agents to see the board's roster (it lists offline agents too), then delegate to a name that exists — an assignment to nobody is invisible work."
            : "Register the agent first (vibeflow agents add --name <name>), or delegate to an agent that exists — an assignment to nobody is invisible work.",
      },
    };
  }

  // Dynamic import: the assignment module owns the task store, so this module
  // reaches storage through a named adapter rather than importing it (check 5).
  const { delegateTaskToAgent, previewDelegation } = await import("../agents/assignments.js");
  // `target` is the roster's own name, passed as RESOLVED: the roster just
  // answered, and a second lookup in `.vibeflow/agents.json` would be the very
  // guess this validation replaced (a hosted board's agents are not in it).
  const resolved = { name: target.name };
  let assigned: { taskId: string; agent: string; unchanged: boolean; briefWritten: boolean };
  try {
    assigned =
      input.dryRun === true
        ? {
            ...(await previewDelegation(ctx, input.taskId, target.name, resolved)),
            briefWritten: false,
          }
        : await delegateTaskToAgent(
            ctx,
            input.taskId,
            target.name,
            input.brief,
            resolved,
          );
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
    if (isRemoteReadError(err)) {
      return {
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.suggestion ? { suggestion: err.suggestion } : {}),
          ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
        },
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
  /**
   * The board identity the role was resolved from — `$VIBEFLOW_ACTOR`, or this
   * project's LIVE ATTACH when that is unset (one resolver, two sources).
   */
  caller: string | null;
  /**
   * WHICH source named the caller: `env` (the variable) or `attach` (the lock
   * of the attach running in this project). Absent on a dry run with an
   * explicitly supplied caller — where nothing resolved anything.
   */
  identity?: "env" | "attach";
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
        ...(planned.callerSource !== undefined
          ? { identity: planned.callerSource }
          : {}),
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
        ...(outcome.identity !== undefined
          ? { identity: outcome.identity }
          : {}),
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
      ...(outcome.identity !== undefined
        ? { identity: outcome.identity }
        : {}),
      chatId: outcome.chatId,
      seq: outcome.seq,
      turn: outcome.turn,
      ...(outcome.taskId !== undefined ? { taskId: outcome.taskId } : {}),
    },
  };
}
