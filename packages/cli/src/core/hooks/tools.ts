/**
 * Hook tool registry — the ONE table the whole v2 contract hangs off (ADR-0007).
 *
 * A hook key is a TOOL (`tasks`, `auth.login`, `create_task`), not an
 * internal event. The registry says, per key: which surface it belongs to,
 * whether a `.before` gate file is meaningful for it, and whether an
 * `.after` narration file exists for it. Discovery (`discover.ts`),
 * the invocation boundary (`invocation.ts`), the contract test
 * (`tool-contract.test.ts`) and the docs table (`docs/agent-hooks.md`)
 * all read THIS table — never a second spelling.
 *
 * Surfaces: `"cli"` = a canonical commander command path; `"mcp"` = an
 * MCP tool name from `src/mcp/manifest.ts`. `pull` is the only key shared
 * by both surfaces (CLI `pull` and MCP `pull` run the same operation);
 * the envelope's `surface` field tells a hook which one it is. No
 * cross-surface fallback exists (`create_task.after.mjs` does not fall
 * back to `tasks.after.mjs`).
 *
 * `.before` is supported only for GATEABLE tools — a tool whose
 * invocation performs one of the 8 activities. A `.before` file for any
 * other tool is refused loudly (`HOOK_NOT_GATEABLE`), never silently
 * ignored. `.after` is supported for every tool except `mcp` (the client
 * owns the process lifetime; a hook that sometimes runs is a trap) and
 * the `authors` container (a node with no action of its own).
 */
import type { HookActivity, HookSurface } from "./activities.js";

export type { HookSurface };

/** Why a cell is unsupported — the exact diagnostic code surfaced. */
export type HookUnsupportedReason = "not-gateable" | "no-after" | "container";

export type HookCell =
  | { status: "supported"; activities: HookActivity[] }
  | { status: "unsupported"; reason: HookUnsupportedReason };

export interface HookToolSpec {
  /** Canonical key, e.g. `tasks`, `auth.login`, `create_task`. */
  tool: string;
  surface: HookSurface;
  /** Hidden CLI spellings that resolve to this key (e.g. `login`). */
  aliases?: string[];
  before: HookCell;
  after: HookCell;
}

const gateable = (...activities: HookActivity[]): HookCell => ({
  status: "supported",
  activities,
});
const readAfter = (after?: HookCell): HookCell =>
  after ?? { status: "supported", activities: [] };
const notGateable: HookCell = {
  status: "unsupported",
  reason: "not-gateable",
};
const noAfter: HookCell = { status: "unsupported", reason: "no-after" };
const container: HookCell = { status: "unsupported", reason: "container" };

/**
 * The §2 tables, verbatim. `tasks` is the only multi-activity CLI key:
 * one hook execution per (tool, activity) unit of work.
 */
