/**
 * `steer_agent` — a correction injected into a worker's RUNNING turn
 * (ADR-0008 item 7, `docs/design/agents-team/decision-tools.md`; ticket
 * kr4dkgqumwwfegvmacq2w7tx).
 *
 * THE DECIDED MODEL, in one paragraph: a steer reaches a turn that is happening
 * NOW and nothing else. There is no message store and no queue (P2-6 was
 * rejected), so a target that is not live is answered with the two BOARD ACTS
 * that replace a message — `delegate_task` to assign a ticket, or an edit of the
 * ticket/brief that already states the work. If a correction is not worth a
 * ticket edit it is not worth being remembered.
 *
 * WHAT THIS MODULE IS RESPONSIBLE FOR (all of it policy, none of it transport):
 *  1. **Identity is the CALLER'S OWN ROW.** The caller is `$VIBEFLOW_ACTOR` — the
 *     board-facing name the claim uses, never the echo identity `pi-<pid>`. Its
 *     role is read from the registry, not from a parameter: a caller that passed
 *     `role: "orchestrator"` in a payload would be able to vote itself a
 *     promotion.
 *  2. **Downward only, refused BY NAME** (`STEER_NOT_DOWNWARD`): worker →
 *     orchestrator and worker → peer are both refusals, never a silent drop. A
 *     caller that is not a registered agent is not above anybody.
 *  3. **Gated by the input permission the human path needs** (`stream.input`,
 *     OFF by default): a steer must not be the hole that bypasses it.
 *  4. **One steer per turn**, enforced where the turn boundary is visible — in
 *     the stream store, not here.
 *  5. **The scope rule is the caller's**: a steer that CHANGES THE WORK brings
 *     the ticket edit with it. This module never edit files: the `taskId` field
 *     is checked, not written, so a steer that names a ticket the target does not
 *     own is refused (`STEER_TASK_NOT_STATED`) instead of being delivered as
 *     scope the worker can only learn from a chat line.
 *
 * The one thing that needs a live socket (relaying the line) is an HTTP call to
 * the project's own board (`POST /api/stream/agents/:agent/steer`), because the
 * MCP server and the board are different processes. `fetchImpl` is the seam the
 * tests use; production passes nothing and gets `fetch` with a hard deadline.
 */
import { agentNameKey } from "@vibeflow-tools/shared";
import {
  resolveBoardActor,
  type BoardActorSource,
} from "../agent-identity.js";
import { readConfig } from "../config.js";
import { listTasks } from "../tasks.js";
import { readStreamConfig } from "../../pi-extension/target.js";
import { findAgentByName } from "./registry.js";

/** How long a steer may take before it is reported as "no board answered". */
export const STEER_TIMEOUT_MS = 2500;

/** The board route that relays a steer into a live chat (local spelling). */
export const STEER_LOCAL_PATH = "/api/stream/agents";

export interface SteerRefusal {
  code: string;
  message: string;
  suggestion?: string;
}

/** What replaces a steer on a target that is not live. Never a queued message. */
export interface SteerBoardActs {
  reason: "no-live-socket" | "no-live-turn" | "board-not-running" | "view-only";
  /** The two acts that replace it, spelled as the tool names a client calls. */
  acts: string[];
  detail: string;
}

export type SteerOutcome =
  | {
      ok: true;
      delivered: true;
      caller: string;
      agent: string;
      chatId: string;
      seq: number;
      turn: number;
      /** `env` / `attach` — which source named the caller (ticket prrdscuqf4cr1rgwao81lc6b). */
      identity?: BoardActorSource;
      /** Echoed so the caller can name the ticket it edited in the same act. */
      taskId?: string;
    }
  | {
      ok: true;
      delivered: false;
      caller: string | null;
      agent: string;
      boardActs: SteerBoardActs;
      /** `env` / `attach` — which source named the caller. */
      identity?: BoardActorSource;
      taskId?: string;
    }
  | { ok: false; error: SteerRefusal };

export interface SteerPorts {
  /** Test seam. Production omits it. */
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}

/** The board acts, in the order the decision record names them. */
const BOARD_ACTS = [
  "delegate_task — assign the work to the agent (the ticket is the durable handoff)",
  "update_task / `vibeflow tasks --edit <id>` — edit the ticket or its `## Brief` when the work itself changed",
];

function boardActs(reason: SteerBoardActs["reason"], detail: string): SteerBoardActs {
  return { reason, acts: [...BOARD_ACTS], detail };
}

