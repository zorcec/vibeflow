/**
 * The LOCAL agent registry — the local board's half of ADR-0008.
 *
 * `.vibeflow/agents.json` holds the same rows the hosted board keeps in its
 * `agents` table, so the shared Team panel and the shared chip render ONE
 * contract on both surfaces (ticket kotpo37lb). It is a plain file because the
 * local board has no database, and it is board-scoped because a project IS a
 * board locally.
 *
 * WHAT THIS MODULE OWNS — the three rules that must not live in a UI:
 *  1. **A name is an identifier.** `(board, lower(name))` is unique; two rows
 *     called "Ana" make chat and `delegate_task` ambiguous, so the write is
 *     refused with `AGENT_NAME_TAKEN`.
 *     A name that is not USABLE at all (empty after normalisation, over-long,
 *     control characters) is a different fact and carries a different code:
 *     `AGENT_NAME_INVALID`, refused 422 by the shared status map, because
 *     nothing is taken (ticket broce76v).
 *  2. **One orchestrator.** Creating a second is refused with
 *     `ORCHESTRATOR_EXISTS`; the way to change the front door is PROMOTE, which
 *     demotes the previous orchestrator in the SAME write (a swap, never a gap
 *     and never two).
 *  3. **Presence is not stored.** No `live` field is written here. A row is the
 *     durable identity; liveness comes from the socket registry at read time.
 *     A stored last-seen is the frozen "working on X" bug.
 *
 * Failure is loud and total, like the notification filter writer: a malformed
 * file refuses the write instead of being replaced, because silently resetting
 * a registry deletes agents a human created. Reads of a MISSING file are empty
 * (no project has ever had agents); reads of a CORRUPT file throw.
 *
 * Atomic write: temp file beside the target, then rename. A crash mid-write
 * leaves the previous registry intact.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AGENT_ERROR_CODES,
  agentNameError,
  agentNameKey,
  agentModelError,
  compareAgentsForList,
  defaultNotifyForRole,
  LOCAL_TEAM_MAX_AGENTS,
  normalizeAgentModel,
  normalizeAgentName,
  type AgentErrorCode,
  type AgentRole,
  type AgentRow,
  type AgentSettings,
  type BoardBrief,
  type CreateAgentInput,
  type UpdateAgentInput,
  normalizeBoardBriefText,
} from "@vibeflow-tools/shared";
import { PROTO_DIR } from "../types.js";

/** File name inside `.vibeflow/`. */
export const AGENTS_FILENAME = "agents.json";

/**
 * The on-disk document. Versioned so a future shape can migrate rather than
 * guess.
 *
 * `brief` is the BOARD-level brief (P5-1): the standing, authored instructions
 * of this board, stored beside the rows because both are "what this board is
 * configured to be", and both belong to the same file a human can read. It is
 * per BOARD, not per agent — an agent's own instructions are its ticket's
 * `## Brief` section, and the two are labelled separately wherever they are
 * shown so a worker can tell which is which. Absent is the normal state: a
 * board that never authored one has no `brief` key at all.
 */
export interface AgentRegistryDocument {
  version: 1;
  agents: AgentRow[];
  brief?: BoardBrief;
}

export const EMPTY_REGISTRY: AgentRegistryDocument = { version: 1, agents: [] };

/** A refused write, carrying the code a caller can act on. */
export class AgentRegistryError extends Error {
  readonly code: AgentErrorCode;
  constructor(code: AgentErrorCode, message: string) {
    super(message);
    this.name = "AgentRegistryError";
    this.code = code;
  }
}

export function agentsPath(projectDir: string): string {
  return join(projectDir, PROTO_DIR, AGENTS_FILENAME);
}

/**
 * Read the registry.
 *
 * Missing → empty. Corrupt → throw with the path, because a caller that cannot
 * tell "no agents" from "unreadable file" will happily overwrite it.
 */
