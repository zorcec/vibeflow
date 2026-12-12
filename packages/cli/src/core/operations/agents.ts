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
import type { OperationContext, OperationResult } from "../operations.js";
import { getStreamStore, isAgentSocketLive } from "../../server/stream-socket.js";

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
