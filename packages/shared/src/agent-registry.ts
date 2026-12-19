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
import { STREAM_AGENT_STATUSES, type StreamAgentStatus } from "./stream-protocol.js";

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
 * The per-agent model spec (`settings.model` on the row, `model` on the wire).
 *
 * WHY THIS IS A SETTING AND NOT A COLUMN: the model is optional configuration
 * of one agent's harness — absent means "the harness default", which is today's
 * behaviour (every agent on a machine uses whatever `~/.pi` selects). A column
 * would make an optional override look like an identity fact. Like
 * `harnessVersion`, the value is capped at 120 characters.
 *
 * The board does NOT keep a list of models: a catalogue would rot the moment
 * the provider ships one, and a model pi does not know is pi's refusal to
 * report. What the board CAN decide is whether the string is usable at all —
 * one token (`provider/id` or `id`, optionally `:<thinking>`), so it reaches
 * the harness argv as one argument and never as two.
 */
export const AGENT_MODEL_MAX = 120;

/** Trimmed model spec as the board stores it (trim only — never re-cased). */
export function normalizeAgentModel(raw: string): string {
  return raw.trim();
}

/** A reason a model cannot be used — `null` when it can. */
export function agentModelError(raw: string): string | null {
  const model = normalizeAgentModel(raw);
  if (model === "") return "A model cannot be empty.";
  if (model.length > AGENT_MODEL_MAX) {
    return `A model is at most ${AGENT_MODEL_MAX} characters.`;
  }
  if (/[\u0000-\u001f\u007f]/.test(model)) {
    return "A model cannot contain control characters.";
  }
  // The value becomes one argv token (`--model <value>`): inner whitespace
  // would be split by the shell/harness into a second argument.
  if (/\s/.test(model)) {
    return "A model cannot contain whitespace inside — write one token (provider/id, optionally :<thinking>).";
  }
  return null;
}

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
  /**
   * The NAME ITSELF is unusable (empty after normalisation, too long, control
   * characters) — `agentNameError` said so before any row was compared.
   *
   * NOT a conflict, and not `AGENT_NAME_TAKEN`: nothing is taken, the input is
   * invalid. Both used to be one code on the local surface, which answered a
   * blank name `409 AGENT_NAME_TAKEN` — a status that means "someone else has
   * it" and therefore a message that names the wrong fix (ticket broce76v).
   */
  "AGENT_NAME_INVALID",
  /** A row with that name (case-insensitively) already exists on this board. */
  "AGENT_NAME_TAKEN",
  /** A board has exactly one orchestrator; promote replaces, POST refuses. */
  "ORCHESTRATOR_EXISTS",
  /** No such agent on this board — never a cross-board lookup. */
  "AGENT_NOT_FOUND",
  /** Removal is manual and only for inactive agents: stop it first. */
  "AGENT_STREAMING",
  /**
   * A SECOND session tried to stream under a name that is ALREADY LIVE.
   *
   * `AGENT_NAME_TAKEN` is about a ROW (two agents on a board); this is about a
   * SOCKET (two machines streaming as one agent right now). They are different
   * refusals with different fixes, so they are different codes — the second one
   * names the session that holds the name instead of an identifier collision
   * that does not exist.
   */
  "AGENT_ALREADY_LIVE",
  /** `claim_next_task(override:false)` on someone else's ticket. */
  "ASSIGNED_TO_OTHER",
  /**
   * The LOCAL board's team is FULL — one orchestrator + one worker is the whole
   * local team (owner, 2026-12-13). Refused by the local registry writer, never
   * by a UI, and only for a NEW row: an existing registry that already holds
   * more than the cap keeps every row it has (grandfathered — the cap refuses an
   * addition, it never deletes or hides one).
   *
   * LOCAL ONLY. The hosted board runs an unlimited team, so its create route
   * never answers this code and the cap must not be ported there.
   */
  "LOCAL_TEAM_FULL",
  /**
   * The MODEL SPEC itself is unusable (empty after trimming, over 120
   * characters, a control character, or whitespace inside). A validation
   * refusal like `AGENT_NAME_INVALID` — nothing is taken, the input is wrong.
   * The board does not keep a model list: a model pi does not know is the
   * harness's refusal to report.
   */
  "AGENT_MODEL_INVALID",
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