export function readRegistry(projectDir: string): AgentRegistryDocument {
  const path = agentsPath(projectDir);
  if (!existsSync(path)) return { version: 1, agents: [] };
  const raw = readFileSync(path, "utf8");
  if (raw.trim() === "") return { version: 1, agents: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${(err as Error).message}).`);
  }
  const doc = parsed as Partial<AgentRegistryDocument> | null;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.agents)) {
    throw new Error(`${path} has no "agents" array — refusing to overwrite it.`);
  }
  // The brief ROUND-TRIPS through every row write (see the spread at each
  // `writeRegistry` call). A value that CLAIMS to be the brief but is not an
  // object is refused here rather than dropped: dropping it would let the next
  // write replace somebody's authored text with nothing, silently.
  const briefValue = (doc as { brief?: unknown }).brief;
  if (
    briefValue !== undefined &&
    (typeof briefValue !== "object" || briefValue === null || Array.isArray(briefValue))
  ) {
    throw new Error(
      `${path} has a "brief" that is not an object — refusing to treat it as instructions.`,
    );
  }
  return {
    version: 1,
    agents: doc.agents as AgentRow[],
    ...(briefValue === undefined ? {} : { brief: briefValue as BoardBrief }),
  };
}

function writeRegistry(projectDir: string, doc: AgentRegistryDocument): void {
  const dir = join(projectDir, PROTO_DIR);
  mkdirSync(dir, { recursive: true });
  const target = agentsPath(projectDir);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  renameSync(tmp, target);
}

/**
 * Rows in the contract's order: FRONT DOOR FIRST, then name (case-insensitive),
 * decided once in `compareAgentsForList` (ADR-0008 item 6) — never here. The
 * old local sort was alphabetical with a comment claiming "newest first", and
 * the hosted surface ordered by insertion: three answers to one question, so the
 * shared Team panel reordered when the same board was opened on the other
 * surface (ticket broce76v).
 */
export function listAgents(projectDir: string): AgentRow[] {
  return [...readRegistry(projectDir).agents].sort(compareAgentsForList);
}

/** The single orchestrator, or null. Never inferred from presence. */
export function getOrchestrator(projectDir: string): AgentRow | null {
  return readRegistry(projectDir).agents.find((a) => a.role === "orchestrator") ?? null;
}

/** Resolve by name, case-insensitively — the same key the uniqueness rule uses. */
export function findAgentByName(projectDir: string, name: string): AgentRow | null {
  const key = agentNameKey(name);
  return readRegistry(projectDir).agents.find((a) => agentNameKey(a.name) === key) ?? null;
}

export function findAgentById(projectDir: string, id: string): AgentRow | null {
  return readRegistry(projectDir).agents.find((a) => a.id === id) ?? null;
}

let counter = 0;
/** Ids are local and short; the board never merges two projects' registries. */
function newAgentId(): string {
  counter = (counter + 1) % 1000;
  return `ag_${Date.now().toString(36)}${counter.toString(36).padStart(2, "0")}`;
}

/**
 * Apply (or clear) `settings.model` on a row's settings blob WITHOUT touching
 * any other key — `settings.notify.filter` is the notification filter and a
 * model write must not erase it, and `notify`/`role` are separate columns.
 *
 * `undefined` leaves the blob's own model alone (still validated/normalised if
 * a caller handed one through `settings`); `null` deletes the key so an absent
 * model means "the harness default" and is never stored as a placeholder.
 */
function settingsWithModel(
  settings: AgentSettings | undefined,
  model: string | null | undefined,
): AgentSettings {
  const next: AgentSettings = { ...(settings ?? {}) };
  if (model === undefined) {
    if (!Object.hasOwn(next, "model")) return next;
    const raw = next.model;
    if (raw === null || raw === undefined) {
      delete next.model;
      return next;
    }
    if (typeof raw !== "string") {
      throw new AgentRegistryError("AGENT_MODEL_INVALID", "A model must be a string.");
    }
    const normalized = normalizeAgentModel(raw);
    const problem = agentModelError(normalized);
    if (problem) throw new AgentRegistryError("AGENT_MODEL_INVALID", problem);
    next.model = normalized;
    return next;
  }
  if (model === null) {
    delete next.model;
    return next;
  }
  const normalized = normalizeAgentModel(model);
  const problem = agentModelError(normalized);
  if (problem) throw new AgentRegistryError("AGENT_MODEL_INVALID", problem);
  next.model = normalized;
  return next;
}

function assertNameFree(agents: AgentRow[], name: string, exceptId?: string): void {
  const key = agentNameKey(name);
  const clash = agents.find((a) => a.id !== exceptId && agentNameKey(a.name) === key);
  if (clash) {
    throw new AgentRegistryError(
      "AGENT_NAME_TAKEN",
      `An agent named "${clash.name}" already exists on this board. Names are identifiers — pick another.`,
    );
  }
}

export interface AddAgentOptions extends CreateAgentInput {
  /** Injected for tests; never set by production callers. */
  now?: () => Date;
}

/**
 * Add an agent.
 *
 * Role defaults to `worker`: adding an agent must never silently take the front
 * door. Creating an orchestrator is allowed only on a board that has none.
 *
 * `notify` defaults BY ROLE (`defaultNotifyForRole`) — a new worker is MUTED,
 * a new orchestrator WOKEN — so this surface and the hosted one answer the same
 * act the same way (ticket d4ma9souslh44k6c7dy6wqh8). An explicit value always
 * wins; the default is a create-time choice, nothing to migrate.
 */
export function addAgent(projectDir: string, input: AddAgentOptions): AgentRow {
  const name = normalizeAgentName(input.name);
  // An UNUSABLE name is a validation refusal, not a conflict: nothing is taken,
  // so it must not answer AGENT_NAME_TAKEN (which means "pick another name")
  // and must not answer 409 (ticket broce76v). The status comes from the shared
  // map, so every surface answers the same code the same way.
  const nameProblem = agentNameError(name);
  if (nameProblem) throw new AgentRegistryError("AGENT_NAME_INVALID", nameProblem);

  const doc = readRegistry(projectDir);
  assertNameFree(doc.agents, name);

  // THE LOCAL TEAM CAP (ADR-0009; owner, 2026-12-13): one orchestrator + one worker, and
  // the ONLINE board is where a bigger team runs. Enforced HERE, in the one
  // writer the local `POST /api/v0/agents` goes through, so a CLI add, a board
  // add and a second tab cannot disagree about what this board holds — the
  // panel OFFERS, the board REFUSES (ADR-0009).
  //
  // GRANDFATHERING, deliberately: the test is on the NEW addition, never on the
  // existing rows. A registry that already holds three keeps all three; the cap
  // refuses the next one and never deletes or hides an agent a human created.
  //
  // LOCAL ONLY: a hosted board runs an unlimited team, so the hosted create
  // route does not (and must not) answer this code.
  if (doc.agents.length >= LOCAL_TEAM_MAX_AGENTS) {
    throw new AgentRegistryError(
      "LOCAL_TEAM_FULL",
      `This board runs a local team of one orchestrator + one worker (${LOCAL_TEAM_MAX_AGENTS} agents), and it is full. Existing agents stay listed — remove one with \`vibeflow agents remove <name>\` to make room, or run a full team on the online board at https://app.vibeflow.tools.`,
    );
  }

  const role: AgentRole = input.role ?? "worker";
  if (role === "orchestrator" && doc.agents.some((a) => a.role === "orchestrator")) {
    throw new AgentRegistryError(
      "ORCHESTRATOR_EXISTS",
      "This board already has an orchestrator. Promote the existing one's successor instead of adding a second.",
    );
  }

  const at = (input.now?.() ?? new Date()).toISOString();
  const row: AgentRow = {
    id: newAgentId(),
    name,
    role,
    harness: input.harness ?? "pi",
    harnessVersion: input.harnessVersion ?? null,
    // BY ROLE, never a flat default: a worker is created muted, the
    // orchestrator woken (ticket d4ma9souslh44k6c7dy6wqh8 — the hosted route
    // already answered this way, so the local writer was the divergent one).
    notify: input.notify ?? defaultNotifyForRole(role),
    // `model` rides in the settings blob (`settings.model`); an explicit
    // `model: null` stores nothing, so the harness default applies.
    settings: settingsWithModel(input.settings, input.model),
    createdAt: at,
    updatedAt: at,
  };
  // SPREAD the document, never rebuild it: a rebuilt `{version, agents}` is how
  // a board-level field (the brief) silently disappears on the next row write.
  writeRegistry(projectDir, { ...doc, agents: [...doc.agents, row] });
  return row;
}

