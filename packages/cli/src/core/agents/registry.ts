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
  compareAgentsForList,
  defaultNotifyForRole,
  normalizeAgentName,
  type AgentErrorCode,
  type AgentRole,
  type AgentRow,
  type CreateAgentInput,
  type UpdateAgentInput,
} from "@vibeflow-tools/shared";
import { PROTO_DIR } from "../types.js";

/** File name inside `.vibeflow/`. */
export const AGENTS_FILENAME = "agents.json";

/** The on-disk document. Versioned so a future shape can migrate rather than guess. */
export interface AgentRegistryDocument {
  version: 1;
  agents: AgentRow[];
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
  return { version: 1, agents: doc.agents as AgentRow[] };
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
    settings: input.settings ?? {},
    createdAt: at,
    updatedAt: at,
  };
  writeRegistry(projectDir, { version: 1, agents: [...doc.agents, row] });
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
  if (patch.settings !== undefined) next.settings = patch.settings;
  next.updatedAt = (patch.now?.() ?? new Date()).toISOString();

  const agents = doc.agents.map((a) => (a.id === id ? next : a));
  writeRegistry(projectDir, { version: 1, agents });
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
  writeRegistry(projectDir, { version: 1, agents });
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
    version: 1,
    agents: doc.agents.filter((a) => a.id !== target.id),
  });
  return target;
}

/** The codes this module can raise — re-exported so callers need one import. */
export const REGISTRY_ERROR_CODES = AGENT_ERROR_CODES;
