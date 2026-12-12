/**
 * The local board's agent registry routes (ADR-0008; tickets kotpo37lb,
 * q1mccsp5, bbhdhsx2, kd7tccvr).
 *
 * TWO THINGS THIS FILE EXISTS TO KEEP TRUE:
 *
 * 1. **The local surface is ALSO v0** (owner, ticket kotpo37lb). A board does not
 *    have a separate dialect depending on whether it runs on your laptop or on
 *    ours: the shared Team panel and the header chip call `/api/v0/agents`
 *    either way. `/api/agents` stays mounted as an alias for the board's own
 *    bundle; both paths run the SAME handlers, so they cannot disagree.
 *
 * 2. **The v0 paths are mounted by `server/v0.ts`, never here.** That module
 *    ends its table with a not-found catch-all for the v0 prefix, so a route
 *    registered after it is unreachable — a real bug found by hand (the route
 *    answered `{"error":"Not found"}`), not a hypothetical. Keeping the table in
 *    one file is also what drift-guard #2 enforces.
 *
 * Presence is computed per read from the socket store, never stored; the rules
 * (unique name, one orchestrator, promotion is a swap) live in the registry
 * module and are only SURFACED here as named refusals.
 */
import type express from "express";
import {
  createAgentSchema,
  resolveFrontDoor,
  updateAgentSchema,
  type ListAgentsResponse,
} from "@vibeflow-tools/shared";
import {
  AgentRegistryError,
  addAgent,
  findAgentById,
  findAgentByName,
  getOrchestrator,
  listAgents,
  promoteAgent,
  removeAgent,
  updateAgent,
} from "../core/agents/registry.js";
import { unassignAgentTickets } from "../core/agents/assignments.js";
import { readConfig } from "../core/config.js";
import { apiError } from "@vibeflow-tools/api-core";
import { getStreamStore, isAgentSocketLive } from "./stream-socket.js";

/** Socket-backed liveness — a registration is NOT a socket (see stream-roster). */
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

function refuse(
  res: express.Response,
  status: number,
  code: string,
  message: string,
): void {
  const refusal = apiError(status, code, message);
  res.status(refusal.status).json(refusal.body);
}

const params = (req: express.Request): string =>
  String((req.params as Record<string, unknown>).agentId ?? "");

/** The four handlers, built once and mounted by whoever owns the path table. */
export interface AgentRoutes {
  getAgents: (req: express.Request, res: express.Response) => void;
  postAgents: (req: express.Request, res: express.Response) => void;
  patchAgent: (req: express.Request, res: express.Response) => void;
  deleteAgent: (req: express.Request, res: express.Response) => void;
}

export function createAgentRoutes(projectDir: string): AgentRoutes {
  const getAgents = (_req: express.Request, res: express.Response): void => {
    const rows = listAgents(projectDir);
    const live = liveAgentNames();
    const orchestrator = getOrchestrator(projectDir);
    const frontDoor = resolveFrontDoor({
      orchestrator: orchestrator
        ? { id: orchestrator.id, name: orchestrator.name }
        : null,
      frontAgent: readConfig(projectDir).frontAgent ?? null,
      live,
    });
    const body: ListAgentsResponse & {
      frontDoor: { id?: string; name: string } | null;
    } = {
      agents: rows.map((row) => ({ ...row, live: live.has(row.name) })),
      orchestrator: orchestrator?.name ?? null,
      // The front door travels with the list so no surface re-derives it: one
      // function decides, everybody reads (ADR-0008 item 5).
      frontDoor,
    };
    res.json(body);
  };

  const postAgents = (req: express.Request, res: express.Response): void => {
    const parsed = createAgentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      refuse(res, 422, "INVALID_AGENT", parsed.error.issues[0]?.message ?? "Invalid agent");
      return;
    }
    try {
      res.status(201).json({ ...addAgent(projectDir, parsed.data), live: false });
    } catch (err) {
      if (err instanceof AgentRegistryError) {
        const status = err.code === "AGENT_NOT_FOUND" ? 404 : 409;
        refuse(res, status, err.code, err.message);
        return;
      }
      throw err;
    }
  };

  const patchAgent = (req: express.Request, res: express.Response): void => {
    const parsed = updateAgentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      refuse(res, 422, "INVALID_AGENT", parsed.error.issues[0]?.message ?? "Invalid agent");
      return;
    }
    try {
      // A role change to orchestrator is a SWAP, not a field update — the same
      // rule the hosted route enforces, in one write.
      const row =
        parsed.data.role === "orchestrator"
          ? promoteAgent(projectDir, params(req))
          : updateAgent(projectDir, params(req), parsed.data);
      res.json({ ...row, live: false });
    } catch (err) {
      if (err instanceof AgentRegistryError) {
        const status = err.code === "AGENT_NOT_FOUND" ? 404 : 409;
        refuse(res, status, err.code, err.message);
        return;
      }
      throw err;
    }
  };

  const deleteAgent = (req: express.Request, res: express.Response): void => {
    const id = params(req);
    const target = findAgentById(projectDir, id) ?? findAgentByName(projectDir, id);
    if (!target) {
      refuse(res, 404, "AGENT_NOT_FOUND", `No agent ${id} on this board.`);
      return;
    }
    // Stop it first: removing a live row leaves a running harness behind.
    if (liveAgentNames().has(target.name)) {
      refuse(
        res,
        409,
        "AGENT_STREAMING",
        `"${target.name}" is streaming right now. Stop it first, then remove it.`,
      );
      return;
    }
    const unassigned = unassignAgentTickets(projectDir, target.name);
    removeAgent(projectDir, target.id);
    res.json({ removed: target.name, unassigned });
  };

  return { getAgents, postAgents, patchAgent, deleteAgent };
}

/**
 * The `/api/agents` alias — the board's own bundle, and the tests written before
 * the owner's "local is also v0" ruling. Same handlers as the v0 paths, so the
 * alias cannot drift from the canonical surface.
 *
 * The v0 paths are NOT registered here on purpose: `/api/v0/*` lives only in
 * `server/v0.ts` (drift-guards #2), because a second v0 table is how two
 * implementations appear. `v0.ts` mounts these same handlers.
 */
export function registerAgentAlias(
  app: express.Express,
  routes: AgentRoutes,
): void {
  app.get("/api/agents", routes.getAgents);
  app.post("/api/agents", routes.postAgents);
  app.patch("/api/agents/:agentId", routes.patchAgent);
  app.delete("/api/agents/:agentId", routes.deleteAgent);
}