export interface UpdateAgentOptions extends UpdateAgentInput {
  now?: () => Date;
}

/**
 * Update a row by id. A rename re-checks uniqueness; a role change to
 * `orchestrator` is a SWAP (see `promoteAgent`) and is refused here so there is
 * only one code path that can produce two orchestrators.
 */
export function updateAgent(
  projectDir: string,
  id: string,
  patch: UpdateAgentOptions,
): AgentRow {
  const doc = readRegistry(projectDir);
  const current = doc.agents.find((a) => a.id === id);
  if (!current) {
    throw new AgentRegistryError("AGENT_NOT_FOUND", `No agent with id ${id} on this board.`);
  }
  if (patch.role === "orchestrator" && current.role !== "orchestrator") {
    throw new AgentRegistryError(
      "ORCHESTRATOR_EXISTS",
      "Changing the front door is a promotion, not an update — it must demote the current orchestrator in the same write.",
    );
  }
  const next: AgentRow = { ...current };
  if (patch.name !== undefined) {
    const name = normalizeAgentName(patch.name);
    const problem = agentNameError(name);
    if (problem) throw new AgentRegistryError("AGENT_NAME_INVALID", problem);
    assertNameFree(doc.agents, name, id);
    next.name = name;
  }
  if (patch.role !== undefined) next.role = patch.role;
  if (patch.harness !== undefined) next.harness = patch.harness;
  if (patch.harnessVersion !== undefined) next.harnessVersion = patch.harnessVersion;
  if (patch.notify !== undefined) next.notify = patch.notify;
  if (patch.settings !== undefined || patch.model !== undefined) {
    next.settings = settingsWithModel(
      patch.settings !== undefined ? patch.settings : next.settings,
      patch.model,
    );
  }
  next.updatedAt = (patch.now?.() ?? new Date()).toISOString();

  const agents = doc.agents.map((a) => (a.id === id ? next : a));
  writeRegistry(projectDir, { ...doc, agents });
  return next;
}

