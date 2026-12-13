/**
 * The agent registry — ONE shape for every surface, and nothing else.
 *
 * WHAT THIS FIXES: "which agents exist" used to be an inference. The board knew
 * which sockets had connected, which registration had not yet timed out, and
 * which name a chat resolved to. Nothing durable said *these are the agents of
 * this board*. So a dead registration still looked like an agent, a name was
 * whatever a process called itself that day, and "who is the orchestrator?" had
 * no answer that survived a restart.
 *
 * An agent is now a ROW (ADR-0008):
 *   id, name, role, harness, harnessVersion, notify, settings, timestamps
 * and PRESENCE is not a column. A row with no live socket reads `offline`; that
 * is computed at read time and never stored. A stored last-seen is the frozen
 * "working on X" bug: it outlives the crash that produced it and keeps
 * claiming liveness. See `docs/decisions/0022-agents-are-board-rows.md`.
 *
 * TWO IDENTITY RULES THAT MAKE ROUTING POSSIBLE:
 *  1. `(boardId, lower(name))` is unique. Chat and `delegate_task` address an
 *     agent BY NAME, so two rows called "Ana" on one board are a routing
 *     ambiguity, not a cosmetic duplicate.
 *  2. At most one `orchestrator` per board, enforced by a partial unique index
 *     in the database. The UI may explain the refusal; it may not be the thing
 *     that prevents the second orchestrator.
 *
 * DELIBERATELY ABSENT: no `last_seen_at`, no `status` ("working on X" is the
 * board's job: read the agent's tickets and leases), no mailbox, no message
 * list, no inbox. Coordination is a tool call — `delegate_task`, `steer_agent`
 * — and the durable artifact is the TICKET, not a conversation.
 *
 * Transport-free and Node-free: the local board, the hosted v0 API, the CLI and
 * the MCP tools all import THIS file, so the local twin cannot drift from v0 by
 * accident (ticket kotpo37lb).
 */

import { z } from "zod";

/** Closed set. A role that is none of these is not an agent. */
export const AGENT_ROLES = ["orchestrator", "worker"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/**
 * WHERE THE AGENT RUNS — not what it is.
 *
 * `pi`     a human's own pi session attached through the extension (the laptop
 *          lifetime). Presence comes from its socket.
 * `hosted` our runner, reporting presence over the same socket contract (P6).
 * `custom` any other harness that speaks the stream protocol.
 *
 * The row is identical in all three: hosting is a deployment, never a second
 * product (decision recorded in docs/design/agents-team/decision-hosting.md).
 */
export const AGENT_HARNESSES = ["pi", "hosted", "custom"] as const;
export type AgentHarness = (typeof AGENT_HARNESSES)[number];

/** A name is how chat, `delegate_task` and the chip address an agent. */
export const AGENT_NAME_MAX = 64;

/**
 * Human names arrive with stray whitespace and non-breaking spaces from copies,
 * mentions and CLI arguments. Normalising once, here, is what makes the
 * case-insensitive unique index meaningful: `" Ana "` and `"ana"` are the same
 * identifier, and the database must agree with the mention parser.
 */
export function normalizeAgentName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** The identity a unique index is built on. Lowercase, whitespace-collapsed. */
export function agentNameKey(name: string): string {
  return normalizeAgentName(name).toLowerCase();
}

/** A reason a name cannot be used — `null` when it can. */
export function agentNameError(raw: string): string | null {
  const name = normalizeAgentName(raw);
  if (name === "") return "An agent name cannot be empty.";
  if (name.length > AGENT_NAME_MAX) {
    return `An agent name is at most ${AGENT_NAME_MAX} characters.`;
  }
  // Control characters would be invisible in the chip and unmentionable in chat.
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return "An agent name cannot contain control characters.";
  }
  return null;
}

/**
 * NAMED REFUSALS. Every one of these is a thing the API answers with a code a
 * caller can act on, instead of a 500 that says "unique violation".
 */