/**
 * THE STATUS FOR EACH REFUSAL, decided once (ADR-0008 item 6).
 *
 * A code without ONE status is a code the surfaces answer differently — which
 * is what happened: the local route mapped every non-404 registry error to 409,
 * so a blank name read `409 AGENT_NAME_TAKEN` locally and `422` on the hosted
 * route for the same impossible request. 409 means "something exists that you
 * collided with"; invalid input is 422 and a missing row is 404. A route
 * translates a code through THIS map instead of choosing for itself.
 */
export const AGENT_ERROR_STATUS: Readonly<Record<AgentErrorCode, number>> = {
  AGENT_NAME_INVALID: 422,
  AGENT_NAME_TAKEN: 409,
  ORCHESTRATOR_EXISTS: 409,
  AGENT_NOT_FOUND: 404,
  AGENT_STREAMING: 409,
  AGENT_ALREADY_LIVE: 409,
  ASSIGNED_TO_OTHER: 409,
  // 409, like every other "the board is already in that state" refusal: the
  // request is valid, this board's team simply cannot take another row.
  LOCAL_TEAM_FULL: 409,
  // Invalid input, like AGENT_NAME_INVALID: nothing was taken.
  AGENT_MODEL_INVALID: 422,
};

/**
 * THE LOCAL TEAM CAP: one orchestrator + one worker (owner, 2026-12-13).
 *
 * A local board is one machine and one checkout, so the team it can actually
 * run is a pair — a front door and a worker. The cap is enforced by the LOCAL
 * registry writer (`packages/cli/src/core/agents/registry.ts#addAgent`), which
 * the local `POST /api/v0/agents` goes through, and by nothing else: a UI that
 * refused first would hide the refusal a CLI or a second tab still gets.
 *
 * It refuses a NEW addition only. Grandfathering is deliberate: a registry that
 * already holds three rows keeps all three — the cap is not a migration, and
 * silently deleting or hiding an agent a human created is the worse failure.
 *
 * The HOSTED board has no cap; the online board is where the full team runs.
 */
export const LOCAL_TEAM_MAX_AGENTS = 2;

/** The HTTP status for a registry refusal. Never a surface's own choice. */
export function agentErrorStatus(code: AgentErrorCode): number {
  return AGENT_ERROR_STATUS[code];
}

/**
 * ONE NAME, ONE LIVE SESSION — the identity rule the SOCKET enforces (S12.2).
 *
 * The unique index on `(boardId, lower(name))` separates two agents on PAPER.
 * It says nothing about who is streaming under that name right now, and both
 * surfaces keyed their socket maps by AGENT ID — so a second registration for a
 * live name silently REPLACED the first in place. The first machine kept
 * heartbeating into a socket nobody read any more, still believed it was
 * attached, and every human click went to the second machine. The loser was
 * never told.
 *
 * THE RULE: the SECOND registration is REFUSED and the FIRST socket keeps the
 * row. Last-wins would let any machine take an agent over by reconnecting, and
 * a name is this board's routing key — chat, `delegate_task` and the front-door
 * chip all resolve it — so a silent takeover is a routing decision nobody made.
 *
 * THE ESCAPE HATCHES, because a name must never be locked out for ever:
 *  - the SAME connection saying `hello` twice is the same agent, not a second
 *    one (idempotent);
 *  - a socket that is no longer OPEN cannot be talking to the board, so its
 *    name is free (a half-closed transport is not a present agent);
 *  - a registration whose last heartbeat is older than the TTL is expired by
 *    the same rule that already ends its chats (presence is a socket AND a
 *    heartbeat, ADR-0008 item 2) — a crashed laptop does not hold its name.
 *
 * Both surfaces call {@link liveAgentConflict} and cannot disagree about the
 * decision, only about where they look the holder up.
 *
 * Governed by `docs/decisions/0008-agents-are-board-rows.md` item 3 (a name is
 * an identifier) and item 2 (presence is computed, never stored).
 */
export interface LiveAgentHolder {
  /** The harness that reported itself, when it did (`pi`, `hosted`, `custom`). */
  harness?: string | null | undefined;
  /** The process holding the name, when it reported one. */
  pid?: number | null | undefined;
  /** The registration's last heartbeat, epoch ms. */
  lastSeen: number;
  /** `socket.readyState === OPEN` at the moment of the second `hello`? */
  socketOpen: boolean;
}

/** A live-name refusal, ready to be sent as an `error` frame. */
export interface AgentLiveRefusal {
  code: "AGENT_ALREADY_LIVE";
  message: string;
}