/**
 * Make `id` the board's orchestrator, demoting whoever holds it.
 *
 * One write, so there is no instant at which the board has two orchestrators or
 * none. The demoted agent becomes a WORKER and keeps its id, its assignments and
 * its chat — nothing about its tickets changes, because the front door is a
 * routing decision, not a work container.
 */
export function promoteAgent(projectDir: string, id: string, now = new Date()): AgentRow {
  const doc = readRegistry(projectDir);
  const target = doc.agents.find((a) => a.id === id);
  if (!target) {
    throw new AgentRegistryError("AGENT_NOT_FOUND", `No agent with id ${id} on this board.`);
  }
  const at = now.toISOString();
  const agents = doc.agents.map((a) => {
    if (a.id === id) return { ...a, role: "orchestrator" as AgentRole, updatedAt: at };
    if (a.role === "orchestrator") return { ...a, role: "worker" as AgentRole, updatedAt: at };
    return a;
  });
  writeRegistry(projectDir, { ...doc, agents });
  const promoted = agents.find((a) => a.id === id);
  if (!promoted) {
    throw new AgentRegistryError("AGENT_NOT_FOUND", `Agent ${id} disappeared during the swap.`);
  }
  return promoted;
}

/**
 * Remove an agent.
 *
 * Refuses (AGENT_NOT_FOUND) rather than silently succeeding, so a typo does not
 * look like a removal. Removing the orchestrator is ALLOWED — the board simply
 * has no front door afterwards and falls back to the Watching list; refusing it
 * would trap a board with an unwanted orchestrator.
 *
 * Ticket unassignment is the caller's job: this module knows nothing about the
 * task store, and the operation that removes an agent must unassign its tickets
 * in the same user-visible act (ticket bbhdhsx2).
 */