export const HOOK_TOOLS: readonly HookToolSpec[] = [
  // ── CLI (17 canonical + 1 container) ──────────────────────────────
  {
    tool: "tasks",
    surface: "cli",
    before: gateable("task.create", "task.update", "task.claim", "task.delete", "task.comment"),
    after: gateable("task.create", "task.update", "task.claim", "task.delete", "task.comment"),
  },
  { tool: "pull", surface: "cli", before: gateable("pull"), after: gateable("pull") },
  { tool: "push", surface: "cli", before: gateable("push"), after: gateable("push") },
  { tool: "verify", surface: "cli", before: gateable("verify"), after: gateable("verify") },
  // Notification feed read (ticket ae96cee7): reads/monitors never gate a
  // write, so `.before` is refused; `.after` narrates the read.
  { tool: "notifications", surface: "cli", before: notGateable, after: readAfter() },
  // The follower filter command (ticket tivwxtc4o741ui8vz0q1igw5) edits only the
  // caller's own filter files (~/.vibeflow or <project>/.vibeflow) — no task store
  // write to gate, and a readable record of the configuration is worth narrating.
  { tool: "notifications.filter", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "serve", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "kanban", surface: "cli", before: notGateable, after: readAfter() },
  // Human first-run demo (ec65a901): seeds a disposable store at
  // ~/.vibeflow-demo and boots the board there. Not gateable — it writes only
  // its own throwaway root, never the caller's project store.
  { tool: "demo", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "mcp", surface: "cli", before: notGateable, after: noAfter },
  { tool: "changelog", surface: "cli", before: notGateable, after: readAfter() },
  // Agent integration install (ticket 6b437690): writes a file under the
  // developer's own ~/.pi (or .pi/), never the task store — nothing to gate,
  // but a readable record of the install is worth narrating.
  { tool: "setup", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "openapi", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "telemetry", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "auth", surface: "cli", before: notGateable, after: readAfter() },
  {
    tool: "auth.login",
    surface: "cli",
    aliases: ["login"],
    before: notGateable,
    after: readAfter(),
  },
  {
    tool: "auth.logout",
    surface: "cli",
    aliases: ["logout"],
    before: notGateable,
    after: readAfter(),
  },
  {
    tool: "auth.status",
    surface: "cli",
    aliases: ["status"],
    before: notGateable,
    after: readAfter(),
  },
  { tool: "authors.link", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "authors", surface: "cli", before: container, after: container },
  // Agent status ping (w7knq2anvb14axzpea5k7qwv): `agents status` writes this
  // agent's own free-text report onto its live follower's row — a subscriber
  // side-call, never a task-store write, so `.before` is refused; `.after`
  // narrates the one-shot update. `agents` itself is a pure container node.
  { tool: "agents", surface: "cli", before: container, after: container },
  { tool: "agents.status", surface: "cli", before: notGateable, after: readAfter() },
  // Stream chat (child 4 of the streaming-chat feature): a long-lived socket
  // that starts a fresh pi session per chat. It writes no task-store state, so
  // `.before` is refused; `.after` narrates the attach. Container-free: the
  // command runs until Ctrl-C, which is the invocation the hooks see.
  { tool: "agents.chat", surface: "cli", before: notGateable, after: readAfter() },
  // The start-and-forget attach (P4-1): the SAME long-lived socket as
  // `agents chat`, plus this project's own lock file. No task-store state, so
  // `.before` is refused and `.after` narrates the attach — the row it may
  // write is local registry (board configuration), never a ticket.
  { tool: "agents.run", surface: "cli", before: notGateable, after: readAfter() },
  // The registry acts (ADR-0008). Each is a local-file write of board
  // configuration — no task-store activity, so `.before` is refused and `.after`
  // narrates it like every other read/config command.
  { tool: "agents.list", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "agents.add", surface: "cli", before: notGateable, after: readAfter() },
  // A delegation writes the TICKET (assignee + brief), so its `.before` gate is
  // `task.update` — a hook must be able to refuse it. `.after` is a plain read:
  // shipping a narration for a brand-new tool would be inventing a product
  // decision, and D10 derives the shipped default set from activity-bearing
  // afters, so "no default" has to be said here rather than implied.
  {
    tool: "agents.delegate",
    surface: "cli",
    before: gateable("task.update"),
    after: readAfter(),
  },
  { tool: "agents.promote", surface: "cli", before: notGateable, after: readAfter() },
  // A per-agent model lives in the same local registry file as the rows
  // (`settings.model`) — board configuration, never a task-store write, so
  // `.before` is refused like every other registry act and `.after` narrates it.
  { tool: "agents.model", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "agents.remove", surface: "cli", before: notGateable, after: readAfter() },
  { tool: "agents.front", surface: "cli", before: notGateable, after: readAfter() },
  // The board BRIEF (P5-1): authored instructions stored beside the board's
  // agent rows. Reading or writing that file is board configuration, not a task
  // activity — nothing to gate, and `.after` narrates it like every other
  // config command.
  { tool: "agents.brief", surface: "cli", before: notGateable, after: readAfter() },
  // ── MCP (16) ──────────────────────────────────────────────────────
  // Board discovery (ticket hftrzxnp930w4be2m9wkwspc): a read of the
  // account-scoped board listing — `.before` refused like every read,
  // `.after` narrates it.
  { tool: "list_boards", surface: "mcp", before: notGateable, after: readAfter() },
  // Agent discovery (ADR-0008 item 7): read-only, so `.before` is refused and
  // `.after` narrates the read like every other read row.
  { tool: "list_agents", surface: "mcp", before: notGateable, after: readAfter() },
  {
    tool: "delegate_task",
    surface: "mcp",
    before: gateable("task.update"),
    after: readAfter(),
  },
  // A steer writes NOTHING durable — no ticket, no file, no feed — so there is
  // no task activity for a `.before` gate to refuse (a `task.update` gate here
  // would claim a write that never happens) and nothing for `.after` to narrate.
  { tool: "steer_agent", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "create_task", surface: "mcp", before: gateable("task.create"), after: gateable("task.create") },
  { tool: "update_task", surface: "mcp", before: gateable("task.update"), after: gateable("task.update") },
  { tool: "claim_next_task", surface: "mcp", before: gateable("task.claim"), after: gateable("task.claim") },
  { tool: "add_comment", surface: "mcp", before: gateable("task.comment"), after: gateable("task.comment") },
  { tool: "verify_task", surface: "mcp", before: gateable("verify"), after: gateable("verify") },
  { tool: "pull", surface: "mcp", before: gateable("pull"), after: gateable("pull") },
  { tool: "list_tasks", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "get_task", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "get_file", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "get_notifications", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "attach_file", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "get_project", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "start_kanban", surface: "mcp", before: notGateable, after: readAfter() },
  { tool: "get_integration_guide", surface: "mcp", before: notGateable, after: readAfter() },
];