/**
 * Resolve the caller and the target as ROLES on this board, then decide.
 *
 * Exported separately from the delivery so every refusal is a unit test over a
 * registry, not a websocket.
 */
export function planSteer(args: {
  projectDir: string;
  caller: string | undefined;
  agent: string;
  text: string;
  taskId?: string;
  env?: NodeJS.ProcessEnv;
}):
  | {
      ok: true;
      caller: string;
      agent: string;
      text: string;
      taskId?: string;
      /** Where the caller's NAME came from, so the confirmation can say it. */
      callerSource?: BoardActorSource;
    }
  | { ok: false; error: SteerRefusal } {
  const { projectDir, agent, text } = args;

  // 1. WHO IS ASKING. The board-facing name, exactly like the claim: without it
  // there is no row to read a role from, and a role guessed from a parameter is
  // not a rule. ONE resolver, two sources (ticket prrdscuqf4cr1rgwao81lc6b):
  // `$VIBEFLOW_ACTOR`, else this project's LIVE ATTACH — the same rule the claim
  // and `tasks --mine` follow, resolved in the same place.
  const actor =
    args.caller !== undefined
      ? undefined
      : resolveBoardActor(args.env ?? process.env, { projectDir });
  const rawCaller = args.caller !== undefined ? args.caller : actor?.name;
  const caller = rawCaller !== undefined && rawCaller.trim() !== "" ? rawCaller.trim() : undefined;
  if (caller === undefined) {
    return {
      ok: false,
      error: {
        code: "STEER_REQUIRES_ACTOR",
        message:
          "Cannot steer: VIBEFLOW_ACTOR is not set, so this process has no board identity and no role to resolve.",
        suggestion:
          "Export VIBEFLOW_ACTOR=<your agent name> — the same board-facing name claim_next_task uses (never the echo identity `pi-<pid>`).",
      },
    };
  }

  const callerRow = findAgentByName(projectDir, caller);
  const targetRow = findAgentByName(projectDir, agent);
  if (!targetRow) {
    return {
      ok: false,
      error: {
        code: "AGENT_NOT_FOUND",
        message: `No agent named "${agent}" on this board.`,
        suggestion:
          "Register the agent first (vibeflow agents add --name <name>), or steer an agent that exists — a steer to nobody is a correction nobody reads.",
      },
    };
  }

  // 2. DOWNWARD ONLY, from the CALLER'S ROW. Self, peer and upward are one
  // rule, spelled out per case so the refusal explains itself instead of
  // making the caller guess.
  const sameAgent = agentNameKey(targetRow.name) === agentNameKey(caller);
  const callerIsOrchestrator = callerRow?.role === "orchestrator";
  const targetIsOrchestrator = targetRow.role === "orchestrator";
  if (sameAgent || !callerIsOrchestrator || targetIsOrchestrator) {
    const why = sameAgent
      ? `"${targetRow.name}" is you — an agent cannot steer itself.`
      : callerRow === null
        ? `"${caller}" is not a registered agent on this board, so it is not above "${targetRow.name}".`
        : targetIsOrchestrator
          ? `"${targetRow.name}" is the orchestrator — a steer never goes up.`
          : `"${caller}" is a ${callerRow.role} — a steer goes DOWN from the orchestrator only (worker → orchestrator and worker → peer are both refused).`;
    return {
      ok: false,
      error: {
        code: "STEER_NOT_DOWNWARD",
        message: `Refused STEER_NOT_DOWNWARD: ${why}`,
        suggestion:
          "The orchestrator steers workers; a worker redirects itself by writing the ticket. Use delegate_task to move the work, or update the ticket/brief instead of steering.",
      },
    };
  }

  // 3. THE INPUT PERMISSION, the same one the human path needs. Off by default
  // (`stream.input` absent = "off"): a steer must not be the hole that bypasses
  // it, so a project that cannot be typed into cannot be steered into.
  const inputMode = readStreamConfig(readConfig(projectDir).stream).input;
  if (inputMode !== "on") {
    return {
      ok: false,
      error: {
        code: "STEER_INPUT_DISABLED",
        message:
          'Refused STEER_INPUT_DISABLED: this project has board input off (`.vibeflow/config.json` → `stream.input` is not "on", and OFF is the default).',
        suggestion:
          'Set "stream": { "input": "on" } in .vibeflow/config.json (it is the same permission that lets a human type into a running session) and reconnect the agent, or reach the worker with delegate_task / a ticket edit instead.',
      },
    };
  }

  if (text.trim() === "") {
    return {
      ok: false,
      error: {
        code: "STEER_EMPTY_TEXT",
        message: "Refused STEER_EMPTY_TEXT: a steer needs text.",
        suggestion: "Say the correction in one line — or edit the ticket if it is scope, not chatter.",
      },
    };
  }

  // 4. THE SCOPE RULE, mechanically: a steer that names a ticket is claiming the
  // work is that ticket's. It must already be the TARGET's ticket, because the
  // ticket is the artifact and a chat line is not.
  const taskId = args.taskId?.trim() === "" ? undefined : args.taskId;
  if (taskId !== undefined) {
    const task = listTasks(projectDir).find((t) => t.id === taskId || t.id.startsWith(taskId));
    if (!task) {
      return {
        ok: false,
        error: {
          code: "TASK_NOT_FOUND",
          message: `No task ${taskId} on this board.`,
          suggestion:
            "A steer about work that has no ticket is a correction nobody can re-read: create the ticket (or drop taskId if this is pure correction).",
        },
      };
    }
    if (task.agent === undefined || agentNameKey(task.agent) !== agentNameKey(targetRow.name)) {
      return {
        ok: false,
        error: {
          code: "STEER_TASK_NOT_STATED",
          message: `Refused STEER_TASK_NOT_STATED: task ${task.id} is ${
            task.agent === undefined ? "unassigned" : `assigned to "${task.agent}"`
          }, not to "${targetRow.name}" — so the ticket does not state this work for the worker being steered.`,
          suggestion:
            "Write the scope FIRST (delegate_task with a brief, or update_task on the ticket) and steer after it — an agent discovering its scope in a chat line is the conversation this design replaced.",
        },
      };
    }
    return {
      ok: true,
      caller,
      agent: targetRow.name,
      text,
      taskId: task.id,
      ...(actor !== undefined ? { callerSource: actor.source } : {}),
    };
  }

  return {
    ok: true,
    caller,
    agent: targetRow.name,
    text,
    ...(actor !== undefined ? { callerSource: actor.source } : {}),
  };
}