export const AGENT_ERROR_CODES = [
  /** A row with that name (case-insensitively) already exists on this board. */
  "AGENT_NAME_TAKEN",
  /** A board has exactly one orchestrator; promote replaces, POST refuses. */
  "ORCHESTRATOR_EXISTS",
  /** No such agent on this board — never a cross-board lookup. */
  "AGENT_NOT_FOUND",
  /** Removal is manual and only for inactive agents: stop it first. */
  "AGENT_STREAMING",
  /** `claim_next_task(override:false)` on someone else's ticket. */
  "ASSIGNED_TO_OTHER",
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

export const agentSettingsSchema = z.record(z.string(), z.unknown());
export type AgentSettings = z.infer<typeof agentSettingsSchema>;

/**
 * THE BOARD'S NOTIFICATION FILTER for one agent (plan §P3-2, ticket
 * o9mauj2m0wi5u9q2ib6uicgn).
 *
 * Stored at `settings.notify.filter`; carried on the one shape both surfaces
 * agree on, so the local board (`.vibeflow/agents.json`) and the hosted row
 * cannot answer differently (item 6). Dimensions are the wire names of the
 * feed's query parameters (`taskId`/`type`/`status`/`actor`/`taskType`/
 * `agent`), each an OR-list of values.
 *
 * THE ONE RULE THAT MATTERS HERE: absent is `null`, never a substituted
 * default. "The board said nothing" and "the board said `!done`" are different
 * facts, and only a follower that can tell them apart can apply its own
 * precedence (`flag > machine file > user file > board > shipped default`)
 * without erasing the override. Nothing in this module fills a default in.
 */
export const agentNotificationFilterSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())]),
);
export type AgentNotificationFilter = z.infer<typeof agentNotificationFilterSchema>;

/**
 * Validate a value that CLAIMS to be a board filter (a stored `settings` blob
 * or a wire field).
 *
 * Absent, `null`, a non-object, or ANY value that is not a string / a list of
 * strings ⇒ `null` ("the board said nothing"). A partially-understood filter
 * is refused AS A WHOLE rather than half-applied: keeping the readable
 * dimensions would WIDEN the feed the board asked to narrow, and the caller has
 * a warning for the null case either way.
 */
export function parseAgentNotificationFilter(
  raw: unknown,
): AgentNotificationFilter | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out: AgentNotificationFilter = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string") {
      out[key] = value;
      continue;
    }
    if (
      Array.isArray(value) &&
      value.every((element) => typeof element === "string")
    ) {
      out[key] = value as string[];
      continue;
    }
    return null;
  }
  return out;
}

/**
 * Read the stored filter out of an agent's `settings` (`settings.notify.filter`).
 * The local twin of the hosted route's `notificationFilter` field — one reader,
 * so the two surfaces cannot disagree about what the row says.
 */
export function notificationFilterFromSettings(
  settings: AgentSettings | null | undefined,
): AgentNotificationFilter | null {
  if (typeof settings !== "object" || settings === null) return null;
  const notify = (settings as Record<string, unknown>).notify;
  if (typeof notify !== "object" || notify === null || Array.isArray(notify)) {
    return null;
  }
  return parseAgentNotificationFilter((notify as Record<string, unknown>).filter);
}

/**
 * An agent as every surface exposes it.
 *
 * `live` is PRESENT, not STORED: it is filled from the socket registry at read
 * time. A client must never persist it, and a stored `true` would be the
 * last-seen bug wearing a different hat — which is why the row schema below has
 * no `live` field and only the wire schema adds it.
 */
export const agentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(AGENT_NAME_MAX),
  role: z.enum(AGENT_ROLES),
  harness: z.enum(AGENT_HARNESSES),
  harnessVersion: z.string().max(120).nullable(),
  notify: z.boolean(),
  settings: agentSettingsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Agent = z.infer<typeof agentSchema>;

/** The stored row: the same thing minus presence, which is never stored. */
export const agentRowSchema = agentSchema;
export type AgentRow = z.infer<typeof agentRowSchema>;

/**
 * What a list endpoint answers. `live` is computed, never persisted; the board's
 * notification filter rides along so a follower reads it from the SAME response
 * it already makes (never a second lookup, never a stored copy). Nullable AND
 * explicit: `null` is the board saying nothing.
 */
export const agentWithPresenceSchema = agentSchema.extend({
  live: z.boolean(),
  notificationFilter: agentNotificationFilterSchema.nullable(),
});
export type AgentWithPresence = z.infer<typeof agentWithPresenceSchema>;

export const listAgentsResponseSchema = z.object({
  agents: z.array(agentWithPresenceSchema),
  /** Name of the single orchestrator, or null when the board has none. */
  orchestrator: z.string().nullable(),
});
export type ListAgentsResponse = z.infer<typeof listAgentsResponseSchema>;