/**
 * The sentence the LOSER reads: who holds the name, and that it still does.
 *
 * "From where" is answered only with facts the registration actually carried —
 * a harness and a pid, never a guess at a hostname or an IP the agent never
 * sent. One copy of these words: two copies is two explanations, and one of
 * them is always the stale one.
 */
export function agentAlreadyLiveRefusal(
  name: string,
  holder?: Pick<LiveAgentHolder, "harness" | "pid"> | null,
): AgentLiveRefusal {
  const harness = holder?.harness?.trim();
  const pid = typeof holder?.pid === "number" ? `pid ${holder.pid}` : null;
  const from = [
    harness !== undefined && harness !== "" ? `harness ${harness}` : null,
    pid,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
  return {
    code: "AGENT_ALREADY_LIVE",
    message:
      `"${name}" is already streaming on this board` +
      `${from === "" ? "" : ` from ${from}`}. ` +
      "One name is one agent: that session keeps the name, and this registration was refused.",
  };
}

/**
 * Does a second registration for `name` collide with a live session? `null`
 * when the name is free — including the three escape hatches in the doc above.
 *
 * `name` is the spelling the BOARD holds (the row's), so the refusal names the
 * agent as the board lists it rather than as the loser typed it.
 */
export function liveAgentConflict(input: {
  name: string;
  holder: LiveAgentHolder | null | undefined;
  /** Now, epoch ms — passed in so a test can move time without waiting. */
  now: number;
  /** The registration TTL the sweep already uses (`STREAM_AGENT_TTL_MS`). */
  ttlMs: number;
  /** The `hello` arrived on the connection that already holds the name. */
  sameSocket: boolean;
}): AgentLiveRefusal | null {
  const { name, holder, now, ttlMs, sameSocket } = input;
  if (holder === null || holder === undefined) return null;
  if (sameSocket) return null;
  if (!holder.socketOpen) return null;
  if (now - holder.lastSeen > ttlMs) return null;
  return agentAlreadyLiveRefusal(name, holder);
}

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
 * The per-agent model spec stored at `settings.model`, or `null` when the row
 * carries none ("use the harness default"). One reader, like
 * `notificationFilterFromSettings`, so the row and the wire cannot disagree.
 */
export function agentModelFromSettings(
  settings: AgentSettings | null | undefined,
): string | null {
  if (typeof settings !== "object" || settings === null) return null;
  const raw = (settings as Record<string, unknown>).model;
  if (typeof raw !== "string") return null;
  const model = normalizeAgentModel(raw);
  return model === "" ? null : model;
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
  /**
   * The model this agent's harness spawns with, derived from `settings.model`
   * on every read — `null` means "the harness default" (explicitly answerable
   * so a reader can tell silence from a stated model). Defaulting `null` on
   * INPUT keeps an older payload parseable; the wire always carries the key.
   */
  model: z.string().max(AGENT_MODEL_MAX).nullable().default(null),
  notify: z.boolean(),
  settings: agentSettingsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Agent = z.infer<typeof agentSchema>;

/** The stored row: the same thing minus presence and the derived model, which are never stored. */
export const agentRowSchema = agentSchema.omit({ model: true });
export type AgentRow = z.infer<typeof agentRowSchema>;

/**
 * What a list endpoint answers. `live` is computed, never persisted; the board's
 * notification filter rides along so a follower reads it from the SAME response
 * it already makes (never a second lookup, never a stored copy). Nullable AND
 * explicit: `null` is the board saying nothing.
 */
export const agentWithPresenceSchema = agentSchema.extend({
  live: z.boolean(),
  /**
   * Server-derived liveness vocabulary (ticket xfa97qigae8um1hkqrmsz9b5):
   * working / available / unavailable. Optional on parse for older bodies;
   * `serializeAgentRow` always emits it.
   */
  status: z.enum(STREAM_AGENT_STATUSES).optional(),
  notificationFilter: agentNotificationFilterSchema.nullable(),
});
export type AgentWithPresence = z.infer<typeof agentWithPresenceSchema>;

/**
 * THE ROW'S FIELD SET AND ORDER — the whole wire shape, enumerated ONCE.
 *
 * Every surface answers these keys, in this order: create, list, get and patch.
 * It exists because "the same shape" was an assumption until a probe compared
 * `Object.keys`: the local create answer was missing `notificationFilter` while
 * the hosted one carried it, and nothing failed — the shared Team panel simply
 * rendered one board with a field the other never sent (ticket broce76v). A
 * field set that only one surface enumerates is a field set that drifts.
 *
 * `AGENT_WIRE_FIELDS` is pinned against `agentWithPresenceSchema.shape` by a
 * test in BOTH directions, so a new schema field cannot land unlisted and a
 * listed field cannot exist without a schema entry. A route that spreads a
 * stored row instead of calling `serializeAgentRow` is caught by the same pin.
 *
 * WHAT IS *NOT* HERE, ON PURPOSE:
 *  - `id` is the SAME field with a SURFACE-LOCAL shape: the hosted row's cuid
 *    and the local `ag_…` id are both opaque strings and neither is portable to
 *    the other board. Opaque, never parsed — so no adapter, no field.
 *  - `frontDoor` is on the LIST ENVELOPE, not on a row (ADR-0008 item 5): it is
 *    a routing decision about the board, so it is answered once per response by
 *    `resolveFrontDoor` and never repeated per agent.
 *  - `live` is on the wire and never in the stored row — presence is computed.
 */
export const AGENT_WIRE_FIELDS = [
  "id",
  "name",
  "role",
  "harness",
  "harnessVersion",
  "model",
  "notify",
  "settings",
  "notificationFilter",
  "createdAt",
  "updatedAt",
  "live",
  "status",
] as const satisfies readonly (keyof AgentWithPresence)[];

/**
 * One stored row as the WIRE answers it — the only builder (ADR-0008 item 6).
 *
 * Three things are decided here rather than in a route, because each of them
 * drifted when it was a route's business:
 *  - **the key SET and ORDER** (`AGENT_WIRE_FIELDS` above): spreading a row
 *    leaks the stored shape and silently omits whatever the wire adds;
 *  - **`notificationFilter`**, derived from `settings.notify.filter` on every
 *    read and `null` when the row stores none — never absent, never a
 *    substituted default (P3-2);
 *  - **`model`**, derived from `settings.model` on every read — `null` when the
 *    row stores none, never absent and never a substituted default, because
 *    "use the harness default" is a VALUE the CLI and panel must be able to
 *    tell from a stale copy;
 *  - **`live`**, passed IN. Presence is observed, never stored, and a builder
 *    that defaulted it to `false` would let a caller claim the board checked.
 */
export function serializeAgentRow(
  row: AgentRow,
  live: boolean,
  status?: StreamAgentStatus,
): AgentWithPresence {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    harness: row.harness,
    harnessVersion: row.harnessVersion ?? null,
    model: agentModelFromSettings(row.settings),
    notify: row.notify,
    settings: row.settings ?? {},
    notificationFilter: notificationFilterFromSettings(row.settings),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    live,
    status: status ?? (live ? "available" : "unavailable"),
  };
}

/**
 * ROW ORDER — the contract both surfaces render (ADR-0008 item 6, item 5).
 *
 * FRONT DOOR FIRST: the orchestrator leads the list, because it is not a row
 * like the others — it is the board's front door, the single agent the header
 * chip and the orchestrator routing resolve. Burying it in the middle of an
 * alphabetical list makes the one decision the board made invisible. Every
 * other row follows by NAME, CASE-INSENSITIVELY, so `ada` and `Bo` sort as a
 * human reads them and the order does not change when a name is recased.
 *
 * DETERMINISTIC, NOT LOCALE-DEPENDENT: comparison is on lowercased strings by
 * UTF-16 code unit (`<`), never `localeCompare`, so two hosts with different ICU
 * data cannot page the same board differently; a residual case-only difference
 * is tie-broken by the exact spelling so the order is TOTAL (never a shuffle for
 * equal keys — the local board can only hold one row per lowercased name, but a
 * comparator must not rely on that).
 *
 * WHAT THIS REPLACES: local sorted by name, hosted by insertion, and neither was
 * written down — so the shared Team panel reordered when the same board was
 * opened on the other surface. Both halves now sort through THIS function: the
 * local board at 8a42fb6a, the hosted surface at private 09c63e6a (ticket
 * broce76v; the parity probe reports 9 same, 0 different).
 */
export function compareAgentsForList(
  a: Pick<Agent, "role" | "name">,
  b: Pick<Agent, "role" | "name">,
): number {
  const frontDoorA = a.role === "orchestrator" ? 0 : 1;
  const frontDoorB = b.role === "orchestrator" ? 0 : 1;
  if (frontDoorA !== frontDoorB) return frontDoorA - frontDoorB;
  const nameA = a.name.toLowerCase();
  const nameB = b.name.toLowerCase();
  if (nameA !== nameB) return nameA < nameB ? -1 : 1;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return 0;
}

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
  model: z.string().nullable().optional(),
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
    model: z.string().nullable().optional(),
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

/**
 * AN AUTHENTICATED ATTACH REGISTERS THE AGENT (ticket x03nmltjryq2sl5jlntv8mei).
 *
 * WHAT THIS ENDS: registration and attach were built as two acts, so a human had
 * to add the agent in the Team panel (or run `agents add`) before `agents run`,
 * `agents chat` or the pi extension could present it. That manual step is the
 * first thing an operator hits, and the owner's answer is the obvious one: an
 * authenticated attach IS enough — the row appears because the agent attached.
 *
 * THE DECISION IS HERE, not on either surface, because the two surfaces have
 * disagreed about the defaults before (a locally added worker was WOKEN while a
 * hosted one was muted, ticket d4ma9souslh44k6c7dy6wqh8). A surface that decided
 * `role` or `notify` itself could do it again; a surface that CALLS this function
 * cannot — it only writes what it was handed.
 *
 * THE FOUR RULES, and why each one is a rule:
 *
 *  1. **A row this creates is a `worker` — never an orchestrator by default.**
 *     The front door is a decision a human makes (`agents promote`, or an
 *     explicit `--role orchestrator` typed on the attach itself), and an attach
 *     that DEFAULTED to it would let the first agent to connect claim the board's
 *     routing key. There is no inference here: `role` is absent ⇒ `worker`.
 *  2. **An existing row is PRESENTED, never rewritten.** `role` and `notify` are
 *     a human's configuration; the attach MEASURED a harness, so a harness is the
 *     only thing it may touch (`refreshHarness`). `notify` is `null` on this path
 *     — "the board already decided" — and a caller that wrote it anyway would be
 *     waking an agent the board muted.
 *  3. **A new row follows the BY-ROLE wake default** (`defaultNotifyForRole`), so
 *     an auto-created worker is MUTED and wakes nobody. The value is returned
 *     rather than left to each writer's own default: two defaults is one drift.
 *  4. **The line says ONE thing.** `registered ada (worker) — the board lists it
 *     now` or `attached as ada`: never both sentences, never silence. An operator
 *     who cannot tell whether the board learned the agent will add it by hand
 *     again, which is the manual step this whole ticket removes.
 *
 * WHAT IT IS NOT: not a writer. It answers a decision, and each surface applies it
 * (`.vibeflow/agents.json` locally, `POST /api/v0/agents` hosted) — the writes
 * have different transports and different refusals, and pretending otherwise
 * would put a filesystem or a database in the shared module.
 */
export interface AttachRegistrationInput {
  /** The name the caller attached as, as the caller spelled it. */
  name: string;
  /**
   * The row the board already holds for that name (matched case-insensitively
   * by the caller), or `null` when the board does not know it yet.
   */
  existing: {
    role: AgentRole;
    harness: string;
    harnessVersion: string | null;
  } | null;
  /** The harness the attaching process reports (`pi`, `hosted`, `custom`). */
  harness: AgentHarness;
  /**
   * The version the attach MEASURED, or `null` when it could not ask. `null`
   * never erases a version a previous attach recorded: "we could not ask" is
   * not "the version changed".
   */
  harnessVersion: string | null;
  /**
   * The role to CREATE the row with. Absent ⇒ `worker`.
   *
   * NOT an inference: the only caller that sets it is an operator who typed
   * `--role orchestrator` on the attach itself — a human act, and the board still
   * refuses a second orchestrator (`ORCHESTRATOR_EXISTS`). An attach with no such
   * words creates a worker, which is the rule the ticket states.
   */
  role?: AgentRole | undefined;
}

export type AttachRegistrationAction = "registered" | "attached";

export interface AttachRegistration {
  /** Whether the board learned this agent just now, or already knew it. */
  action: AttachRegistrationAction;
  /** The name to present on the socket — the ROW's spelling when there is one. */
  name: string;
  /** The role the row carries after the attach. `worker` when it created one. */
  role: AgentRole;
  /**
   * The wake setting for a row this attach CREATES (`defaultNotifyForRole`), and
   * `null` for an existing row, whose setting this act must not touch.
   */
  notify: boolean | null;
  /** The harness the row should carry — drift is what makes P4-3 visible. */
  harness: AgentHarness;
  /** The version the row should carry — the row's own when nothing was measured. */
  harnessVersion: string | null;
  /** True when the caller must WRITE `harness`/`harnessVersion` to the row. */
  refreshHarness: boolean;
  /** THE ONE SENTENCE an operator reads: what just happened to the registry. */
  line: string;
}

/**
 * Decide what an authenticated attach does to the board's registry.
 *
 * Pure: the same inputs answer the same rows on both surfaces, which is the
 * whole point (see rule 1 above for why `role` defaults to `worker`).
 */
export function attachRegistration(input: AttachRegistrationInput): AttachRegistration {
  const existing = input.existing;
  if (existing === null) {
    // A NEW ROW: worker unless a human said otherwise, muted by the by-role
    // default, carrying the harness the attach reports because this is the only
    // measurement there is.
    const role: AgentRole = input.role ?? "worker";
    return {
      action: "registered",
      name: input.name,
      role,
      notify: defaultNotifyForRole(role),
      harness: input.harness,
      harnessVersion: input.harnessVersion,
      refreshHarness: true,
      line: `registered ${input.name} (${role}) — the board lists it now`,
    };
  }
  // AN EXISTING ROW: present it, and correct the ONE thing this act measured.
  // A null version is not a measurement, so it never overwrites a stored one.
  const versionChanged =
    input.harnessVersion !== null && input.harnessVersion !== existing.harnessVersion;
  const harnessChanged = existing.harness !== input.harness;
  return {
    action: "attached",
    name: input.name,
    role: existing.role,
    // NEVER touched: the board decided the wake, and an attach is not a decision.
    notify: null,
    harness: input.harness,
    harnessVersion:
      input.harnessVersion === null ? existing.harnessVersion : input.harnessVersion,
    refreshHarness: versionChanged || harnessChanged,
    line: `attached as ${input.name}`,
  };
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
 * shows no agent chip at all — the roster is the Team panel (the header's
 * Watching badge was deleted, ticket g0m65q4f79wpmvoj9dbooyte).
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

/**
 * THE BOARD'S BRIEF — the standing instructions of a board (P5-1).
 *
 * WHAT IT IS: the authored artifact that says what this board is, who its front
 * door is, and which conventions hold here. It is stored WITH the board's agent
 * data (the local twin keeps it in `.vibeflow/agents.json` beside the rows) and
 * it is INJECTED at session start, so a fresh agent is useful without a human
 * pasting instructions into it.
 *
 * WHAT IT IS NOT, and this is the part that must not drift (ADR-0008 item 7):
 * a MESSAGE. It has no recipient, no queue, no delivery and no mailbox; it is
 * read from the board the same way a ticket is read from the board. The durable
 * channel between agents stays the ticket — a delegation writes the ticket's
 * `## Brief`, and this brief is the BOARD-level half of the same idea. Adding a
 * sender/receiver here would be the message store that item 7 forbids.
 *
 * `text` is the authored prose as written (markdown, trimmed). `updatedAt` is
 * what makes "the brief changed since you read it" answerable. There is no
 * `author` field on purpose: a board's brief is the board's, and an audit trail
 * of who edited it belongs to the store's history, not to the instruction.
 */
export const BOARD_BRIEF_MAX_CHARS = 20_000;

export const boardBriefSchema = z.object({
  text: z.string().min(1).max(BOARD_BRIEF_MAX_CHARS),
  updatedAt: z.string(),
});
export type BoardBrief = z.infer<typeof boardBriefSchema>;

/**
 * Normalise authored brief text: trim the ends, keep everything else.
 *
 * NOTHING ELSE IS COLLAPSED — not blank lines, not indentation, not markdown
 * structure — because the brief is prose a human wrote and a reflow would edit
 * their document on the way to the store. Empty (after trimming) is `null`:
 * there is no such thing as a blank brief, only no brief, and a caller that
 * stored "" would make "is there a brief?" a question about whitespace.
 */
export function normalizeBoardBriefText(raw: string): string | null {
  const text = raw.trim();
  if (text === "") return null;
  return text.length > BOARD_BRIEF_MAX_CHARS
    ? text.slice(0, BOARD_BRIEF_MAX_CHARS)
    : text;
}