/** One refusal sentence for a non-2xx board answer, or `null` when it is one we know. */
function knownRefusal(status: number, body: unknown): SteerRefusal | null {
  const record = (body ?? {}) as Record<string, unknown>;
  const code = typeof record.code === "string" ? record.code : undefined;
  const message = typeof record.error === "string" ? record.error : undefined;
  if (code === undefined) return null;
  if (code === "STREAM_INPUT_NOT_ALLOWED") {
    return {
      code: "STEER_TARGET_VIEW_ONLY",
      message:
        "Refused STEER_TARGET_VIEW_ONLY: that agent did not declare the `input` capability, so nothing may be typed into its session — a steer included.",
      suggestion:
        "The agent opts in on its own machine; until it does, use delegate_task or a ticket edit.",
    };
  }
  if (code === "STEER_ALREADY_THIS_TURN") {
    return {
      code: "STEER_ALREADY_THIS_TURN",
      message:
        "Refused STEER_ALREADY_THIS_TURN: this turn already carries a steer, and it is not queued — a second correction in the same turn waits for the worker to settle.",
      suggestion:
        "Wait for the turn to end (one steer per turn), or edit the ticket if the correction is scope rather than chatter.",
    };
  }
  if (status >= 500) return null;
  return { code, message: message ?? `the board refused the steer with ${code}` };
}

/**
 * Deliver the steer. Called only after {@link planSteer} said yes, so every
 * branch here is about the live session, never about policy.
 */
export async function deliverSteer(
  args: {
    projectDir: string;
    agent: string;
    text: string;
    actor: string;
    taskId?: string;
  },
  ports: SteerPorts = {},
): Promise<
  | { ok: true; delivered: true; chatId: string; seq: number; turn: number }
  | { ok: true; delivered: false; boardActs: SteerBoardActs }
  | { ok: false; error: SteerRefusal }