export function removeAgent(projectDir: string, idOrName: string): AgentRow {
  const doc = readRegistry(projectDir);
  const byId = doc.agents.find((a) => a.id === idOrName);
  const key = agentNameKey(idOrName);
  const target = byId ?? doc.agents.find((a) => agentNameKey(a.name) === key);
  if (!target) {
    throw new AgentRegistryError(
      "AGENT_NOT_FOUND",
      `No agent "${idOrName}" on this board.`,
    );
  }
  writeRegistry(projectDir, {
    ...doc,
    agents: doc.agents.filter((a) => a.id !== target.id),
  });
  return target;
}

// ── The board brief (P5-1) ────────────────────────────────────────────────
/**
 * Read this board's brief, or `null` when it has none.
 *
 * THREE DISTINCT STATES, and the difference is the whole point:
 *  - **absent** (`no agents.json`, no `brief` key, empty text) ⇒ `null`. A
 *    missing brief is NORMAL, not an error and not a placeholder: a board that
 *    never authored one injects nothing.
 *  - **present** ⇒ the stored `{ text, updatedAt }`.
 *  - **unreadable** (corrupt JSON, wrong shape) ⇒ THROW. The same rule the rows
 *    follow: a reader that cannot tell "no brief" from "I could not read the
 *    file" will happily let the next write replace it, and that deletes what a
 *    human authored. Callers that must not fail (a session start) catch it and
 *    inject nothing — see `sessionBrief` in ./brief.ts.
 */
export function readBoardBrief(projectDir: string): BoardBrief | null {
  const stored = readRegistry(projectDir).brief;
  if (stored === undefined || stored === null) return null;
  if (typeof stored !== "object" || Array.isArray(stored)) {
    throw new Error(
      `${agentsPath(projectDir)} has a "brief" that is not an object — refusing to treat it as instructions.`,
    );
  }
  if (typeof stored.text !== "string") {
    throw new Error(
      `${agentsPath(projectDir)} has a "brief" with no text — refusing to treat it as instructions.`,
    );
  }
  const text = normalizeBoardBriefText(stored.text);
  if (text === null) return null;
  return {
    text,
    updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : "",
  };
}

/** A refused brief write, carrying a name a caller can act on. */
export class BoardBriefError extends Error {
  readonly code: "BRIEF_EMPTY" | "BRIEF_UNREADABLE";
  constructor(code: BoardBriefError["code"], message: string) {
    super(message);
    this.name = "BoardBriefError";
    this.code = code;
  }
}

/**
 * Set (or replace) the board's brief, IN PLACE.
 *
 * One write, one author: the brief is a document, so setting it must not append
 * a second copy — the idempotency that matters for a session-start injection
 * starts here, not at the printer (ticket P5-1: "a resumed session must not
 * stack three copies"). An empty brief is refused rather than stored as `""`:
 * clearing is its own act (`clearBoardBrief`), and a stored blank would make
 * "is there a brief?" a question about whitespace.
 */
export function setBoardBrief(
  projectDir: string,
  text: string,
  now: () => Date = () => new Date(),
): BoardBrief {
  const normalized = normalizeBoardBriefText(text);
  if (normalized === null) {
    throw new BoardBriefError(
      "BRIEF_EMPTY",
      "A brief needs some text — pass the instructions to store, or use --clear to remove one.",
    );
  }
  let doc: AgentRegistryDocument;
  try {
    doc = readRegistry(projectDir);
  } catch (err) {
    throw new BoardBriefError("BRIEF_UNREADABLE", (err as Error).message);
  }
  const brief: BoardBrief = {
    text: normalized,
    updatedAt: now().toISOString(),
  };
  writeRegistry(projectDir, { ...doc, brief });
  return brief;
}

/**
 * Remove the board's brief. Returns whether there was one.
 *
 * NO FILE IS CREATED to record an absence: clearing a brief on a board that has
 * none is a no-op that answers `false`, so `--clear` on a fresh checkout leaves
 * the project exactly as it found it (not even an empty `agents.json`).
 */
export function clearBoardBrief(projectDir: string): boolean {
  const doc = readRegistry(projectDir);
  if (doc.brief === undefined) return false;
  const { brief: _removed, ...rest } = doc;
  writeRegistry(projectDir, rest);
  return true;
}

/** The codes this module can raise — re-exported so callers need one import. */
export const REGISTRY_ERROR_CODES = AGENT_ERROR_CODES;