/**
 * Create. `role` defaults to `worker`: adding an agent must never silently take
 * the front door. Promoting to orchestrator is an explicit, separate act
 * (`PATCH {role:"orchestrator"}`), and on a board that already has one it is a
 * SWAP, not a second row.
 */
export const createAgentSchema = z.object({
  name: z.string().min(1).max(AGENT_NAME_MAX),
  role: z.enum(AGENT_ROLES).optional(),
  harness: z.enum(AGENT_HARNESSES).optional(),
  harnessVersion: z.string().max(120).nullable().optional(),
  notify: z.boolean().optional(),
  settings: agentSettingsSchema.optional(),
});
export type CreateAgentInput = z.infer<typeof createAgentSchema>;

/**
 * Update. A rename is an IDENTIFIER CHANGE: assignments and chats follow the
 * row id, but anything a human wrote by name is now stale, so the API answers
 * with the updated row and callers must not cache names.
 */
export const updateAgentSchema = z
  .object({
    name: z.string().min(1).max(AGENT_NAME_MAX).optional(),
    role: z.enum(AGENT_ROLES).optional(),
    harness: z.enum(AGENT_HARNESSES).optional(),
    harnessVersion: z.string().max(120).nullable().optional(),
    notify: z.boolean().optional(),
    settings: agentSettingsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Nothing to update.",
  });
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;

/**
 * The wake default for a NEW agent, BY ROLE — one rule for every writer.
 *
 * The rule is a property of the ROLE, not of the surface that created the row
 * (ADR-0008 item 6 — one contract, both surfaces, so a writer cannot answer
 * differently from another writer). The ORCHESTRATOR is created WOKEN:
 * it is the agent that has to react to what the board says. A WORKER is created
 * MUTED: it is woken by its own claim path, and the feed is an optimisation
 * beside the claim, which is the mechanism (design §6). A muted row is still
 * listed, still readable, still delegable — `notify` gates the WAKE only, and
 * `PATCH { "notify": true }` ends the mute without re-registering.
 *
 * Ticket d4ma9souslh44k6c7dy6wqh8: the two surfaces disagreed because this
 * default used to be ONE boolean (`DEFAULT_AGENT_NOTIFY = true`) applied to
 * every role by the local writer while the hosted route defaulted by role — so
 * a locally added worker was woken and a hosted one was not, and nothing failed
 * loudly. A per-role map cannot drift that way: a new role must state its
 * default to compile.
 */
export const ROLE_NOTIFY_DEFAULT: Readonly<Record<AgentRole, boolean>> = {
  orchestrator: true,
  worker: false,
};

/** The wake default for an agent created with this role. Never a surface's call. */
export function defaultNotifyForRole(role: AgentRole): boolean {
  return ROLE_NOTIFY_DEFAULT[role];
}

/** Front-door resolution, in ONE place, so no surface has to guess. */
export interface FrontDoorCandidates {
  /** The board's orchestrator row, when the registry has one. */
  orchestrator?: { id: string; name: string } | null;
  /** The pre-registry board setting (`frontAgent`), used only to seed. */
  frontAgent?: string | null;
  /** Names with a live socket right now. */
  live?: Iterable<string>;
}

/**
 * Who owns the front door.
 *
 * The registry WINS; `frontAgent` is a bootstrap seed and never a second source
 * of truth. This ordering is the whole point: with two or three candidate
 * sources the board would eventually disagree with itself, and "the streaming
 * one is probably the orchestrator" is forbidden — guessing is how a worker gets
 * asked to be the front door.
 *
 * Returns `null` when the board has no front door (no orchestrator, no seed, or
 * a seed that names nobody). A null front door is a legitimate state: the header
 * falls back to today's Watching list.
 */
export function resolveFrontDoor(
  candidates: FrontDoorCandidates,
): { id?: string; name: string; live?: boolean } | null {
  const orchestrator = candidates.orchestrator;
  if (orchestrator) {
    // Presence rides along ONLY when the caller observed it, and only for a real
    // ROW. A seed-only front door has no agent behind it, so its presence is
    // genuinely unknown — reporting `false` there would claim the board checked.
    const live =
      candidates.live === undefined
        ? undefined
        : [...candidates.live].some((n) => n === orchestrator.name);
    return {
      id: orchestrator.id,
      name: orchestrator.name,
      ...(live === undefined ? {} : { live }),
    };
  }
  const seed = candidates.frontAgent?.trim();
  if (!seed) return null;
  return { name: seed };
}