> {
  const origin = `http://localhost:${readConfig(args.projectDir).port}`;
  const url = `${origin}${STEER_LOCAL_PATH}/${encodeURIComponent(args.agent)}/steer`;
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: args.text, actor: args.actor }),
    signal: AbortSignal.timeout(STEER_TIMEOUT_MS),
  };

  let res: Response;
  try {
    res =
      ports.fetchImpl !== undefined
        ? await ports.fetchImpl(url, init)
        : // pi-lens-ignore: ts-ssrf — loopback origin from the project's own config
          await fetch(url, init);
  } catch (err) {
    // A board that is not running is not an error the caller can fix by
    // retrying: nothing is streaming, so the answer is the board acts.
    return {
      ok: true,
      delivered: false,
      boardActs: boardActs(
        "board-not-running",
        `No board answered at ${origin} (${err instanceof Error ? err.message : String(err)}), so no session is streaming.`,
      ),
    };
  }

  const body: unknown = await res.json().catch(() => null);
  if (res.ok) {
    const record = (body ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      delivered: true,
      chatId: String(record.chatId ?? ""),
      seq: Number(record.seq ?? 0),
      turn: Number(record.turn ?? 0),
    };
  }

  const code = ((body ?? {}) as Record<string, unknown>).code;
  // `STREAM_AGENT_OFFLINE` = registered with the board but no socket now;
  // `STREAM_AGENT_UNKNOWN` = the socket store has never heard of it (it is a
  // REGISTRY row, so the target exists — nothing of it is streaming). Both are
  // the same fact for a caller: there is no running turn. Measured by hand
  // against a real board: steering a worker that never attached answered 404
  // STREAM_AGENT_UNKNOWN, which an earlier mapping returned as a bare error.
  if (code === "STREAM_AGENT_OFFLINE" || code === "STREAM_AGENT_UNKNOWN") {
    return {
      ok: true,
      delivered: false,
      boardActs: boardActs(
        "no-live-socket",
        `"${args.agent}" has no socket on the board right now, so there is no running turn to steer.`,
      ),
    };
  }
  if (code === "STREAM_NO_LIVE_TURN" || code === "STREAM_CHAT_CLOSED") {
    return {
      ok: true,
      delivered: false,
      boardActs: boardActs(
        "no-live-turn",
        `"${args.agent}" is connected but has no running session, so there is nothing to correct.`,
      ),
    };
  }

  const refusal = knownRefusal(res.status, body);
  if (refusal) return { ok: false, error: refusal };
  return {
    ok: false,
    error: {
      code: typeof code === "string" ? code : "STEER_FAILED",
      message: `The board refused the steer (HTTP ${res.status}).`,
    },
  };
}

/**
 * The whole call: plan (pure, refuses by name) then deliver (live only, degrades
 * to the board acts). Kept here rather than in the operation so the operation
 * stays a thin adapter, and so a test can drive the pair without a server.
 */
export async function steerAgentCall(
  args: {
    projectDir: string;
    agent: string;
    text: string;
    taskId?: string;
    caller?: string;
    env?: NodeJS.ProcessEnv;
  },
  ports: SteerPorts = {},
): Promise<SteerOutcome> {
  // The caller is resolved ONCE, inside planSteer — the same `resolveBoardActor`
  // the claim and `tasks --mine` use, so a steer from an attach-sourced identity
  // is the same identity those two answer with (and the confirmation says which
  // source it was).
  const planned = planSteer({
    projectDir: args.projectDir,
    caller: args.caller,
    agent: args.agent,
    text: args.text,
    ...(args.env !== undefined ? { env: args.env } : {}),
    ...(args.taskId !== undefined ? { taskId: args.taskId } : {}),
  });
  if (!planned.ok) return { ok: false, error: planned.error };

  const delivered = await deliverSteer(
    {
      projectDir: args.projectDir,
      agent: planned.agent,
      text: planned.text,
      actor: planned.caller,
      ...(planned.taskId !== undefined ? { taskId: planned.taskId } : {}),
    },
    ports,
  );
  if (!delivered.ok) return { ok: false, error: delivered.error };

  if (!delivered.delivered) {
    return {
      ok: true,
      delivered: false,
      caller: planned.caller,
      agent: planned.agent,
      boardActs: delivered.boardActs,
      ...(planned.callerSource !== undefined
        ? { identity: planned.callerSource }
        : {}),
      ...(planned.taskId !== undefined ? { taskId: planned.taskId } : {}),
    };
  }
  return {
    ok: true,
    delivered: true,
    caller: planned.caller,
    agent: planned.agent,
    ...(planned.callerSource !== undefined
      ? { identity: planned.callerSource }
      : {}),
    chatId: delivered.chatId,
    seq: delivered.seq,
    turn: delivered.turn,
    ...(planned.taskId !== undefined ? { taskId: planned.taskId } : {}),
  };
}