const byTool = new Map<string, HookToolSpec>();
for (const spec of HOOK_TOOLS) {
  const existing = byTool.get(spec.tool);
  if (existing && existing.surface !== spec.surface) continue; // per-surface lookup below
  if (!existing) byTool.set(spec.tool, spec);
}

/** Find a registry row by canonical key (aliases resolve via {@link canonicalHookTool}). */
export function findHookTool(tool: string, surface?: HookSurface): HookToolSpec | undefined {
  const canonical = canonicalHookTool(tool);
  if (surface === undefined) return byTool.get(canonical);
  return HOOK_TOOLS.find((s) => s.tool === canonical && s.surface === surface);
}

/**
 * Resolve a hidden CLI spelling to its canonical key (`login` →
 * `auth.login`). Unknown names pass through unchanged (the caller reports
 * `HOOK_UNKNOWN_TOOL`).
 */
export function canonicalHookTool(name: string): string {
  for (const spec of HOOK_TOOLS) {
    if (spec.aliases?.includes(name)) return spec.tool;
  }
  return name;
}

/**
 * The canonical CLI tool for an activity (the `ctx.hookScope ??
 * createHookScope(...)` fallback in operation call sites, so direct
 * unit-test callers keep working with the activity's CLI key).
 */
export function defaultToolForActivity(a: HookActivity, surface: HookSurface = "cli"): string {
  const row = HOOK_TOOLS.find(
    (s) => s.surface === surface && s.after.status === "supported" && s.after.activities.includes(a),
  );
  if (row) return row.tool;
  const any = HOOK_TOOLS.find(
    (s) => s.after.status === "supported" && s.after.activities.includes(a),
  );
  if (!any) throw new Error(`HOOK_TOOLS: no tool covers activity ${a}`);
  return any.tool;
}

/** All tools with a supported cell for the phase (`mcp`/`authors` excluded from after). */
export function hookableTools(phase: "before" | "after"): string[] {
  return HOOK_TOOLS.filter((s) => s[phase].status === "supported").map((s) => `${s.surface}:${s.tool}`);
}
