/**
 * The local board's agent registry routes (ADR-0008; tickets kotpo37lb,
 * q1mccsp5, bbhdhsx2, kd7tccvr).
 *
 * TWO THINGS THIS FILE EXISTS TO KEEP TRUE:
 *
 * 1. **The local surface is ALSO v0** (owner, ticket kotpo37lb). A board does not
 *    have a separate dialect depending on whether it runs on your laptop or on
 *    ours: the shared Team panel and the header chip call `/api/v0/agents`
 *    either way. There is deliberately NO /api/agents alias: that legacy path
 *    was retired, and a test pins it as gone — a registry must never resurrect
 *    a retired surface just because the name is convenient.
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
  agentErrorStatus,
  createAgentSchema,
  resolveFrontDoor,
  serializeAgentRow,
  updateAgentSchema,
  type ListAgentsResponse,
  type UpdateAgentInput,
} from "@vibeflow-tools/shared";
import {
  NOTIFICATION_FILTER_ERROR_CODE,
  NOTIFICATION_FILTER_FIELD,
  NOTIFICATION_FILTER_SETTINGS_PATH,
  NotificationFilterError,
  parseNotificationFilter,
  writeNotificationFilterIntoSettings,
} from "../core/agents/notification-filter.js";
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
import { getInProcessAgentStatuses } from "./stream-socket.js";
import type { StreamAgentStatus } from "@vibeflow-tools/shared";

/**
 * Socket-backed liveness — a registration is NOT a socket (see stream-roster).
 *
 * The computation lives in `core/agents/presence.ts` because this route is not
 * its only reader: `agents remove` asks the SAME question, and its second copy
 * was the one that could only ever answer "nobody is live" (ticket ys2l3vqv).
 * This route runs in the board process, so the in-process answer is the answer.
 */
function liveAgentNames(): Set<string> {
  const statuses = getInProcessAgentStatuses();
  if (statuses === null) return new Set();
  return new Set(
    [...statuses.entries()].filter(([, status]) => status !== "unavailable").map(([name]) => name),
  );
}

