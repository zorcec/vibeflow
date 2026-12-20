/**
 * ONE roster, two backends (ticket emv8rdtmca6crrma8jy6v77z, plan §P2-9).
 *
 * `list_agents` is the fourth verb of the agent protocol (ADR-0008 item 7) and
 * its job is VALIDATION: `delegate_task` resolves a NAME, and a name that was
 * invented is a ticket assigned to nobody. A tool that answers only from the
 * local file cannot do that job on a hosted board — the board's rows live in
 * its `agents` table and are served by `GET /api/v0/agents`, which is also
 * where presence is computed. So this module is the single place that decides
 * WHICH board answers, and both the tool and the delegation refuse through it.
 *
 * The rule is the project's own, never a guess: an explicit context mode wins
 * (the CLI passes `local` when it truly means the local file); otherwise the
 * project's auth decides — online when the project is linked to a board and a
 * token exists, local otherwise. Exactly the rule the notification feed uses,
 * because two "which backend am I" rules in one CLI is two answers.
 *
 * WHAT NEITHER BACKEND MAY ADD: a status. Neither the row nor the wire carries
 * "working on X" and neither carries a last-seen — `live` means a socket is
 * open THIS SECOND, and an agent with no socket is listed as `live: false`, not
 * omitted and not hidden. An OFFLINE AGENT IS STILL AN AGENT: dropping it would
 * make `delegate_task` refuse a colleague who simply is not running right now.
 */
import {
  resolveFrontDoor,
  serializeAgentRow,
  type AgentWithPresence,
} from "@vibeflow-tools/shared";
import { resolveProjectAuth } from "../../auth/project-auth.js";
import { readConfig } from "../config.js";
import { getOrchestrator, listAgents } from "./registry.js";
import { inProcessLiveAgentNames } from "./presence.js";

/** What a roster read answers — the same shape on both surfaces (ADR-0008 item 6). */
export interface AgentRoster {
  agents: AgentWithPresence[];
  /** Name of the single orchestrator, or null when the board has none. */
  orchestrator: string | null;
  /** Who owns the header chip right now, or null (the header then shows no chip). */
  frontDoor: { id?: string; name: string } | null;
  /**
   * Which board answered. Carried so a caller can say "the BOARD's roster" when
   * it refuses — a refusal that does not name the board it checked is a
   * refusal the reader has to guess about.
   */
  source: "local" | "online";
}

/** A roster that could not be read, as the caller must report it. */
export interface AgentRosterRefusal {
  ok: false;
  error: { code: string; message: string; suggestion?: string; status?: number };
}

export type AgentRosterResult = { ok: true; roster: AgentRoster } | AgentRosterRefusal;

/**
 * Liveness at read time: a registration is not a socket (see stream-roster).
 *
 * The computation itself lives in `presence.ts`, because this READ path is not
 * its only reader: `agents remove` has to ask the same question, and its private
 * copy answered "nobody live" forever (ticket ys2l3vqv). This path degrades to
 * an empty set when the process is not the board — a listing must still list,
 * and an OFFLINE agent is still an agent. The destructive path does NOT get
 * that degradation: it refuses on unknown presence.
 */
function liveAgentNames(): Set<string> {
  return inProcessLiveAgentNames() ?? new Set();
}

/** The local board's roster — `.vibeflow/agents.json`, exactly as `agents list` reads it. */
export function localAgentRoster(projectDir: string): AgentRoster {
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
  return {
    // The SAME builder the local v0 route uses — one twin, one answer, and the
    // field set cannot diverge when a third surface reads the local board
    // (ticket broce76v: the route and the roster each spread the row and each
    // omitted the same field, which is how the drift survived).
    agents: rows.map((row) => serializeAgentRow(row, live.has(row.name))),
    orchestrator: orchestrator?.name ?? null,
    frontDoor,
    source: "local",
  };
}

/**
 * Is this project's roster the BOARD's? `undefined` mode = ask the project.
 *
 * A project whose auth cannot be resolved (an unreadable pointer) answers
 * `false` — the local file is the answer a contributor with no account has, and
 * a registry read must never be the reason a CLI command cannot run.
 */
async function rosterIsOnline(
  projectDir: string,
  mode: "local" | "saas" | undefined,
): Promise<boolean> {
  if (mode !== undefined) return mode === "saas";
  try {
    return (await resolveProjectAuth(projectDir)).mode === "saas";
  } catch {
    return false;
  }
}

/**
 * Read the roster for this project.
 *
 * Online: `GET /api/v0/agents` (rows + computed `live` + `frontDoor`). A failed
 * read is a REFUSAL, never an empty list: "no agents on this board" is a claim,
 * and a board that could not be reached has not made it.
 */
export async function resolveAgentRoster(opts: {
  projectDir: string;
  mode?: "local" | "saas";
  /** Per-call board scope (an MCP `boardId` input), else the project pointer. */
  boardId?: string | null;
}): Promise<AgentRosterResult> {
  if (!(await rosterIsOnline(opts.projectDir, opts.mode))) {
    try {
      return { ok: true, roster: localAgentRoster(opts.projectDir) };
    } catch (err) {
      // A corrupt registry is loud everywhere else (the write refuses rather
      // than reset it); the read says so instead of pretending "no agents".
      return {
        ok: false,
        error: {
          code: "AGENT_REGISTRY_UNREADABLE",
          message: err instanceof Error ? err.message : String(err),
          suggestion:
            "Fix .vibeflow/agents.json (it must be valid JSON with an `agents` array) — it was NOT replaced.",
        },
      };
    }
  }

  // THE BOARD SCOPE (ticket at96t1kc0pqoakmuh0qn8zg1): every other hosted
  // read resolves the board with `resolveBoardScope` first (the project
  // pointer, else single-board auto-select, else a 2+ board refusal) and
  // sends it as `X-Vibeflow-Scope`. Without it the header builder fell back to
  // the CREDENTIAL's workspace id, which on a multi-board account is not the
  // board — the server answered an empty roster and `agents list` claimed
  // "No agents registered on this board". An explicit per-call `boardId`
  // (MCP tool input) still wins.
  let boardId = opts.boardId ?? null;
  if (boardId === null) {
    const { resolveBoardScope, BoardScopeRequiredError } = await import(
      "../../auth/board-scope.js"
    );
    try {
      boardId = await resolveBoardScope(null, opts.projectDir);
    } catch (err) {
      // 2+ boards and nothing selected: stay unscoped and let the server
      // answer authoritatively (422 SCOPE_REQUIRED) — never guess a board.
      if (!(err instanceof BoardScopeRequiredError)) throw err;
      boardId = null;
    }
  }

  // Dynamic import: the saas client is the wire layer, and the roster module is
  // reached from operations that must not drag it in (same rule as assignments).
  const { fetchSaasAgents } = await import("../../saas/client.js");
  const fetched = await fetchSaasAgents(opts.projectDir, boardId ?? undefined);
  if (!fetched.ok) {
    return {
      ok: false,
      error: {
        code: fetched.error.code,
        message: fetched.error.message,
        ...(fetched.error.status !== undefined
          ? { status: fetched.error.status }
          : {}),
        suggestion:
          "The board's roster could not be read, so no agent name can be validated against it. Retry once the board answers (`vibeflow auth status`).",
      },
    };
  }
  return {
    ok: true,
    roster: {
      agents: fetched.data.agents,
      orchestrator: fetched.data.orchestrator,
      frontDoor: fetched.data.frontDoor,
      source: "online",
    },
  };
}
