/**
 * The BOARD rung of the follower's notification filter (plan §P3-2, ticket
 * o9mauj2m0wi5u9q2ib6uicgn).
 *
 * The filter now lives on the agent's row — `agents.settings.notify.filter`,
 * served as `notificationFilter` by BOTH boards (hosted v0 and the local
 * `.vibeflow/agents.json` twin). This module reads ONE value: what the board
 * says for the CALLING agent, which is the same identity the feed read already
 * sends as `X-Vibeflow-Agent` (`resolveBoardActor()`, i.e. `$VIBEFLOW_ACTOR` —
 * never the echo identity `pi-<pid>`, which names no row).
 *
 * THREE THINGS IT REFUSES TO DO, because each one would erase the distinction
 * the ticket exists for:
 *
 * 1. **Treat `null` as a filter.** The board answering `null` means it said
 *    NOTHING. It is not "no filter", and it is not the shipped default — the
 *    resolver below it decides what an unspoken rung means.
 * 2. **Guess an identity.** No `$VIBEFLOW_ACTOR` ⇒ no board rung at all. An
 *    anonymous read asks about nobody, and inventing `pi-<pid>` would match no
 *    row on any board and silently produce `null` forever.
 * 3. **Turn a failed read into "the board is silent".** A board that could not
 *    be reached has not answered; the caller warns once and continues with the
 *    flag/file rungs rather than claiming the board had nothing to say.
 *
 * It does NOT decide precedence. `resolveNotificationFilter` in
 * `notifications-filter-config.ts` owns the ladder, so the command that reports
 * the effective filter and the follower that sends it can never disagree.
 */
import {
  agentNameKey,
  type AgentNotificationFilter,
} from "@vibeflow-tools/shared";
import { resolveBoardActor } from "./agent-identity.js";
import { resolveAgentRoster } from "./agents/roster.js";
import {
  projectBoardNotificationFilter,
  type NotificationsFilterMap,
} from "./notifications-filter-config.js";
import type { NotificationTarget } from "./notifications-fetch.js";

/** Which board answered — `none` when nobody was asked (no identity). */
export type BoardFilterSource = "local" | "online" | "none";

export interface BoardNotificationFilterAnswer {
  /**
   * The board's filter, projected onto the follower's schema, or `null` when
   * the board said nothing (anonymous read, no row, a row storing no filter,
   * a board that predates the field).
   */
  filter: NotificationsFilterMap | null;
  /** The surface the value came from (or would have). */
  source: BoardFilterSource;
  /** The agent NAME the lookup used; `null` for an anonymous read. */
  agent: string | null;
  /** Printed once each, to stderr, by the caller. */
  warnings: string[];
}

/** `FetchOptions.target` → the roster's own mode vocabulary (`saas` = online). */
function rosterMode(
  target: NotificationTarget | undefined,
): "local" | "saas" | undefined {
  if (target === undefined) return undefined;
  return target === "online" ? "saas" : "local";
}

/**
 * Ask the project's own board what it says for this agent.
 *
 * Resilient by construction: a registry that cannot be read is a warning, not a
 * refusal — the follower still has its flags and its files, and a notification
 * loop that dies because the board's roster hiccuped is worse than a follower
 * running one rung lower.
 */
export async function resolveBoardNotificationFilter(opts: {
  projectDir: string;
  /** Explicit feed target (`--local`/`--online`); absent = the project decides. */
  target?: NotificationTarget;
  /** Per-call board scope, when a caller has one. */
  boardId?: string | null;
}): Promise<BoardNotificationFilterAnswer> {
  const agent = resolveBoardActor(process.env, { projectDir: opts.projectDir })?.name;
  const mode = rosterMode(opts.target);
  const askedSurface: BoardFilterSource =
    mode === "saas" ? "online" : mode === "local" ? "local" : "none";
  if (agent === undefined) {
    // Anonymous: the board has nothing to say about nobody, and the feed read
    // sends no `X-Vibeflow-Agent` either. Not a warning — this is the ordinary
    // case for a human running the CLI in a terminal.
    return { filter: null, source: askedSurface, agent: null, warnings: [] };
  }
  const roster = await resolveAgentRoster({
    projectDir: opts.projectDir,
    ...(mode !== undefined ? { mode } : {}),
    ...(opts.boardId !== undefined && opts.boardId !== null
      ? { boardId: opts.boardId }
      : {}),
  });
  if (!roster.ok) {
    return {
      filter: null,
      source: askedSurface,
      agent,
      warnings: [
        `the board's filter could not be read (${roster.error.code}) — the flag and file layers still apply.`,
      ],
    };
  }
  const key = agentNameKey(agent);
  const row = roster.roster.agents.find(
    (candidate) => agentNameKey(candidate.name) === key,
  );
  // No row (or a row that stores nothing): the board said nothing about this
  // agent. Silence is a legitimate answer and is NOT warned about — the
  // effective-filter report shows which layer won, which is where a surprise
  // is actually visible.
  const stored: AgentNotificationFilter | null = row?.notificationFilter ?? null;
  const projected = projectBoardNotificationFilter(
    stored,
    `the board's filter for "${agent}"`,
  );
  return {
    filter: Object.keys(projected.dims).length > 0 ? projected.dims : null,
    source: roster.roster.source,
    agent,
    warnings: projected.warnings,
  };
}