/** Per-name working/available/unavailable for the roster read. */
function liveAgentStatuses(): Map<string, StreamAgentStatus> {
  return getInProcessAgentStatuses() ?? new Map();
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

/**
 * A registry refusal, translated by the SHARED status map (ADR-0008 item 6).
 *
 * This route used to decide for itself — every non-404 registry error became
 * 409 — so a blank name answered `409 AGENT_NAME_TAKEN` here while the hosted
 * route answered 422 for the same impossible request. The map is imported, not
 * re-derived, so the next code cannot pick a status per surface either.
 */
function refuseRegistryError(res: express.Response, err: AgentRegistryError): void {
  refuse(res, agentErrorStatus(err.code), err.code, err.message);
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
    const statuses = liveAgentStatuses();
    const statusOf = (name: string): StreamAgentStatus => statuses.get(name) ?? "unavailable";
    const live = new Set(
      rows
        .filter((row) => statusOf(row.name) !== "unavailable")
        .map((row) => row.name),
    );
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
      // ONE BUILDER, both surfaces (`serializeAgentRow`): the field SET and its
      // order are fixed in shared, `notificationFilter` is derived from
      // `settings.notify.filter` on every read (P3-2 — `null`, never absent,
      // when the row stores none) and `live` is passed IN. Spreading the stored
      // row here is what made this surface answer a different field set from
      // hosted (probe 1/2/7, ticket broce76v).
      //
      // ORDER comes from `listAgents` — front door first, then name — the one
      // contract stated in `compareAgentsForList`.
      agents: rows.map((row) => {
        const status = statusOf(row.name);
        return serializeAgentRow(row, status !== "unavailable", status);
      }),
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
      res.status(201).json(serializeAgentRow(addAgent(projectDir, parsed.data), false));
    } catch (err) {
      if (err instanceof AgentRegistryError) {
        refuseRegistryError(res, err);
        return;
      }
      throw err;
    }
  };

  const patchAgent = (req: express.Request, res: express.Response): void => {
    // Read the body ONCE. The shared update schema has no `notificationFilter`
    // (it is this surface's own field, the local twin of the hosted one), so the
    // filter is taken out first and the rest is validated when anything is left
    // — a filter-only body would otherwise fail the schema's `Nothing to update.`
    const raw: unknown = req.body ?? {};
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      refuse(res, 422, "INVALID_AGENT", "Body must be a JSON object.");
      return;
    }
    const body = raw as Record<string, unknown>;
    const hasFilterField = Object.prototype.hasOwnProperty.call(
      body,
      NOTIFICATION_FILTER_FIELD,
    );
    const rest: Record<string, unknown> = { ...body };
    delete rest[NOTIFICATION_FILTER_FIELD];
    if (!hasFilterField && Object.keys(rest).length === 0) {
      refuse(res, 422, "INVALID_AGENT", "Nothing to update.");
      return;
    }
    // Two spellings of one filter are refused, never resolved: whichever won,
    // the other would have been silently ignored (the hosted route refuses the
    // same pair, for the same reason).
    const restSettings = rest.settings;
    const restNotify =
      typeof restSettings === "object" && restSettings !== null && !Array.isArray(restSettings)
        ? (restSettings as Record<string, unknown>).notify
        : undefined;
    if (
      hasFilterField &&
      typeof restNotify === "object" &&
      restNotify !== null &&
      !Array.isArray(restNotify) &&
      Object.prototype.hasOwnProperty.call(restNotify, "filter")
    ) {
      refuse(
        res,
        400,
        NOTIFICATION_FILTER_ERROR_CODE,
        `Send either ${NOTIFICATION_FILTER_SETTINGS_PATH} or ${NOTIFICATION_FILTER_FIELD} — not both. Two spellings of one filter would make one of them silently ignored.`,
      );
      return;
    }

    const patchData: UpdateAgentInput | null =
      Object.keys(rest).length === 0
        ? {}
        : (() => {
            const parsed = updateAgentSchema.safeParse(rest);
            if (!parsed.success) {
              refuse(res, 422, "INVALID_AGENT", parsed.error.issues[0]?.message ?? "Invalid agent");
              return null;
            }
            return parsed.data;
          })();
    if (patchData === null) return;

    try {
      const id = params(req);
      const filter = hasFilterField
        ? parseNotificationFilter(NOTIFICATION_FILTER_FIELD, body[NOTIFICATION_FILTER_FIELD])
        : undefined;
      // THE DEEP-MERGE (ticket d7hb4f5i): the filter is written into the row's
      // OWN settings, so `settings.model` and every other key survive. A `settings`
      // key in the same body keeps its historical FULL-REPLACE meaning — only
      // this field merges, which is why the shared panel sends this one.
      const patch: UpdateAgentInput =
        filter === undefined
          ? patchData
          : {
              ...patchData,
              settings: writeNotificationFilterIntoSettings(
                patchData.settings ?? findAgentById(projectDir, id)?.settings ?? {},
                filter,
              ),
            };

      // A role change to orchestrator is a SWAP, not a field update — the same
      // rule the hosted route enforces, in one write. A filter sent WITH the
      // promotion rides a second write right after the swap, so the field the
      // caller sent is not silently dropped (hosted does it in one UPDATE).
      const promoted = patch.role === "orchestrator" ? promoteAgent(projectDir, id) : null;
      const row =
        promoted === null
          ? updateAgent(projectDir, id, patch)
          : filter === undefined
            ? promoted
            : updateAgent(projectDir, id, { settings: patch.settings ?? {} });
      res.json(serializeAgentRow(row, false));
    } catch (err) {
      if (err instanceof NotificationFilterError) {
        refuse(res, 400, err.code, err.message);
        return;
      }
      if (err instanceof AgentRegistryError) {
        refuseRegistryError(res, err);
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

