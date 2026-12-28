import { Command, Option } from "commander";
import { spawn } from "node:child_process";
import { serve } from "./server/server.js";
import {
  buildIntegrationGuide,
  buildKanbanReadyLines,
  printGuideLines,
} from "./server/startup-guide.js";
import {
  createTask,
  listTasks,
  listTasksWithPaths,
  updateTask,
  formatTaskForAgent,
  markTaskOpened,
  getCurrentUserId,
  renderTaskForAgent,
  renderAgentInstructions,
  generateTaskId,
  ensureTaskDirs,
  findTaskFilePath,
  summariseChildren,
  getParentId,
  isResearchType,
} from "./core/tasks.js";
import { TaskLeaseRefusedError } from "./core/task-lease.js";
import { addComment } from "./core/comments.js";
import {
  NOTIFICATIONS_WAIT_MS,
  appendConfirmedNotification,
  isOwnNotification,
  notificationIdentity,
  type NotificationEvent,
  type NotificationFilter,
} from "./core/notifications.js";
import {
  NOTIFICATIONS_POLL_INTERVAL_MS,
  NOTIFICATIONS_TERMINAL_RETRY_MS,
  fetchNotifications,
  resolveOnlineAccess,
  type NotificationTarget,
} from "./core/notifications-fetch.js";
import {
  describeNotificationFilter,
  loadNotificationsFilter,
  type LoadedNotificationsFilter,
  renderNotificationsFilterPreview,
  NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS,
  type NotificationFilterConfigDimension,
  type NotificationsFilterMap,
} from "./core/notifications-filter-config.js";
import {
  resolveBoardNotificationFilter,
  type BoardNotificationFilterAnswer,
} from "./core/notifications-filter-board.js";
import {
  applyFilterWrites,
  formatFilterShow,
  isFilterDimension,
  readFilterFileDocument,
  resolveFilterFileTarget,
  writeFilterFile,
  type FilterWrites,
} from "./core/notifications-filter-write.js";
import type { SubscriberStatus } from "./core/subscribers.js";
import {
  SUBSCRIBER_HEARTBEAT_MS,
  activityFromEvent,
  claimUpdateFromEvent,
  createSubscriberIdentity,
  fetchNotificationSubscribers,
  postSubscriberStatus,
  registerNotificationSubscriber,
  unregisterNotificationSubscriber,
  type SubscriberCallResult,
} from "./core/notifications-subscribers.js";
import { randomUUID } from "node:crypto";
import {
  boardActorOrigin,
  IDENTITY_NOTICE_CODE,
  resolveAgentIdentity,
  resolveBoardActor,
} from "./core/agent-identity.js";
import { createStreamAdapter } from "./core/agents/stream-adapter.js";
import { findProjectDir } from "./pi-extension/real-deps.js";
import {
  nextStoredStream,
  persistStream,
  resolveStreamEnabled,
} from "./core/agent-stream-setting.js";
import { createNotificationCoalescer } from "./core/notifications-coalesce.js";
import {
  NOTIFICATIONS_DEDUPE_WINDOW,
  isCursorExpired,
  isTerminalNotificationFailure,
  retryDelayMs,
} from "./core/notifications-retry.js";
import {
  attentionClaimAlert,
  ATTENTION_NOTICE_CODE,
} from "./core/attention.js";
import { resolveListLimit } from "./core/task-listing.js";
import { DEFAULT_LIST_LIMIT } from "@vibeflow-tools/api-core";
import { readConfig, writeConfig, getCurrentBranch } from "./core/config.js";
import {
  addAgent,
  findAgentById,
  findAgentByName,
  getOrchestrator,
  listAgents,
  promoteAgent,
  readBoardBrief,
  removeAgent,
  setBoardBrief,
  clearBoardBrief,
  updateAgent,
  BoardBriefError,
} from "./core/agents/registry.js";
import { unassignAgentTickets } from "./core/agents/assignments.js";
import {
  UNKNOWN_HARNESS_VERSION,
  harnessVersionDrift,
  harnessVersionLabel,
  resolveHarnessVersion,
} from "./core/agents/harness-version.js";
import { resolveBoardPointer } from "./core/agents/board-pointer.js";
import { resolveRunInputMode, startAgentRun } from "./core/agents/run.js";
import { registerAttach, attachRegistrationName } from "./core/agents/register-attach.js";
import {
  ensureAgentWorktree,
  removeAgentWorktree,
  worktreeLine,
  type WorktreeReady,
} from "./core/agents/worktree.js";
import { checkDecomposedChild } from "./core/agents/decompose.js";
import { delegateTask } from "./core/operations.js";
import { resolveLivePresence } from "./core/agents/presence.js";
import { resolveAgentRoster } from "./core/agents/roster.js";
import {
  agentRefusalCode,
  agentRefusalHint,
} from "./core/agents/refusal-hint.js";
import {
  agentModelFromSettings,
  resolveFrontDoor,
  serializeAgentRow,
} from "@vibeflow-tools/shared";
import {
  resolveProjectRoot,
  formatProjectRootAnnouncement,
  type ProjectRootResult,
} from "./core/project-root.js";
import { loadSettings } from "./core/settings.js";
import type { Task, TaskComment, TaskStatus } from "./core/types.js";
import { pickTaskFields } from "./core/operations/tasks.js";
import {
  aggregateChild,
  assembleReport,
  renderAggregate,
  type ChildAggregateRow,
} from "./core/aggregate-children.js";
import { TASK_STATUSES, TASK_TYPE_VALUES } from "./core/types.js";
import { getMode, resolveCommandAccess } from "./auth/mode.js";
import { runStdioMcp } from "./mcp/stdio.js";
import {
  resolveReadBackend,
  resolveReadPorts,
} from "./core/operation-context.js";
import * as operations from "./core/operations.js";
import {
  maybeSeedEmptyProject,
  resolveDemoRoot,
  seedDemoBoard,
} from "./core/demo-board.js";
import type { OperationContext } from "./core/operations.js";
import { emitAfterHook } from "./core/hooks/emit.js";
import {
  beginToolInvocation,
  finishToolInvocation,
  type ToolInvocationHandle,
  type ToolOutcome,
} from "./core/hooks/invocation.js";
import type {
  ClaimNextTaskInputType,
  ListTasksInputType,
} from "@vibeflow-tools/api-core";
import {
  collectBlockedCandidates,
  collectStrandedCandidates,
} from "./core/claim-eligibility.js";
import {
  localListJsonPayload,
  remoteListJsonPayload,
  localGetJsonPayload,
  operationRefusalEnvelope,
  refusalExitCode,
} from "./cli/renderers/task-reads.js";
import {
  taskRelations,
  formatRelationsSummary,
  formatSaasDetailRelations,
  hasSaasDetailRelations,
  buildSetParentLinks,
  buildAddLinks,
  buildRemoveLinks,
} from "./core/task-links.js";
import { getGitUser } from "./core/git-user.js";
import { formatCommitTag } from "./core/commit-tag.js";
import { login, maybeRefreshSettings } from "./auth/login.js";
import { resolveProjectAuth } from "./auth/project-auth.js";
import { readExtensionLock } from "./pi-extension/lock.js";
import { getApiUrl, surfacePath } from "./core/api-url.js";
import { logout } from "./auth/logout.js";
import { push } from "./commands/push.js";
import { pull } from "./commands/pull.js";
import { changelogText, readChangelogContent } from "./core/changelog.js";
import { clearAuthState, listAuthStateFiles } from "./commands/auth.js";
import { runVerify } from "./commands/verify.js";
import { runVerifyTool, VERIFY_TOOLS } from "./commands/verify-tools.js";
import {
  fetchSaasTasks,
  fetchSaasTask,
  fetchSaasTaskDetail,
  updateSaasTask,
  addSaasComment,
  createSaasTask,
  resolveSaasTaskId,
  toCliStatus,
  type SaasComment,
  type SaasTask,
} from "./saas/client.js";
import { saasFailure, saasReadErrorMessage } from "./saas/failure.js";
// Generic contract (ticket 431ee1c0): maps the CONFIRMED online record
// onto the local Task shape for after-hook `task` snapshots.
import { toLocalTask } from "./core/remote-task-store.js";
import { readProjectPointer } from "./auth/project-pointer.js";
import {
  onlineBackendFields,
  onlineModeTag,
} from "./core/backend-signal.js";
import { readFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve, join, basename, relative } from "node:path";
import { homedir } from "node:os";
import chalk from "chalk";
import { capture, flushTelemetry } from "./telemetry.js";
import { ExitCode } from "./core/exit-codes.js";
import { CLI_VERSION } from "./version.js";
import { findTarget, getTargets, plannedMessage } from "./core/setup/targets.js";

// Injected at build time by tsup; undefined in raw TypeScript runs.
declare const __VIBEFLOW_CLI_VERSION__: string | undefined;

/** Compares semver strings; returns true if `latest` is strictly newer than `current`. */
function isNewerVersion(latest: string, current: string): boolean {
  const parts = (v: string) =>
    v
      .replace(/[^0-9.]/g, "")
      .split(".")
      .map(Number);
  const [la = 0, lb = 0, lc = 0] = parts(latest);
  const [ca = 0, cb = 0, cc = 0] = parts(current);
  if (la !== ca) return la > ca;
  if (lb !== cb) return lb > cb;
  return lc > cc;
}

/** Guards the inline changelog so it prints at most once per process. */
let updateChangelogShown = false;

/**
 * Prints the latest CHANGELOG.md section below the update notice.
 * Silently tolerates a missing or unparseable changelog — the update notice
 * must never break because of it.
 */
function printUpdateChangelog(): void {
  if (updateChangelogShown) return;
  updateChangelogShown = true;
  try {
    const text = changelogText(readChangelogContent() ?? "");
    if (text) {
      console.log(text);
      console.log();
    }
  } catch {
    /* ignore — same never-throws contract as the update check */
  }
}

/**
 * Non-blocking npm update check. Fires an HTTPS request to the npm registry
 * and prints a visible notice when a newer version is available.
 * Never throws; all errors are silently swallowed.
 *
 * When `showChangelog` is true (default) the latest changelog section is
 * printed below the notice; pass false (via `--no-changelog`) to suppress it.
 */
function checkForUpdates(showChangelog = true): void {
  const current =
    typeof __VIBEFLOW_CLI_VERSION__ === "undefined"
      ? null
      : __VIBEFLOW_CLI_VERSION__;
  if (!current) return;
  const pkgName = "@vibeflow-tools/cli";
  import("node:https")
    .then(({ default: https }) => {
      const req = https.get(
        `https://registry.npmjs.org/${encodeURIComponent(pkgName)}/latest`,
        { timeout: 5000 },
        (res) => {
          let body = "";
          res.on("data", (chunk: Buffer) => {
            body += chunk.toString();
          });
          res.on("end", () => {
            try {
              const { version: latest } = JSON.parse(body) as {
                version?: string;
              };
              if (latest && isNewerVersion(latest, current)) {
                console.log();
                console.log(
                  chalk.bgYellow.black.bold(
                    ` ↑ Update available: ${current} → ${latest} `,
                  ),
                );
                console.log(
                  chalk.dim("  Run: ") +
                    chalk.cyan(`npm install -g ${pkgName}@${latest}`) +
                    chalk.dim(" to update"),
                );
                console.log();
                if (showChangelog) printUpdateChangelog();
              }
            } catch {
              /* ignore parse errors */
            }
          });
        },
      );
      req.on("error", () => {
        /* ignore network errors */
      });
      req.on("timeout", () => {
        req.destroy();
      });
    })
    .catch(() => {
      /* ignore */
    });
}

// Background: refresh SaaS settings if stale (fire-and-forget, non-blocking).
// Skipped when the module is imported for commander-tree introspection
// (VIBEFLOW_CLI_SKIP_REFRESH=1), so importing never triggers a fetch.
// Ticket d5178789: pass the invocation root so the 5-minute debounce
// spans CLI processes via the project-local state dir (one tiny request
// per window per project, zero in-window). A future resolved-command hook
// can pass the command's target project instead of cwd.
if (process.env.VIBEFLOW_CLI_SKIP_REFRESH !== "1") void maybeRefreshSettings(Date.now(), process.cwd());

const STATUS_COLORS: Record<string, (s: string) => string> = {
  backlog: chalk.gray,
  todo: chalk.yellow,
  "in-progress": chalk.blue,
  review: chalk.magenta,
  done: chalk.green,
};

// Display vocabulary for task types: the documented store values (see
// TASK_TYPE_VALUES in core/types.ts). The store keeps ANY non-empty label
// (a user-written `Chore` round-trips through push/pull byte-identical);
// display still shows only the documented values and omits the rest — a
// display choice, never a record rewrite.
const VALID_TASK_TYPES = new Set<string>(TASK_TYPE_VALUES);

/** All valid task status values — single source from core/types.ts. */
const VALID_STATUSES = TASK_STATUSES;

/**
 * Coarse status-transition properties for the `command_run` event emitted by
 * `tasks --edit`. `from_status` is the target task's status before the edit;
 * `to_status` the status it is being moved to (the current status when the
 * edit passes no valid `--set-status`, so a content-only edit shows as a
 * self-pair). Both values are enum-bounded — `from_status` because listTasks
 * normalizes status to TASK_STATUSES, `to_status` by the VALID_STATUSES check
 * — and carry no task id, title, or path: the analytics payload stays tiny
 * and PII-free.
 *
 * Omitted entirely when the target task cannot be resolved locally (unknown
 * id, or an online-mode task with no local file), so a failed edit never
 * fabricates a transition.
 */
function editStatusTelemetryProps(
  projectDir: string,
  edit: string | boolean | undefined,
  setStatus: string | undefined,
): Record<string, string> {
  if (typeof edit !== "string") return {};
  // ONE id rule: exact id wins, else a UNIQUE prefix — an ambiguous or
  // unknown value resolves to nothing and the event is omitted, exactly
  // like the --edit write path refuses it (never a silent first-match).
  const allTasks = listTasks(projectDir);
  const resolved = resolveSaasTaskId(
    allTasks.map((t) => ({ id: t.id, title: t.title })),
    edit,
  );
  if (!resolved.ok) return {};
  const task = allTasks.find((t) => t.id === resolved.id);
  if (!task) return {};
  const toStatus =
    setStatus !== undefined &&
    VALID_STATUSES.includes(setStatus as (typeof VALID_STATUSES)[number])
      ? setStatus
      : task.status;
  return { from_status: task.status, to_status: toStatus };
}

/** Ascending comparator for objects with a `createdAt` ISO string field. */
const sortByCreatedAt = <T extends { createdAt: string }>(a: T, b: T): number =>
  new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();

/** Returns the status count summary line (e.g. "Total: 10 | Backlog: 2 | Todo: 3 | ..."). */
function formatStatusSummary(tasks: { status: string }[]): string {
  const count = (s: string) => tasks.filter((t) => t.status === s).length;
  return `  Total: ${tasks.length} | Backlog: ${count("backlog")} | Todo: ${count("todo")} | In Progress: ${count("in-progress")} | Review: ${count("review")} | Done: ${count("done")}`;
}

/** Normalize task type: invalid or legacy values fall back to the generic "Task" type. */
function normalizeTaskType(
  type: string | undefined | null,
): string | undefined {
  if (!type) return undefined;
  // Match case-insensitively
  for (const valid of VALID_TASK_TYPES) {
    if (valid.toLowerCase() === type.toLowerCase()) return valid;
  }
  // Unknown type (e.g. '[object Object]', legacy strings) → null (omitted from display)
  return undefined;
}

// getPriorityRank is imported from core/types.ts (single source)
// Status ranking for listings lives in core/task-listing.ts (the ONE
// shared listing model) — no second copy here.

// tryAutoPush lives in `core/operations/git.ts` (the explicit-commit
// operation owns the push effect); the post-review auto-commit path below
// shares it via the operations barrel — one implementation, two callers.

function printAgentInstructions(opts: {
  hasResearchTasks: boolean;
  hasBugTasks?: boolean;
  autoCommit?: boolean;
  autoPush?: boolean;
  autoComment?: boolean;
  createBranch?: boolean;
  requireVerifyBeforeReview?: boolean;
}) {
  const text = renderAgentInstructions(opts);
  for (const line of text.split("\n")) {
    if (line.startsWith("Agent instructions")) {
      console.log(chalk.bold(line));
    } else if (line.startsWith("    ⚠")) {
      console.log(chalk.yellow(line));
    } else if (line.startsWith("  CRITICAL:")) {
      console.log(chalk.red(line));
    } else {
      console.log(chalk.dim(line));
    }
  }
}

/** Valid task type values for the --type filter. */
const VALID_FILTER_TYPES = [
  "Task",
  "Bug",
  "Feature",
  "Enhancement",
  "Research",
];

/** Returns next_actions hints for mutation commands based on the action performed. */
function getNextActions(
  action: "add" | "set-status:in-progress" | "set-status:review" | "commit",
  taskId?: string,
): string[] {
  switch (action) {
    case "add":
      return [
        "set status to in-progress before implementation",
        "add a description",
      ];
    case "set-status:in-progress":
      return [
        "implement the change",
        "run tests",
        `commit with vibeflow tasks --commit --task ${taskId} --message "..." -- <paths...>`,
        "set review status",
      ];
    case "set-status:review":
      return ["only humans mark done after reviewing"];
    case "commit":
      return [
        'set review status with vibeflow tasks --edit <id> --set-status review --comment "what changed and why"',
      ];
  }
}

/**
 * Splits the `-- <paths...>` pathspec off the raw argv for
 * `vibeflow tasks --commit`.
 *
 * Commander binds the first free operand to the command's optional `[dir]`
 * argument, so `tasks --commit ... -- a.txt b.txt` would set dir="a.txt" and
 * lose the first path. Everything after the `--` separator is removed from the
 * argv handed to commander and returned as the pathspec instead. Only the
 * `tasks --commit` form accepts a pathspec; every other `--` use is untouched.
 */
function splitCommitPathspec(argv: string[]): {
  argv: string[];
  paths: string[];
} {
  const sep = argv.indexOf("--");
  // argv[0..1] are node + script; argv[2] is the sub-command.
  if (sep === -1 || argv[2] !== "tasks") return { argv, paths: [] };
  const before = argv.slice(0, sep);
  if (!before.includes("--commit")) return { argv, paths: [] };
  return { argv: before, paths: argv.slice(sep + 1) };
}

const { argv: programArgv, paths: commitPathspec } = splitCommitPathspec(
  process.argv,
);

/** Picks only the specified fields from an object. If fields is empty, returns the object unchanged. */
function pickFields<T extends Record<string, unknown>>(
  obj: T,
  fields: string[],
): Partial<T> {
  if (fields.length === 0) return obj;
  const result: Record<string, unknown> = {};
  for (const f of fields) {
    if (f in obj) result[f] = obj[f];
  }
  return result as Partial<T>;
}

/** Prints the → Next: hint line for human-readable output. */
function printNextHint(actions: string[]): void {
  const hint = actions.slice(0, 3).join(", ");
  console.log(chalk.cyan(`  → Next: ${hint}`));
}

/** Trim and lowercase a filter string for case-insensitive comparison. */
const normalizeFilterValue = (value: string): string =>
  value.trim().toLowerCase();

/**
 * Structured output — the single writer for the `--json` envelope in both
 * directions, so consumers see exactly one convention:
 *   success → `{ok:true, …named payload}` on **stdout**;
 *   failure → `{ok:false, error:{code,message,retryable,suggestion}}` on
 *             **stderr** (stdout stays clean for piping); the caller sets the
 *             non-zero exit code.
 * Human mode: success is a no-op (callers print their own human text);
 * failure writes the chalk message + suggestion to stderr.
 */

/**
 * After-hook instruction transport for CLI renderers (Stage 1, ADR-0006).
 * `--json`: instructions ride the single success document as
 * `instructions: string[]` (absent when no hook ran — never a second
 * document, never stdout chatter). Human mode: dim stderr lines — stdout
 * stays clean for piping, mirroring the hook runner's own stderr rule.
 */
function hookInstructionsField(
  instructions: string[] | undefined,
): { instructions: string[] } | Record<string, never> {
  return instructions && instructions.length > 0 ? { instructions } : {};
}

/**
 * Stage 2 `--no-verify` (ticket wla7ci2wzbgaj5dqsrvh1j4o, ADR-0006):
 * commander maps the negated `--no-verify` flag onto `opts.verify`
 * (true unless passed), so the bypass reads `verify === false` — never
 * `opts.noVerify`, which commander never sets. Scope: local CLI + local
 * stdio MCP only.
 */
function isHookBypass(opts: { verify?: boolean }): boolean {
  return opts.verify === false;
}

function printHookInstructions(
  instructions: string[] | undefined,
  json: boolean | undefined,
): void {
  if (!instructions || instructions.length === 0 || json) return;
  for (const line of instructions)
    console.error(chalk.dim(`hook: ${line}`));
}

/**
 * Outcome a `toolAction` body reports (ADR-0007 §9): the invocation
 * target for the emit ctx, the null-activity halves when the body is
 * the owning site (reads/daemons), and the dry-run flag. Writes need
 * none of this — their operations emit per effect from `handle.scope`.
 */
export interface ToolActionOutcome extends ToolOutcome {
  projectDir: string;
  mode?: "local" | "saas";
  json?: boolean;
}

/**
 * Append the invocation's notification events (ticket ecba6126), projected
 * from the confirmed effects the operation recorded on the scope — the same
 * `HookActivity` + confirmed payload the after-hook narrates, so the event can
 * never describe a write the hooks did not see.
 *
 * Guards: no confirmed effect (reads, refused writes), no resolved project
 * (nothing to append to), a dry-run preview (nothing was written). Every
 * failure is swallowed — a notification is a side channel and must never fail
 * the task write it describes. Identity comes from
 * {@link notificationIdentity}: `actor` keeps the historical "agent" default,
 * `agent` is set only when `$VIBEFLOW_ACTOR` explicitly names this agent.
 */
function emitInvocationNotification(
  handle: ToolInvocationHandle,
  dryRun: boolean,
): void {
  const projectDir = handle.target?.projectDir;
  if (handle.confirmed.length === 0 || projectDir === undefined) return;
  if (dryRun) return;
  const identity = notificationIdentity();
  try {
    // One event per confirmed EFFECT: a single command can report two
    // (`--edit --set-status X --comment "…"`), and both are true.
    for (const effect of handle.confirmed) {
      appendConfirmedNotification(projectDir, effect, identity);
    }
  } catch {
    /* a notification must never fail a task write */
  }
}

/**
 * One wrapper for the hookable CLI actions (ADR-0007 §9): begins the
 * tool invocation, runs the body with the handle, then finishes — the
 * null-activity after hook fires here iff the invocation succeeded,
 * was not a dry-run, and emitted no activity (operations own their
 * per-effect emissions from `handle.scope`, so this never double-fires).
 * Refusals set the exit code before returning ⇒ `ok:false` ⇒ no hook.
 * Returned instructions print dim on stderr (human mode); `--json`
 * bodies merge them into their own envelope via an explicit early
 * `finishToolInvocation` before printing (the trailing call is then a
 * dedup no-op).
 */
function toolAction<T extends unknown[]>(
  tool: string,
  run: (handle: ToolInvocationHandle, ...args: T) => Promise<Partial<ToolActionOutcome> | void>,
): (...args: T) => Promise<void> {
  return async (...args) => {
    const handle = beginToolInvocation({ tool, surface: "cli" });
    const outcome: Partial<ToolActionOutcome> = (await run(handle, ...args)) ?? {};
    if (outcome.projectDir !== undefined) {
      handle.target = {
        projectDir: outcome.projectDir,
        mode: outcome.mode ?? "local",
      };
    }
    // Local notification event (ticket ecba6126), BEFORE the finish so the
    // wrapper is the one append site for every CLI mutation. Projected from
    // the confirmed effect the body recorded — never reported separately.
    emitInvocationNotification(handle, outcome.dryRun === true);
    // Refusals set the exit code before returning (void outcome) ⇒ not
    // ok. NB: read through a local — spelling the read as a strict
    // equality against the global trips the json-refusal guard's
    // assignment detector, so compare the local instead.
    const priorExit: unknown = process.exitCode;
    const ok = outcome.ok ?? (priorExit === undefined || priorExit === 0);
    const instructions = await finishToolInvocation(handle, {
      ok,
      ...(outcome.task !== undefined ? { task: outcome.task } : {}),
      ...(outcome.activityObject !== undefined
        ? { activityObject: outcome.activityObject }
        : {}),
      ...(outcome.dryRun !== undefined ? { dryRun: outcome.dryRun } : {}),
    });
    printHookInstructions(instructions, outcome.json);
  };
}
function outputEnvelope(
  opts:
    | {
        ok: true;
        payload: Record<string, unknown>;
        json?: boolean;
      }
    | {
        ok: false;
        code: string;
        message: string;
        retryable?: boolean;
        suggestion?: string;
        json?: boolean;
        /** After-hook instructions (Stage 1, ADR-0006) — partial effects only. */
        instructions?: string[];
        /**
         * Machine-readable refusal context (ticket dh4jdeta: the lease holder,
         * token and expiry a losing claimant is told). Same field the hosted
         * v0 error carries as `error.details`.
         */
        details?: Record<string, unknown>;
      },
): void {
  if (opts.ok) {
    if (opts.json) {
      process.stdout.write(
        JSON.stringify({ ok: true, ...opts.payload }, null, 2) + "\n",
      );
    }
    return;
  }
  if (opts.json) {
    // One structured failure channel: the instructions for a CONFIRMED
    // partial effect (update persisted, comment failed) ride the same
    // single document — never a second doc, never stdout (stderr here).
    const envelope = {
      ok: false,
      error: {
        code: opts.code,
        message: opts.message,
        retryable: opts.retryable ?? false,
        ...(opts.suggestion ? { suggestion: opts.suggestion } : {}),
        ...(opts.details ? { details: opts.details } : {}),
      },
      ...(opts.instructions && opts.instructions.length > 0
        ? { instructions: opts.instructions }
        : {}),
    };
    process.stderr.write(JSON.stringify(envelope) + "\n");
  } else {
    process.stderr.write(chalk.red(`✗ ${opts.message}\n`));
    if (opts.suggestion) {
      process.stderr.write(chalk.dim(`  ${opts.suggestion}\n`));
    }
  }
}

/**
 * The `--json` answer for `--next` when there is nothing to hand out — an
 * empty board, or a valid filter that matched no todo task. Both are the SAME
 * situation and deliberately share one payload, so a consumer never has to
 * know which filters it passed.
 *
 * It mirrors a successful claim key for key: `{ok:true, task, next_actions}`.
 * `task: null` is the branch — a claimed task is always an object, so
 * `task === null` answers "did I get a task?" without parsing prose.
 * `next_actions` is `[]` because there is no task to hint about.
 *
 * This is a SUCCESS (exit 0, stdout, `ok:true`), not a refusal: "no work
 * available" is not an error, and it is the same answer on the MCP surface
 * (`claim_next_task` returns a null payload rather than a failure).
 */
function outputNothingToClaim(json: boolean | undefined): void {
  if (!json) return;
  outputEnvelope({
    ok: true,
    json: true,
    payload: { task: null, next_actions: [] },
  });
}

/**
 * A note about work that DID land, attached to an `ok:true` payload.
 *
 * A refusal is for "nothing happened" (`ok:false`, non-zero exit); a notice is
 * for "the task data was saved but a follow-on step did not complete" — the
 * exit code stays 0 so a consumer does not retry an edit that already applied.
 */
interface PartialSuccessNotice {
  code: string;
  message: string;
}

/**
 * Partial-success notes for a success payload, always as the `notices` ARRAY;
 * a clean run carries no key at all, so a consumer that only knows `ok` and
 * the named payload keeps working.
 *
 * The name is deliberately NOT `warning`. `warning` is the online board's own
 * passthrough field — a bare STRING chosen by the server — and one key must
 * never mean both an object and a string. `notices` is the local, structured,
 * always-an-array field this CLI owns.
 */
function noticeFields(
  notices: PartialSuccessNotice[],
): Record<string, unknown> {
  return notices.length === 0 ? {} : { notices };
}

/** True when `abs` is an existing directory — never throws. */
function isDirectorySafe(abs: string): boolean {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

/** True when `author` matches the user filter (case-insensitive). */
function matchesUserFilter(
  author: string | null | undefined,
  filter: string,
): boolean {
  const normalizedFilter = normalizeFilterValue(filter);
  if (!normalizedFilter) return true;
  return normalizeFilterValue(author ?? "") === normalizedFilter;
}

/** Returns sorted unique list of non-empty author strings from a task array. */
function collectAvailableUsers<T extends { author?: string | null }>(
  tasks: T[],
): string[] {
  return [
    ...new Set(
      tasks.map((t) => t.author?.trim()).filter((a): a is string => Boolean(a)),
    ),
  ].sort((a, b) => a.localeCompare(b));
}

/** Validates --type filter value; logs error and sets exitCode if invalid. Returns true if valid. */
function validateTypeFilter(typeFilter: string, json = false): boolean {
  if (
    VALID_FILTER_TYPES.map((t) => t.toLowerCase()).includes(
      typeFilter.toLowerCase(),
    )
  )
    return true;
  if (json) {
    outputEnvelope({
      ok: false,
      code: "E_USAGE",
      message: `Invalid type filter: "${typeFilter}"`,
      suggestion: `Available types: ${VALID_FILTER_TYPES.join(" | ")} — Type filter is exact (example: --type Bug)`,
      json,
    });
  } else {
    console.log(chalk.red(`✗ Invalid type filter: "${typeFilter}"`));
    console.log(
      chalk.yellow(`  Available types: ${VALID_FILTER_TYPES.join(" | ")}`),
    );
    console.log(chalk.dim("  Type filter is exact (example: --type Bug)"));
  }
  process.exitCode = ExitCode.USAGE;
  return false;
}

/**
 * Mirrors the check zod's `z.string().url()` performs on a task's `url`
 * (trim, then a `new URL()` that must not throw) — the same rule
 * CreateTaskInput applies, so the CLI cannot store a url the MCP surface
 * would refuse. `new URL` throwing is the only failure mode, hence the
 * try/catch rather than a regex that would drift from the parser.
 */
function isParsableUrl(value: string): boolean {
  try {
    new URL(value.trim());
    return true;
  } catch {
    return false;
  }
}

// `verify --timeout` bounds, mirroring `VerifyTaskInput.timeoutMs` in
// core/operations.ts (`z.number().min(1000).max(300000).default(60000)`).
// Same unit (milliseconds), same range, same default — the two surfaces must
// not disagree about what a given number means, so these are the CLI copy of
// the MCP field's rule, not a second rule.
const VERIFY_TIMEOUT_MIN_MS = 1_000;
const VERIFY_TIMEOUT_MAX_MS = 300_000;
const VERIFY_TIMEOUT_DEFAULT_MS = 60_000;

/**
 * Parses `vibeflow verify --timeout <ms>`. Anything that is not a whole number
 * of milliseconds inside the range the MCP field accepts is refused with the
 * same E_USAGE envelope + suggestion every other bad flag value uses, before
 * any work starts. `undefined` means "already refused".
 */
function parseVerifyTimeout(
  value: string | undefined,
  json = false,
): number | undefined {
  if (value === undefined) return VERIFY_TIMEOUT_DEFAULT_MS;
  const ms = Number(value.trim());
  if (
    !Number.isInteger(ms) ||
    ms < VERIFY_TIMEOUT_MIN_MS ||
    ms > VERIFY_TIMEOUT_MAX_MS
  ) {
    outputEnvelope({
      ok: false,
      code: "E_USAGE",
      message: `Invalid --timeout: "${value}"`,
      suggestion: `--timeout is whole milliseconds between ${VERIFY_TIMEOUT_MIN_MS} and ${VERIFY_TIMEOUT_MAX_MS} (example: vibeflow verify <task-id> --timeout 90000)`,
      json,
    });
    process.exitCode = ExitCode.USAGE;
    return undefined;
  }
  return ms;
}

/**
 * Parses `vibeflow verify --min-pixel-delta <n>`. A whole number of 255ths
 * inside 0-255; anything else is refused with the same E_USAGE envelope +
 * suggestion every other bad flag value uses, before any work starts.
 * `undefined` means "already refused".
 */
function parseMinPixelDelta(
  value: string | undefined,
  json = false,
): number | undefined {
  if (value === undefined) return 0;
  const n = Number(value.trim());
  if (!Number.isInteger(n) || n < 0 || n > 255) {
    outputEnvelope({
      ok: false,
      code: "E_USAGE",
      message: `Invalid --min-pixel-delta: "${value}"`,
      suggestion: `--min-pixel-delta is a whole number between 0 and 255 (example: vibeflow verify <task-id> --pixels --min-pixel-delta 40)`,
      json,
    });
    process.exitCode = ExitCode.USAGE;
    return undefined;
  }
  return n;
}

/** Validates --user filter value; logs error and sets exitCode if invalid. Returns true if valid. */
function validateUserFilter<T extends { author?: string | null }>(
  userFilter: string,
  tasks: T[],
  json = false,
): boolean {
  const availableUsers = collectAvailableUsers(tasks);
  if (availableUsers.length === 0) {
    if (json) {
      outputEnvelope({
        ok: false,
        code: "E_USAGE",
        message:
          "Cannot filter by user: no task authors are available on this board.",
        json,
      });
    } else {
      console.log(
        chalk.red(
          `✗ Cannot filter by user: no task authors are available on this board.`,
        ),
      );
    }
    process.exitCode = ExitCode.USAGE;
    return false;
  }
  if (availableUsers.some((author) => matchesUserFilter(author, userFilter)))
    return true;
  if (json) {
    outputEnvelope({
      ok: false,
      code: "E_USAGE",
      message: `User not found: "${userFilter}"`,
      suggestion: `Available users: ${availableUsers.join(" | ")} — User filter is exact email match (case-insensitive).`,
      json,
    });
  } else {
    console.log(chalk.red(`✗ User not found: "${userFilter}"`));
    console.log(
      chalk.yellow(`  Available users: ${availableUsers.join(" | ")}`),
    );
    console.log(
      chalk.dim("  User filter is exact email match (case-insensitive)."),
    );
  }
  process.exitCode = ExitCode.USAGE;
  return false;
}

/** Prints a single task's details in the agent-readable list format. */
function printTaskDetails(
  task: ReturnType<typeof listTasksWithPaths>[number],
  agent: ReturnType<typeof formatTaskForAgent>,
  idx: number,
  port: number,
  projectDir: string,
  allTasks: Task[] = [],
): void {
  const colorFn = STATUS_COLORS[task.status] ?? chalk.white;
  console.log(
    `  ${chalk.dim(`${idx + 1}.`)} ${colorFn(`[${agent.status}]`)} ${agent.title}`,
  );
  console.log(chalk.dim(`    id:       ${agent.id}`));
  console.log(chalk.dim(`    file:     ${task.filePath}`));
  if (agent.file)
    console.log(
      chalk.dim(
        `    source:   ${agent.file}${agent.line == null ? "" : `:${agent.line}`}${agent.col == null ? "" : `:${agent.col}`}`,
      ),
    );
  if (agent.component)
    console.log(chalk.dim(`    component: ${agent.component}`));
  console.log(chalk.dim(`    selector: ${agent.selector}`));
  if (task.cssSelector)
    console.log(chalk.dim(`    css:      ${task.cssSelector}`));
  if (agent.url) console.log(chalk.dim(`    url:      ${agent.url}`));
  if (task.screenshot)
    console.log(
      chalk.dim(
        `    screenshot: http://localhost:${port}/screenshots/${task.screenshot}`,
      ),
    );
  if (task.commits && task.commits.length > 0) {
    if (task.commits.length === 1) {
      console.log(chalk.dim(`    commit:   ${task.commits[0].sha}`));
    } else {
      console.log(chalk.dim(`    commits (${task.commits.length}):`));
      for (const c of task.commits) {
        console.log(
          chalk.dim(
            `      ${c.sha.slice(0, 8)}  ${c.timestamp}  ${c.message.slice(0, 60)}`,
          ),
        );
      }
    }
  }
  if (task.branchName)
    console.log(chalk.dim(`    branch:   ${task.branchName}`));
  console.log(chalk.dim(`    created:  ${agent.created}`));
  if (agent.type) console.log(chalk.dim(`    type:     ${agent.type}`));
  if (agent.priority) console.log(chalk.dim(`    priority: ${agent.priority}`));
  // Derived relations (parent / children / other links)
  if (allTasks.length > 0) {
    const view = taskRelations(allTasks, task.id);
    const relLines = formatRelationsSummary(view);
    for (const line of relLines) console.log(chalk.dim(`    ${line}`));
  }
  if (agent.description) {
    console.log(chalk.dim(`    description:`));
    for (const line of agent.description.split("\n"))
      console.log(chalk.dim(`      ${line}`));
  }
  if (agent.structuredComments && agent.structuredComments.length > 0) {
    console.log(
      chalk.dim(`    comments (${agent.structuredComments.length}):`),
    );
    for (const c of agent.structuredComments) {
      const edited = c.updatedAt ? ` (edited ${c.updatedAt})` : "";
      console.log(
        chalk.dim(`      [${c.author ?? "agent"}] ${c.createdAt}${edited}`),
      );
      for (const line of c.text.split("\n"))
        console.log(chalk.dim(`        ${line}`));
    }
  }
  if (agent.linkedFiles && agent.linkedFiles.length > 0) {
    console.log(chalk.dim(`    linked files (${agent.linkedFiles.length}):`));
    for (const f of agent.linkedFiles) {
      const absPath =
        f.linkedPath ?? join(projectDir, ".vibeflow", "files", task.id, f.name);
      console.log(chalk.dim(`      - ${f.name}  ${f.url}`));
      // Inline content for text/markdown files so agents have full context immediately.
      if (
        /\.(md|txt)$/i.test(f.name) &&
        f.size < 100_000 &&
        existsSync(absPath)
      ) {
        try {
          const content = readFileSync(absPath, "utf-8");
          console.log(chalk.dim(`        ┌── content ──`));
          for (const line of content.split("\n"))
            console.log(chalk.dim(`        │  ${line}`));
          console.log(chalk.dim(`        └─────────────`));
        } catch {
          /* file not readable — URL shown above */
        }
      }
    }
  }
  console.log();
}

export function createProgram(): Command {
  const program = new Command();

program
  .name("vibeflow")
  .description(
    "Vibeflow — CLI tool for frontend prototyping with LLM assistance",
  )
  .version(
    typeof __VIBEFLOW_CLI_VERSION__ === "undefined"
      ? "0.0.0"
      : __VIBEFLOW_CLI_VERSION__,
  );

program.addHelpText(
  "after",
  `
${"─".repeat(60)}
For coding agents — quick reference:

  vibeflow tasks                       List all tasks
  vibeflow tasks --status todo         Filter to open tasks
  vibeflow tasks --tag <tag>           Filter by tag (repeatable for AND)
  vibeflow tasks --search <text>       Fuzzy search title/description/comments/tags
  vibeflow tasks --get <id>            Full task details
  vibeflow tasks --next                Pick highest-priority todo task (auto-claims)
  vibeflow tasks --edit <id> --set-status in-progress
  vibeflow serve [target]              Start local server / prototype viewer
  vibeflow kanban                      Open the Kanban board in browser
  vibeflow demo                        Populated demo board — no project, no account
  vibeflow changelog [--all]           Show the changelog (latest version / all versions)
  vibeflow openapi [--yaml]            Print the bundled OpenAPI spec (no server needed)

Task statuses: backlog | todo | in-progress | review | done

Typical implement workflow:
  1. vibeflow tasks --status todo
  2. vibeflow tasks --edit <id> --set-status in-progress   # claim first
  3. vibeflow tasks --get <id>                             # read full details
  4. <implement the change>
  5. git add <changed files>
  6. vibeflow tasks --edit <id> --set-status review \\
       --commit-message "feat: ..." --comment "what changed and why"

File attachments:
  You can attach .md reports and other files to any task.
  Files are stored in .vibeflow/ and visible in the Kanban Files tab.
  Attach via the CLI (any task type, status is unchanged):
    vibeflow tasks --attach ./plan.md --task <id> [--move]
  Upload via the API:
    POST /api/tasks/<id>/files/<filename>
    Content-Type: application/octet-stream
    <file binary body>
  List:   GET  /api/tasks/<id>/files
  Delete: DELETE /api/tasks/<id>/files/<filename>
`,
);

/**
 * Reports a CLI-boundary project-root refusal (W1): the message on stderr and
 * `ExitCode.USAGE`, before anything is created. Every refusal names `--project`.
 */
function reportProjectRootFailure(
  failure: Extract<ProjectRootResult, { ok: false }>,
): void {
  console.error(chalk.red(`✗ ${failure.message}`));
  console.error(chalk.yellow(`  ${failure.suggestion}`));
  process.exitCode = ExitCode.USAGE;
}

/** Announces the resolved absolute root on stdout before anything is written. */
function announceProjectRoot(root: Extract<ProjectRootResult, { ok: true }>): void {
  console.log(chalk.green(formatProjectRootAnnouncement(root)));
}

program
  .command("serve")
  .description(
    "Serve HTML prototype(s) with live overlay, or start API-only task server for existing apps",
  )
  .argument("[target]", "HTML file or directory of HTML files")
  .option("-p, --port <port>", "Port number", "3700")
  .option(
    "--host <host>",
    "Bind hostname (default: localhost; use 0.0.0.0 for LAN sharing)",
  )
  .option("--no-open", "Do not open browser automatically")
  .option(
    "--dev",
    "Kanban dev mode: serve the on-disk bundle as a no-store asset + live-reload on rebuild (requires the tsup watch build running alongside; production default is the inlined bundle)",
  )
  .option(
    "--project <dir>",
    "Project root for the task store and MCP server (ignored when an HTML target is given)",
  )
  .action(
    toolAction(
      "serve",
      async (
        handle,
        target: string | undefined,
        opts: { port: string; open: boolean; host?: string; project?: string; dev?: boolean },
      ) => {
      // Coarse mode breakdown: API-only task server (no target — what MCP /
      // script-tag-injection workflows run) vs prototype viewer (an HTML target
      // was given). Only the mode is reported — the target path itself must
      // never reach analytics.
      capture("command_run", {
        surface: "cli",
        command: "serve",
        subcommand: target === undefined ? "api" : "prototype",
      });
      await flushTelemetry();
      // API-only mode (MCP root): resolve + validate at the CLI boundary and
      // announce the absolute root before serve() creates anything.
      let projectDir: string | undefined;
      if (target === undefined) {
        const root = resolveProjectRoot(opts.project, { mode: "http" });
        if (!root.ok) {
          reportProjectRootFailure(root);
          return;
        }
        announceProjectRoot(root);
        projectDir = root.projectDir;
      }
      // Startup decisions run in the shared `startServer` operation
      // (core/operations/server.ts); this renderer keeps flag parsing, root
      // resolution/announcement, and the exit code, and prints nothing on
      // success (serve() owns all startup output and browser opening).
      const serveOpCtx: OperationContext = {
        projectDir: projectDir ?? resolve("."),
        mode: "local",
        hookScope: handle.scope,
      };
      handle.target = { projectDir: serveOpCtx.projectDir, mode: "local" };
      const serveResult = await operations.startServer(serveOpCtx, {
        // The statically imported `serve()` — also what the CLI-level
        // `vi.mock(".../server/server.js")` seam replaces in tests.
        serve,
        ...(target === undefined ? {} : { target }),
        port: parseInt(opts.port, 10),
        ...(opts.host === undefined ? {} : { host: opts.host }),
        open: opts.open,
        ...(projectDir === undefined ? {} : { projectDir }),
        // Ticket 7e85c338: explicit opt-in only — never default.
        ...(opts.dev === true ? { dev: true as const } : {}),
      });
      if (!serveResult.ok) {
        process.stderr.write(chalk.red(`✗ ${serveResult.error.message}\n`));
        if (serveResult.error.suggestion) {
          process.stderr.write(chalk.dim(`  ${serveResult.error.suggestion}\n`));
        }
        process.exitCode = ExitCode.GENERAL;
        return;
      }
      },
    ),
  );

program
  .command("kanban")
  .description(
    "Start the Vibeflow server and open the live Kanban board in the browser",
  )
  .argument(
    "[dir]",
    "Project root directory (default: $VIBEFLOW_PROJECT_DIR when set, else cwd)",
  )
  .option("-p, --port <port>", "Port number", "3700")
  .option(
    "--host <host>",
    "Bind hostname (default: localhost; use 0.0.0.0 for LAN sharing)",
  )
  .option("--no-open", "Do not open browser automatically")
    .option("--no-changelog", "Do not show the changelog with the update notice")
    .option(
      "--dev",
      "Kanban dev mode: serve the on-disk bundle as a no-store asset + live-reload on rebuild (requires the tsup watch build running alongside; production default is the inlined bundle)",
    )
    .option(
    "--project <dir>",
    "Project root directory (overrides the [dir] positional argument)",
  )
  .action(
    toolAction(
      "kanban",
      async (
        handle,
        dir: string | undefined,
        opts: {
          port: string;
          host?: string;
          open: boolean;
          changelog: boolean;
          project?: string;
          dev?: boolean;
        },
      ) => {
      capture("command_run", { surface: "cli", command: "kanban" });
      await flushTelemetry();
      // Explicit --project / positional wins; $VIBEFLOW_PROJECT_DIR fills
      // the default inside resolveProjectRoot (b5f90a1e scratch-store boot).
      let root = resolveProjectRoot(opts.project ?? dir, { mode: "http" });
      if (!root.ok) {
        // Owner order 2026-11-21 (ticket e5176b6c): a human who runs `kanban`
        // in a folder that is not a project yet gets a project — not a refusal.
        // The guard stays for programmatic/hidden callers; here the human asked
        // for the board explicitly, so we create the store and say so loudly
        // rather than dropping one silently.
        if (root.code === "PROJECT_ROOT_NOT_A_PROJECT") {
          const target = resolve(opts.project ?? dir ?? process.cwd());
          mkdirSync(join(target, ".vibeflow"), { recursive: true });
          root = { ok: true, projectDir: target, name: basename(target), branch: null };
          console.log(
            chalk.yellow(`• ${target} was not a Vibeflow project yet — created .vibeflow/ here.`),
          );
        } else {
          reportProjectRootFailure(root);
          return;
        }
      }
      announceProjectRoot(root);
      // First-run sample data (ticket e5176b6c): only a store that is EMPTY and
      // has never been seeded gets the demo cards; the marker decides, so
      // deleting them does not resurrect them. One line, no prompt.
      {
        const seeded = maybeSeedEmptyProject(root.projectDir);
        if (seeded.seeded) {
          console.log(
            chalk.dim(
              `  Seeded ${seeded.count} example tasks — delete them as you go; this happens once per project.`,
            ),
          );
        }
      }
      // Startup decisions run in the shared `startKanban` operation
      // (core/operations/kanban.ts); this renderer keeps flag parsing, root
      // resolution/announcement, browser opening (`--no-open`), the
      // changelog chrome and the exit code. `quiet: false` + `noCtrlCHint`
      // keep the exact serve-banner bytes below (the singleton defaults to
      // quiet, which is what the MCP path needs — stdout is the JSON-RPC
      // channel there).
      const kanbanOpCtx: OperationContext = {
        projectDir: root.projectDir,
        mode: "local",
        hookScope: handle.scope,
      };
      handle.target = { projectDir: root.projectDir, mode: "local" };
      const kanbanResult = await operations.startKanban(kanbanOpCtx, {
        port: parseInt(opts.port, 10),
        ...(opts.host === undefined ? {} : { host: opts.host }),
        // Ticket 7e85c338: explicit opt-in only — never default.
        ...(opts.dev === true ? { dev: true as const } : {}),
        quiet: false,
        noCtrlCHint: true,
        dryRun: false as const,
      });
      if (!kanbanResult.ok) {
        process.stderr.write(chalk.red(`✗ ${kanbanResult.error.message}\n`));
        if (kanbanResult.error.suggestion) {
          process.stderr.write(chalk.dim(`  ${kanbanResult.error.suggestion}\n`));
        }
        process.exitCode = ExitCode.GENERAL;
        return;
      }
      const { url, localUrl } = kanbanResult.data as {
        url: string;
        localUrl: string | null;
      };
      const kanbanUrl = url + "/kanban";
      // The ready block + agent prompt come from the ONE guide builder
      // (server/startup-guide.ts) — the same lines `start_kanban` returns.
      printGuideLines(
        buildKanbanReadyLines(
          buildIntegrationGuide({ url, localUrl }),
        ),
      );
      if (opts.open) {
        import("open")
          .then((mod) => mod.default(kanbanUrl))
          .catch(() => {
            console.log(chalk.dim("  Visit: ") + chalk.cyan(kanbanUrl));
          });
      }
      // Non-blocking update check — runs after all startup output is shown.
      void checkForUpdates(opts.changelog !== false);
      },
    ),
  );

// ── demo ────────────────────────────────────────────────────────────────
// Ticket ec65a901 (owner order 2026-11-21): the demo board must exist
// LOCALLY, not only for a fresh hosted account. Deliberately does NOT resolve
// a project root — the whole point is that it runs anywhere (a bare
// /home/zorcec/workspace with no .git and no .vibeflow) and seeds a store at
// ~/.vibeflow-demo instead. See core/demo-board.ts for the safety decisions.
program
  .command("demo")
  .description(
    "Boot a populated demo board — no project, no account, no .git needed",
  )
  .option("-p, --port <port>", "Port number", "3701")
  .option(
    "--host <host>",
    "Bind hostname (default: localhost; use 0.0.0.0 for LAN sharing)",
  )
  .option("--no-open", "Do not open browser automatically")
  .option("--reset", "Wipe the demo store and reseed it", false)
  .action(
    toolAction(
      "demo",
      async (
        handle,
        opts: { port: string; host?: string; open: boolean; reset: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "demo" });
        await flushTelemetry();

        const demoRoot = resolveDemoRoot();
        const seed = seedDemoBoard(demoRoot, { reset: opts.reset === true });
        process.stdout.write(
          (seed.seeded
            ? chalk.green(`✓ Demo board seeded (${seed.count} tasks) at ${seed.root}\n`)
            : chalk.dim(`• Demo board ready (${seed.count} tasks) at ${seed.root}\n`)) as string,
        );

        const kanbanOpCtx: OperationContext = {
          projectDir: seed.root,
          mode: "local",
          hookScope: handle.scope,
        };
        handle.target = { projectDir: seed.root, mode: "local" };
        const kanbanResult = await operations.startKanban(kanbanOpCtx, {
          port: parseInt(opts.port, 10),
          ...(opts.host === undefined ? {} : { host: opts.host }),
          quiet: false,
          noCtrlCHint: true,
          dryRun: false as const,
        });
        if (!kanbanResult.ok) {
          process.stderr.write(chalk.red(`✗ ${kanbanResult.error.message}\n`));
          if (kanbanResult.error.suggestion) {
            process.stderr.write(chalk.dim(`  ${kanbanResult.error.suggestion}\n`));
          }
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        const { url, localUrl } = kanbanResult.data as {
          url: string;
          localUrl: string | null;
        };
        const kanbanUrl = url + "/kanban";
        printGuideLines(
          buildKanbanReadyLines(buildIntegrationGuide({ url, localUrl })),
        );
        // Exactly ONE "what to try next" line — the research asked for a
        // single hint, not a tour. Printed after the ready block so it is the
        // last thing a first-time user reads.
        process.stdout.write(
          chalk.cyan("\nTry next: ") +
            chalk.dim("open a card, drag it between lanes, then run ") +
            chalk.bold("vibeflow tasks --next") +
            chalk.dim(" in this demo store.\n\n") +
            chalk.dim("  (demo store: ") +
            seed.root +
            chalk.dim(" — safe to edit or delete; re-run with --reset to restore)\n"),
        );
        if (opts.open) {
          import("open")
            .then((mod) => mod.default(kanbanUrl))
            .catch(() => {
              console.log(chalk.dim("  Visit: ") + chalk.cyan(kanbanUrl));
            });
        }
      },
    ),
  );

// W4 — stdio transport. An MCP client spawns this per project, and stdout is
// the JSON-RPC channel: the announcement goes to stderr (announceProjectRoot
// writes to stdout and must not be used here), and neither the update notice,
// capture(), nor flushTelemetry() may run — they are stdout-side effects of
// the human-facing commands.
program
  .command("mcp")
  .description("Run the MCP server over stdio (spawned by an MCP client)")
  .option("--project <dir>", "Project root directory (required)")
  .action(async (opts: { project?: string }) => {
    const root = resolveProjectRoot(opts.project, { mode: "stdio" });
    if (!root.ok) {
      reportProjectRootFailure(root);
      return;
    }
    process.stderr.write(
      `${chalk.green(formatProjectRootAnnouncement(root))}\n`,
    );
    // One-line backend statement (ADR-0005): the pinned project path plus
    // whether it resolves local or to a workspace — silent ambiguity here
    // is what cost an hour of debugging a pinned root serving a wrong board.
    try {
      const mcpAuth = await resolveProjectAuth(root.projectDir);
      process.stderr.write(
        chalk.dim(
          mcpAuth.mode === "saas"
            ? `  backend: workspace ${mcpAuth.workspaceId} (${mcpAuth.apiUrl})\n`
            : mcpAuth.unlinked
              ? `  backend: local (linked board ${mcpAuth.workspaceId} has no credential — run \`vibeflow login\` in ${mcpAuth.projectDir})\n`
              : `  backend: local\n`,
        ),
      );
    } catch {
      // Banner only — the transport resolves auth per call regardless.
    }
    // Backend/context setup runs in the shared `startMcpTransport` operation
    // (core/operations/server.ts); this renderer keeps root resolution and
    // the stderr-only announcement (stdout is the JSON-RPC channel), and
    // the transport module keeps owning the connection and EOF handling.
    const mcpOpCtx: OperationContext = {
      projectDir: root.projectDir,
      mode: "local",
    };
    const mcpResult = await operations.startMcpTransport(mcpOpCtx, {
      // The statically imported transport — same mock-seam reason as `serve`.
      run: runStdioMcp,
    });
    if (!mcpResult.ok) {
      process.stderr.write(chalk.red(`✗ ${mcpResult.error.message}\n`));
      if (mcpResult.error.suggestion) {
        process.stderr.write(chalk.dim(`  ${mcpResult.error.suggestion}\n`));
      }
      process.exitCode = ExitCode.GENERAL;
      return;
    }
  });

program
  .command("tasks")
  .description("List or edit tasks in the project")
  .argument("[dir]", "Project root directory", ".")
  .option(
    "--status <status>",
    "Filter by status (backlog, todo, in-progress, review, done)",
  )
  .option(
    "--type <type>",
    "Filter by type (Task, Bug, Feature, Enhancement, Research); with --add, sets the new task's type",
  )
  .option(
    "--user <user>",
    "Filter by exact task AUTHOR (who created the ticket — not the assignee), case-insensitive",
  )
  .option(
    "--assignee <name>",
    "Filter by ASSIGNEE — the agent a ticket is delegated to (`agent` field), matched like the registry's name key (trimmed, whitespace-collapsed, case-insensitive). A ticket with no assignee never matches; --user filters the AUTHOR instead. With --add, sets the new task's assignee from the LOCAL agent registry (an unknown name is refused rather than written — an assignment to nobody is invisible work); the online create contract has no assignee field yet, so that combination is refused instead of silently dropped",
  )
  .option(
    "--decompose",
    "Create the new task as a DECOMPOSED CHILD of an epic (workflow §12.1 stage 4). Refuses by name — before anything is written — unless --parent names the epic, --assignee names a registered agent, the status is todo, and --description carries the four required sections on their own lines: ## Outcome, ## Constraints, ## Acceptance, ## Evidence. Local boards guarantee all four; a hosted board cannot set an assignee at creation yet, so --add --decompose is refused there rather than creating an unassigned child",
  )
  .option(
    "--mine",
    "Shorthand for --assignee $VIBEFLOW_ACTOR — your own board identity (the same one `tasks --next` claims with). With the variable unset it falls back to the LIVE attach in this project (its lock names the agent); with neither it refuses, because falling back to no filter would answer with the whole board. The summary line says which source answered (`identity: env` / `identity: attach`)",
  )
  .option(
    "--edit [task-id]",
    "Edit a task by ID (LLM-friendly). Omit task-id to see usage instructions.",
  )
  .option("--add", "Create a task (requires --title)")
  .option("--title <title>", "New title for the task (use with --edit)")
  .option(
    "--set-status <status>",
    "New status: backlog | todo | in-progress | review | done (use with --edit)",
  )
  .option(
    "--lease-token <n>",
    "Renew the claim lease you hold; a token older than the current holder's is refused (use with --edit)",
    (v: string) => Number(v),
  )
  .option(
    "--description <text>",
    "New description for the task (use with --edit)",
  )
  .option(
    "--parent <task-id>",
    "Create the new task as a child of this parent (use with --add; full ID or prefix)",
  )
  .option(
    "--set-parent <task-id>",
    "Set/replace the parent task link (use with --edit; empty string clears)",
  )
  .option("--no-parent", "Remove the parent task link (use with --edit)")
  .option(
    "--relates <task-id>",
    "Add a relates link (use with --edit; repeatable; additive — every other link is preserved; full ID or prefix)",
    (val, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--blocks <task-id>",
    "Add a blocks link (use with --edit; repeatable; additive — every other link is preserved; full ID or prefix)",
    (val, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--unrelates <task-id>",
    "Remove one relates link (use with --edit; repeatable; every other link is preserved)",
    (val, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--unblocks <task-id>",
    "Remove one blocks link (use with --edit; repeatable; every other link is preserved)",
    (val, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option("--json", "Output machine-readable JSON")
  .option(
    "--commit",
    "Commit staged changes and link the commit SHA to a task (use with --task)",
  )
  .option(
    "--task <task-id>",
    "Task ID (use with --commit to link, or with --attach to choose the target task; supports partial ID prefix)",
  )
  .option(
    "--attach <path>",
    "Attach a file to a task without changing its status (use with --task; any task type, unlike Research-only --report-file). The source file is kept — pass --move to delete it after a successful attach. The same (task, name) pair is never uploaded twice: re-attaching an existing filename is refused",
  )
  .option(
    "--move",
    "Delete the source file after a successful attach (use with --attach; kept by default)",
  )
  .option(
    "--message <msg>",
    "Commit message (use with --commit; task ID is appended automatically)",
  )
  .option(
    "--comment <text>",
    "Report comment — written with any status; required when setting status to review",
  )
  .option(
    "--commit-message <msg>",
    "Commit message for auto-commit on review (required when auto-commit setting is ON — checked first, before anything else runs)",
  )
  .option(
    "--get <task-id>",
    "Get full details of a single task by ID (supports partial ID prefix)",
  )
  .option(
    "--get-file <selector...>",
    "Download one file attached to a task: `tasks --get-file <id> <name>` writes the bytes to disk (use --out to choose where; default ./<filename>). The task id accepts a partial prefix; the name must match an attachment exactly. Use --json for the download report without the human text",
  )
  .option(
    "--out <path>",
    "Destination path for the --get-file download (defaults to ./<filename> in the current directory)",
  )
  .option(
    "--aggregate <parent-id>",
    "Read one parent's children as ONE report (workflow §12.1 stage 8): per child — id, status, the board's verdict, and the `changed[]` summary from its result block, or an explicit 'NO RESULT BLOCK — <why>' line when it has none. --json prints the SAME report object the text form renders (one answer, two renderings). Standalone read: refuses every write flag (--add/--edit/--set-status/--commit/--delete/--next/--attach…) BEFORE anything is resolved, because a report that silently writes is worse than no report",
  )
  .option(
    "--delete <task-id>",
    "Delete a task by ID (supports partial ID prefix; refused without --yes; --yes --dry-run only previews, deleting nothing). A LOCAL parent with children is refused — delete the children first. The ONLINE delete cascades: descendants go with the parent (named in the preview) and matching local records are dropped so push cannot recreate them",
  )
  .option(
    "--yes",
    "Confirm a destructive operation (use with --delete; without it the command only previews what would be deleted)",
  )
  .option(
    "--next",
    "Pick the next todo task, move it to in-progress, and output it ready to work on (prefers the highest-priority ROOT task; when no todo root is claimable, claims the highest-priority matching todo child and says so explicitly — a todo child of a non-todo parent is never skipped silently; the root's children are reported alongside a root claim)",
  )
  .option(
    "--children",
    "Include child tasks in the unfiltered listing. By default only ROOT tasks are listed — a child belongs to its parent, matching the board. Filtered listings (--status/--type/--tag/--user) always include every matching child with parent context. Has no effect with --next, which prefers roots and falls back to a todo child of live work (parent chain todo/in-progress/review) only when no todo root is claimable — children of backlog/done parents are refused and reported, never claimed. Takes no ID — to inspect one task's children, use --get <id>.",
  )
  .option(
    "--tag <tag>",
    "Filter by tag (repeatable for AND); with --add, tags the new task",
    (val, prev: string[]) => [...prev, val],
    [] as string[],
  )
  .option(
    "--search <text>",
    "Fuzzy search over title, description, comments and tags (case-insensitive, typo-tolerant; every word must match). A search returns matching children like the other filters, ranked by relevance (score, then id). Locally ranked by the shared matcher; in remote mode narrows with ?q= and ranks the same way",
  )
  .option(
    "--report-file <path>",
    "Path to a local .md file to upload as the research report (use with --set-status review on Research tasks; file is uploaded and deleted locally)",
  )
  .option(
    "--branch <name>",
    "Git branch name for the task (required when createBranch setting is ON and setting status to review)",
  )
  .addOption(
    new Option(
      "--set-verify <verdict>",
      "Agent verification verdict: pass (task IS implemented correctly — green badge), fail (task is NOT correct — amber badge, blocks review), cannot (unverifiable here — requires --verify-reason; records no badge)",
    ).choices(["pass", "fail", "cannot"]),
  )
  .option(
    "--verify-reason <reason>",
    "Why the task cannot be verified — REQUIRED when --set-verify cannot; recorded in the task's activity",
  )
  .option(
    "--set-attention",
    "Flag the task as needing attention (amber badge) — REQUIRES --comment on the same call; the comment carries the reason",
  )
  .option(
    "--clear-attention",
    "Clear the needs-attention flag (no comment required)",
  )
  .option(
    "--limit <n>",
    // The number lives in exactly one place: DEFAULT_LIST_LIMIT in api-core
    // (ticket 9bb350a7) — the MCP `limit` schema defaults to the same
    // constant, so the two surfaces cannot drift. Ticket b2e56212: 0 is NOT
    // an unbounded mode — it resolves to the default LOUDLY (named in the
    // --json envelope as `limitNotice`); use --all for everything.
    `Limit how many tasks are returned in list mode (default: ${DEFAULT_LIST_LIMIT}; 0 is not supported and resolves to the default — use --all for everything)`,
  )
  .option(
    "--all",
    "Fetch every matching task in the current scope in list mode (combine with --children for the unfiltered whole board), paging internally with bounded requests (unbounded overall, bounded per request — no single unbounded read). The --json envelope reports the assembled set with truncated:false, remaining:0 and nextCursor:null.",
  )
  .option(
    "--dry-run",
    "Preview what would change without modifying anything (mutations only)",
  )
  .option(
    "--override",
    "When claiming (--next): take a ticket assigned to ANOTHER agent. Off by default — your own tickets come first, then the unassigned pool, and someone else's ticket is refused with ASSIGNED_TO_OTHER naming the holder. Use it only when that agent is gone and the work must move",
  )
  .option(
    "--require-result-block",
    "On --set-status review: REFUSE when --comment carries no parseable result block ({done, changed[], blocked, verify} in a fenced json block), naming the missing part. Off by default — a submit without the block only WARNS, because a human writing a comment must not be blocked by a machine format. Turn it on in a CI/hook that submits agent work. Research tasks are exempt: their .md report is the artifact",
  )
  .option(
    "--no-verify",
    "Skip the pre-hook gate for this invocation (local CLI + local stdio MCP scope only) — prints HOOK_BYPASSED and writes a local append-only audit record; after-hooks still run",
  )
  .option(
    "--reindex-sort-keys",
    "One-time maintenance: re-key keyless and same-column duplicate tasks so the rendered order survives (idempotent; honors --dry-run/--json)",
  )
  .option(
    "--normalize",
    "Store maintenance: repair record artifacts, comment aliases and null optional scalars; report unrepairable records without deleting deliberate data (dry-run by default; add --apply to write; idempotent; honors --json)",
  )
  .option(
    "--apply",
    "Write the --normalize plan to the store (without it, --normalize only reports what it would change)",
  )
  .option(
    "--fields <fields>",
    "Comma-separated list of fields to include in output (list/get modes)",
  )
  .option(
    "--priority <priority>",
    "Task priority (Critical, High, Medium, Low) — use with --add",
  )
  // An annotated task (url + selector) is what the overlay produces and what
  // `vibeflow verify` needs to re-find the element; without these three flags
  // `--add` could only ever write an unannotated task. Symmetric with
  // create_task's url/selector/sortKey on the MCP surface.
  .option(
    "--url <url>",
    "Page URL the annotation targets (use with --add) — pair with --selector to create an annotated task",
  )
  .option(
    "--selector <selector>",
    "Selector of the annotated element (use with --add; defaults to \"/\")",
  )
  .option(
    "--sort-key <key>",
    "Explicit ordering key for the new task (use with --add; core auto-assigns one when omitted)",
  )
  .action(
    toolAction(
      "tasks",
      async (
        handle,
        dir: string,
        opts: {
          status?: string;
        type?: string;
        user?: string;
        /**
         * --assignee: filter by the ticket's ASSIGNEE (`agent` field) — and,
         * with --add, the assignee the new ticket is created with (ticket
         * ovji0sfj2). Same flag, because it names the same field.
         */
        assignee?: string;
        /** --decompose: create the child a stage-4 decomposition promises. */
        decompose?: boolean;
        /** --mine: assignee = the board identity: $VIBEFLOW_ACTOR, else the live attach (refused with neither). */
        mine?: boolean;
        search?: string;
        edit?: string | boolean;
        add?: boolean;
        title?: string;
        setStatus?: string;
        leaseToken?: number;
        description?: string;
        setParent?: string;
        parent?: string | boolean;
        json?: boolean;
        commit?: boolean;
        get?: string;
        delete?: string;
        yes?: boolean;
        next?: boolean;
        children?: boolean;
        task?: string;
        message?: string;
        comment?: string;
        commitMessage?: string;
        attach?: string;
        move?: boolean;
        reportFile?: string;
        branch?: string;
        limit?: string;
        // --all is list-only: fetch the whole matching set through the
        // explicit paged helper (ticket b2e56212), never a magic limit.
        all?: boolean;
        tag?: string[];
        // Repeatable link flags. All four default to [] via the commander
        // parser, so the edit path can read .length without a guard — but the
        // type stays optional because the same opts object is shared with the
        // list/get paths where they are never set.
        relates?: string[];
        blocks?: string[];
        unrelates?: string[];
        unblocks?: string[];
        dryRun?: boolean;
        /** `--override`: claim a ticket assigned to another agent. */
        override?: boolean;
        /**
         * `--require-result-block`: turn the result-block WARNING on the review
         * transition into a refusal. Off by default (a human writing a comment
         * with no machine block must not be blocked); a CI or hook turns it on.
         */
        requireResultBlock?: boolean;
        fields?: string;
        verify?: boolean;
        setVerify?: "pass" | "fail" | "cannot";
        verifyReason?: string;
        setAttention?: boolean;
        clearAttention?: boolean;
        priority?: string;
        // --add-only annotation fields. Optional because the same opts object
        // is shared with the list/get/edit paths, which never read them.
        url?: string;
        selector?: string;
        sortKey?: string;
        reindexSortKeys?: boolean;
        // Schema-boundary maintenance (see the --normalize handler):
        // dry-run by default, --apply writes.
        normalize?: boolean;
        apply?: boolean;
        getFile?: string[];
        out?: string;
        /**
         * `--aggregate <parent-id>`: ONE read of a parent's children as one
         * report (workflow §12.1 stage 8). Standalone and read-only — the
         * handler refuses every write flag BEFORE resolving anything.
         */
        aggregate?: string;
      },
    ) => {
      async function runTasks() {
        // ONE access resolution per invocation (ADR-0005): a project that
        // DECLARES a board it cannot authenticate to refuses here, before any
        // branch — so a write is never reported as a local success and a read
        // never answers "not found" for a task it could not reach (ticket
        // 73cb9048). A project with no pointer stays local.
        const access = await resolveCommandAccess(dir);
        if (!access.ok) {
          // One refusal spelling for both surfaces: the envelope writer
          // already owns "json on stderr, ✗ + suggestion otherwise".
          outputEnvelope({
            ok: false,
            code: access.code,
            message: access.message,
            suggestion: access.suggestion,
            json: opts.json,
          });
          process.exitCode = ExitCode.AUTH;
          return;
        }
        handle.target = {
          projectDir: access.projectDir,
          mode: access.mode,
        };
        // Determine sub-command for telemetry before async operations
        const taskSubcommand = opts.add
          ? "add"
          : opts.delete !== undefined
            ? "delete"
            : opts.next
              ? "next"
              : opts.attach !== undefined
                ? "attach"
                : opts.getFile !== undefined
                  ? "get-file"
                  : opts.edit
                  ? "edit"
                  : opts.get
                    ? "get"
                    : opts.reindexSortKeys
                      ? "reindex"
                      : opts.normalize
                        ? "normalize"
                        : "list";
        capture("command_run", {
          surface: "cli",
          command: "tasks",
          subcommand: taskSubcommand,
          // Edit events carry the status pair so a real status funnel
          // (created → in-progress → review → done) is queryable; every
          // other subcommand stays a two-property payload.
          ...(taskSubcommand === "edit"
            ? editStatusTelemetryProps(resolve(dir), opts.edit, opts.setStatus)
            : {}),
        });

        // ── --parent is --add-only ──────────────────────────────────────
        // (--edit uses --set-parent / --no-parent; --no-parent arrives as
        // the boolean `false`, never a string, so it is unaffected here.)
        if (typeof opts.parent === "string" && !opts.add) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: "--parent is only valid with --add",
            suggestion:
              'Example: vibeflow tasks --add --title "Fix CTA spacing" --parent 358fcff6',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --delete is exclusive ───────────────────────────────────────
        // Deleting while also adding/editing/reading would leave the
        // preview and the write disagreeing about which task exists, so
        // the combination is refused before anything is resolved.
        if (
          opts.delete !== undefined &&
          (opts.add ||
            opts.edit !== undefined ||
            opts.get ||
            opts.next ||
            opts.commit ||
            opts.reindexSortKeys ||
            opts.normalize)
        ) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message:
              "--delete cannot be combined with --add/--edit/--get/--next/--commit/--reindex-sort-keys/--normalize",
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --yes requires --delete ─────────────────────────────────────
        // --yes confirms a destructive operation and names no task itself;
        // without --delete there is nothing to confirm, so it is refused
        // rather than silently accepted and ignored.
        if (opts.yes && opts.delete === undefined) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: "--yes is only valid with --delete",
            suggestion:
              'Example: vibeflow tasks --delete <id> --yes',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --comment requires --edit ────────────────────────────────────
        // --comment is read only inside the --edit block (the bare form used
        // to fall through to list mode and silently write nothing). Fail
        // loudly instead of pretending the comment landed.
        if (opts.comment?.trim() && opts.edit === undefined) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: "--comment requires --edit <task-id>",
            suggestion:
              'vibeflow tasks --edit <id> --comment "what changed and why"',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --attach is exclusive (standalone attach mode) ─────────────
        // Attaching while also adding/editing/reading/deleting would leave
        // the preview and the write disagreeing about which task exists, so
        // the combination is refused before anything is resolved.
        if (
          opts.attach !== undefined &&
          (opts.add ||
            opts.edit !== undefined ||
            opts.get ||
            opts.getFile !== undefined ||
            opts.next ||
            opts.commit ||
            opts.delete !== undefined ||
            opts.reindexSortKeys ||
            opts.normalize)
        ) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message:
              "--attach cannot be combined with --add/--edit/--get/--get-file/--next/--commit/--delete/--reindex-sort-keys/--normalize",
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --get-file is exclusive (standalone download mode) ──────────
        // Downloading while also adding/editing/reading/deleting would leave
        // the two modes disagreeing about which task is addressed, so the
        // combination is refused before anything is resolved.
        if (
          opts.getFile !== undefined &&
          (opts.add ||
            opts.edit !== undefined ||
            opts.get ||
            opts.next ||
            opts.commit ||
            opts.delete !== undefined ||
            opts.reindexSortKeys ||
            opts.normalize)
        ) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message:
              "--get-file cannot be combined with --add/--edit/--get/--next/--commit/--delete/--reindex-sort-keys/--normalize",
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --aggregate is a READ, and exclusively so ──────────────────
        // Workflow §12.1 stage 8 (ticket wac9e6v3). A report that performs a
        // write while answering is worse than no report: the first attempt at
        // this flag ran `--aggregate --edit <id> --set-status` and MOVED the
        // ticket, then printed a report about a board it had just changed.
        // So the combination is refused HERE — before any mode resolves a
        // task, opens a store, or reaches a write branch below.
        if (opts.aggregate !== undefined) {
          const conflictingFlags: string[] = [];
          if (opts.add) conflictingFlags.push("--add");
          if (opts.edit !== undefined) conflictingFlags.push("--edit");
          if (opts.setStatus !== undefined) conflictingFlags.push("--set-status");
          if (opts.setVerify !== undefined) conflictingFlags.push("--set-verify");
          if (opts.setAttention) conflictingFlags.push("--set-attention");
          if (opts.clearAttention) conflictingFlags.push("--clear-attention");
          if (opts.commit) conflictingFlags.push("--commit");
          if (opts.delete !== undefined) conflictingFlags.push("--delete");
          if (opts.next) conflictingFlags.push("--next");
          if (opts.attach !== undefined) conflictingFlags.push("--attach");
          if (opts.get !== undefined) conflictingFlags.push("--get");
          if (opts.getFile !== undefined) conflictingFlags.push("--get-file");
          if (opts.reindexSortKeys) conflictingFlags.push("--reindex-sort-keys");
          if (opts.normalize) conflictingFlags.push("--normalize");
          if (conflictingFlags.length > 0) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message: `--aggregate is a read-only report and cannot be combined with ${conflictingFlags.join(", ")} — nothing was changed`,
              suggestion:
                "Run the report on its own (`vibeflow tasks --aggregate <parent-id>`) and do the write in a separate call, so the report and the board cannot disagree about what just happened.",
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }
        }

        // ── --out requires --get-file ──────────────────────────────────
        // --out names no file itself; without --get-file there is nothing to
        // download, so it is refused rather than silently accepted and ignored.
        if (opts.out !== undefined && opts.getFile === undefined) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: "--out is only valid with --get-file <id> <name>",
            suggestion:
              'Example: vibeflow tasks --get-file <id> notes.md --out /tmp/notes.md',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --move requires --attach ───────────────────────────────────
        // --move names no file itself; without --attach there is nothing to
        // consume, so it is refused rather than silently accepted and ignored.
        if (opts.move && opts.attach === undefined) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: "--move is only valid with --attach <path>",
            suggestion:
              'Example: vibeflow tasks --attach ./plan.md --task <id> --move',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --attach requires --task ───────────────────────────────────
        // The [dir] positional is the project root, never a task selector —
        // the target task is always named explicitly so an attach can never
        // land on a task the caller did not name.
        if (opts.attach !== undefined && !opts.task?.trim()) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: "--attach needs --task <task-id>",
            suggestion:
              'Example: vibeflow tasks --attach ./plan.md --task <id>',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── --children takes no task ID ──────────────────────────────────
        // --children is a boolean listing FLAG. `tasks --children <id>`
        // parses the id as the [dir] positional, so the CLI used to list a
        // directory named after the task (which holds no store) and print
        // "No tasks found" with exit 0 — reading exactly like a broken
        // parent link. Fail loudly instead, naming the flag and the command
        // that actually inspects one task's children. Scoped to list mode
        // with a non-default positional that is not an existing directory,
        // so `tasks <project-dir> --children` keeps working.
        if (
          taskSubcommand === "list" &&
          opts.children &&
          dir !== "." &&
          !isDirectorySafe(resolve(dir))
        ) {
          outputEnvelope({ ok: false,
            code: "E_USAGE",
            message: `--children is a listing flag and does not take a task ID (got "${dir}")`,
            suggestion:
              'To inspect one task\'s children, use `vibeflow tasks --get <id>` (its output ends with "children (n):"). To include children in a listing, use `vibeflow tasks --children` with no ID.',
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }

        // ── Reindex sort keys (one-time maintenance) ────────────────────────
        // Re-key the tasks the comparator cannot order (keyless / 'n' / same-
        // column duplicates) without touching the well-formed, column-unique
        // keys around them. Flag parsing and the gates above stay here; every
        // effect — planning, minimal writes, the manifest, the post-assert —
        // runs in the shared `reindexTaskSortKeys` operation
        // (core/operations/maintenance.ts), so the CLI and any future caller
        // cannot disagree on what gets re-keyed. The renderer below performs
        // no store reads of its own.
        if (opts.reindexSortKeys) {
          if (
            opts.add ||
            opts.edit !== undefined ||
            opts.get ||
            opts.next ||
            opts.commit
          ) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message:
                "--reindex-sort-keys cannot be combined with --add/--edit/--get/--next/--commit",
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }
          const reindexOpCtx: OperationContext = {
            projectDir: resolve(dir),
            mode: "local",
            hookScope: handle.scope,
          };
          const reindexResult = await operations.reindexTaskSortKeys(reindexOpCtx, {
            ...(opts.dryRun ? { dryRun: true } : {}),
          });
          if (!reindexResult.ok) {
            const reindexErr = reindexResult.error;
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: reindexErr.code,
                message: reindexErr.message,
                ...(reindexErr.suggestion
                  ? { suggestion: reindexErr.suggestion }
                  : {}),
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ ${reindexErr.message}`));
              if (reindexErr.suggestion)
                console.log(chalk.dim(`  ${reindexErr.suggestion}`));
            }
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          const reindexed = reindexResult.data;
          // The JSON document carries the manifest shape (id/oldKey/newKey);
          // titles ride the human lines only.
          const reindexManifest = reindexed.patches.map((m) => ({
            id: m.id,
            oldKey: m.oldKey,
            newKey: m.newKey,
          }));

          if (reindexed.dryRun) {
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  count: reindexManifest.length,
                  anchorRule:
                    "whole-store unique keys (a key duplicated anywhere is re-keyed)",
                  patches: reindexManifest,
                },
              });
            } else {
              console.log(
                chalk.yellow(
                  `  [dry-run] Would reindex ${reindexManifest.length} task sortKey(s):`,
                ),
              );
              // Deviation from the plan, recorded so the next reader sees it:
              // the plan specified per-column anchors, but a same-column
              // duplicate sitting between two equal cross-column anchors cannot
              // be order-preserved. Whole-store uniqueness can. +9 tasks vs
              // per-column. See docs/plans/sortkey-fix.md §7, correction 8.
              console.log(
                chalk.dim(
                  "  Anchor rule: whole-store unique keys — a key duplicated anywhere is re-keyed, so mixed-status sibling groups keep their order.",
                ),
              );
              for (const m of reindexed.patches) {
                console.log(
                  chalk.dim(`    ${m.id}  ${m.title}`),
                );
                console.log(
                  chalk.dim(`      ${m.oldKey ?? "(none)"} → ${m.newKey}`),
                );
              }
            }
            return;
          }

          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                reindexVerified: reindexed.reindexVerified,
                written: reindexed.written,
                manifestPath: reindexed.manifestPath,
                remainingKeyless: reindexed.keyless,
                sameColumnDuplicateGroups: reindexed.dupOffenders.length,
                patches: reindexManifest,
                ...noticeFields(reindexed.notices),
              },
            });
          } else if (reindexed.reindexVerified) {
            console.log(
              chalk.green(
                `✓ Reindexed ${reindexed.written} task sortKey(s); 0 keyless, 0 same-column duplicate groups.`,
              ),
            );
            console.log(
              chalk.dim(
                "  Anchor rule: whole-store unique keys — a key duplicated anywhere is re-keyed, so mixed-status sibling groups keep their order. See docs/plans/sortkey-fix.md §7.",
              ),
            );
            console.log(chalk.dim(`  manifest: ${reindexed.manifestPath}`));
            console.log(
              chalk.dim(
                "  note: only sortKey changed; updateTask also bumped each task's `updated` timestamp.",
              ),
            );
          } else {
            // No longer a failure (the keys were written and the exit code
            // stays 0), so the marker changes with the semantics; the sentence
            // is the one `--json` carries as the warning message.
            console.log(
              chalk.yellow(
                `⚠ Reindex incomplete: ${reindexed.keyless} keyless (${reindexed.openKeyless} open), ${reindexed.dupOffenders.length} same-column duplicate group(s).`,
              ),
            );
            for (const o of reindexed.dupOffenders) console.log(chalk.dim(`    ${o}`));
          }
          return;
        }

        // Closed repairs share the read boundary; unknown/conflicting data
        // remains quarantined. Dry-run by default, explicit --apply to heal.
        // Flag parsing and the gates above stay here; the preview/apply
        // effects run in the shared `normalizeTaskStore` operation
        // (core/operations/maintenance.ts) — a preview never writes, even
        // with `--apply --dry-run` (dryRun overrides apply). The renderer
        // below performs no store reads of its own.
        if (opts.normalize) {
          if (
            opts.add ||
            opts.edit !== undefined ||
            opts.get ||
            opts.next ||
            opts.commit ||
            opts.reindexSortKeys
          ) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message:
                "--normalize cannot be combined with --add/--edit/--get/--next/--commit/--reindex-sort-keys",
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }
          const projectDir = resolve(dir);
          const describeChange = (c: { field: string; before: unknown; after: unknown }): string =>
            `${c.field}: ${JSON.stringify(c.before) ?? "absent"} → ${JSON.stringify(c.after)}`;
          const changeJson = (p: {
            id: string;
            changes: Array<{ field: string; before: unknown; after: unknown }>;
          }): Record<string, unknown> => ({
            id: p.id,
            changes: p.changes.map((c) => ({
              field: c.field,
              before: c.before === undefined ? null : c.before,
              after: c.after,
            })),
          });
          const normalizeOpCtx: OperationContext = {
            projectDir,
            mode: "local",
            hookScope: handle.scope,
          };
          const normalizeResult = await operations.normalizeTaskStore(normalizeOpCtx, {
            ...(opts.apply ? { apply: true } : {}),
            ...(opts.dryRun ? { dryRun: true } : {}),
          });
          if (!normalizeResult.ok) {
            const normalizeErr = normalizeResult.error;
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: normalizeErr.code,
                message: normalizeErr.message,
                ...(normalizeErr.suggestion
                  ? { suggestion: normalizeErr.suggestion }
                  : {}),
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ ${normalizeErr.message}`));
              if (normalizeErr.suggestion)
                console.log(chalk.dim(`  ${normalizeErr.suggestion}`));
            }
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          const normalized = normalizeResult.data;
          const normalizeNotices = normalized.notices;
          // Ticket c0557b6c: "already normalized" must never coexist with
          // quarantined records — name them and the repair path instead.
          const blockedIds = [
            ...normalized.quarantined.map((q) => q.id),
            ...normalized.unreadable,
          ];
          if (normalized.dryRun) {
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  count: normalized.plans.length,
                  changes: normalized.plans.map(changeJson),
                  unreadable: normalized.unreadable,
                  quarantined: normalized.quarantined,
                  ...noticeFields(normalizeNotices),
                },
              });
            } else if (normalized.plans.length === 0) {
              if (blockedIds.length === 0) {
                console.log(
                  chalk.green("✓ Store already normalized: 0 changes."),
                );
              } else {
                console.log(
                  chalk.yellow(
                    `  No normalizable changes; ${blockedIds.length} record(s)/file(s) still need attention: ${blockedIds.join(", ")}.`,
                  ),
                );
                console.log(
                  chalk.dim(
                    "  --apply strips unknown root keys where possible; anything still quarantined needs hand repair (see notices above).",
                  ),
                );
              }
            } else {
              console.log(
                chalk.yellow(
                  `  [dry-run] Would normalize ${normalized.plans.length} task(s):`,
                ),
              );
              for (const p of normalized.plans) {
                console.log(chalk.dim(`    ${p.id}`));
                for (const c of p.changes) {
                  console.log(chalk.dim(`      ${describeChange(c)}`));
                }
              }
              console.log(chalk.dim("  Re-run with --apply to write."));
            }
            if (!opts.json) {
              for (const notice of normalizeNotices) console.error(notice.message);
              for (const f of normalized.unreadable) {
                console.log(chalk.dim(`  skipped unreadable file: ${f}`));
              }
            }
            return;
          }
          if (!opts.json) for (const notice of normalizeNotices) console.error(notice.message);
          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                dryRun: false,
                written: normalized.plans.length,
                changes: normalized.plans.map(changeJson),
                unwritten: normalized.unwritten,
                unreadable: normalized.unreadable,
                quarantined: normalized.quarantined,
                ...noticeFields(normalizeNotices),
              },
            });
          } else if (normalized.plans.length === 0) {
            if (blockedIds.length === 0) {
              console.log(
                chalk.green("✓ Store already normalized: 0 changes."),
              );
            } else {
              console.log(
                chalk.yellow(
                  `  Normalized 0 task(s); ${blockedIds.length} record(s)/file(s) remain quarantined: ${blockedIds.join(", ")} — not auto-repairable, repair by hand (see notices above).`,
                ),
              );
            }
          } else {
            console.log(
              chalk.green(
                `✓ Normalized ${normalized.plans.length} task(s): declared record repairs applied; other values preserved.`,
              ),
            );
            for (const p of normalized.plans) {
              console.log(chalk.dim(`    ${p.id}`));
              for (const c of p.changes) {
                console.log(chalk.dim(`      ${describeChange(c)}`));
              }
            }
            for (const id of normalized.unwritten) {
              console.log(chalk.yellow(`  ⚠ unwritten: ${id}`));
            }
          }
          return;
        }

        // ── Delete mode ────────────────────────────────────────────────
        // `tasks --delete <id> [--yes]` removes one task. Flag parsing and
        // the gates above stay here; every effect — resolution, the child
        // guard, the online cascade, the local clone cleanup — runs in the
        // shared `deleteTaskOperation` (core/operations/delete.ts), so the
        // two stores cannot disagree about what a prefix names. There is no
        // MCP delete tool by design (a destructive loop footgun), so the
        // operation is CLI-only — but it is still shared-layer code, and
        // the renderer below performs no store reads of its own.
        if (opts.delete !== undefined) {
          const deleteRawId =
            typeof opts.delete === "string" ? opts.delete : "";
          const deleteProjectDir = resolve(dir);
          const deleteIsOnline = (await getMode(deleteProjectDir)) === "saas";
          const deleteOpCtx: OperationContext = {
            projectDir: deleteProjectDir,
            mode: deleteIsOnline ? "saas" : "local",
            ...(isHookBypass(opts) ? { hookBypass: true as const } : {}),
            hookScope: handle.scope,
          };
          const deleteResult = await operations.deleteTaskOperation(deleteOpCtx, {
            id: deleteRawId,
            confirmed: opts.yes === true,
            ...(opts.dryRun ? { dryRun: true } : {}),
          });
          if (!deleteResult.ok) {
            const deleteErr = deleteResult.error;
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: deleteErr.code,
                message: deleteErr.message,
                ...(deleteErr.suggestion
                  ? { suggestion: deleteErr.suggestion }
                  : {}),
                ...(deleteErr.retryable !== undefined
                  ? { retryable: deleteErr.retryable }
                  : {}),
                json: opts.json,
              });
            } else if (
              deleteErr.code === "CONFIRM_REQUIRED" &&
              deleteErr.preview
            ) {
              // The itemized preview block: what would be deleted, and —
              // for a parent — every descendant the online delete would
              // cascade through (or the dangling children a local delete
              // refuses to orphan).
              const preview = deleteErr.preview;
              const childLines = preview.children.map(
                (c) => `      • ${c.id} ${c.title}`,
              );
              const deeperCount =
                preview.descendants.length - preview.children.length;
              console.log(chalk.yellow("  Would delete task:"));
              console.log(chalk.dim(`    id:     ${preview.id}`));
              if (preview.title)
                console.log(chalk.dim(`    title:  ${preview.title}`));
              if (preview.status)
                console.log(chalk.dim(`    status: ${preview.status}`));
              if (preview.online && preview.descendants.length > 0) {
                console.log(
                  chalk.red(
                    `    ⚠ CASCADE: deleting this parent deletes ${preview.descendants.length} descendant task${preview.descendants.length === 1 ? "" : "s"} with it (the v0 DELETE cascades):`,
                  ),
                );
                for (const line of childLines) console.log(chalk.dim(line));
                if (deeperCount > 0)
                  console.log(
                    chalk.dim(
                      `      …plus ${deeperCount} deeper descendant${deeperCount === 1 ? "" : "s"} (the server deletes the whole cone)`,
                    ),
                  );
              } else if (preview.children.length > 0) {
                console.log(
                  chalk.red(
                    `    ✗ has ${preview.children.length} child task${preview.children.length === 1 ? "" : "s"} — deleting the parent would leave them with a dangling parent link:`,
                  ),
                );
                for (const line of childLines) console.log(chalk.dim(line));
                console.log(
                  chalk.dim(
                    "    Delete the children first (deepest first), then re-run with --yes.",
                  ),
                );
              } else {
                console.log(chalk.dim("    Re-run with --yes to delete."));
              }
            } else {
              console.log(chalk.red(`✗ ${deleteErr.message}`));
              if (deleteErr.suggestion)
                console.log(chalk.dim(`  ${deleteErr.suggestion}`));
              if (
                deleteErr.code === "HAS_CHILDREN" &&
                deleteErr.preview
              ) {
                for (const c of deleteErr.preview.children)
                  console.log(chalk.dim(`      • ${c.id} ${c.title}`));
              }
            }
            process.exitCode =
              deleteErr.code === "TASK_NOT_FOUND" ||
              deleteErr.code === "E_NOT_FOUND"
                ? ExitCode.NOT_FOUND
                : deleteErr.code === "E_AMBIGUOUS" ||
                    deleteErr.code === "E_USAGE"
                  ? ExitCode.USAGE
                  : ExitCode.GENERAL;
            return;
          }
          const deleted = deleteResult.data;
          if (deleted.dryRun) {
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  id: deleted.id,
                  deletedIds: deleted.deletedIds,
                },
              });
            } else {
              console.log(
                chalk.yellow(
                  `  [dry-run] Would delete task ${deleted.id}${deleted.title ? ` "${deleted.title}"` : ""} — nothing was deleted.`,
                ),
              );
              if (deleteIsOnline && deleted.deletedIds.length > 1)
                console.log(
                  chalk.yellow(
                    `  [dry-run] CASCADE: ${deleted.deletedIds.length - 1} descendant task${deleted.deletedIds.length - 1 === 1 ? "" : "s"} would go with it: ${deleted.deletedIds.slice(1).join(", ")}`,
                  ),
                );
            }
            return;
          }
          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                deleted: true,
                id: deleted.id,
                deletedIds: deleted.deletedIds,
                ...hookInstructionsField(deleted.instructions),
              },
            });
          } else {
            console.log(chalk.green(`✓ Task deleted: ${deleted.title}`));
            console.log(chalk.dim(`  id: ${deleted.id}`));
            printHookInstructions(deleted.instructions, opts.json);
            if (deleteIsOnline && deleted.deletedIds.length > 1) {
              console.log(
                chalk.yellow(
                  `  ⚠ Online cascade: ${deleted.deletedIds.length - 1} descendant task${deleted.deletedIds.length - 1 === 1 ? "" : "s"} deleted with it: ${deleted.deletedIds.slice(1).join(", ")}`,
                ),
              );
            }
          }
          return;
        }

        // ── Aggregate mode (workflow §12.1 stage 8, ticket wac9e6v3) ────
        // ONE read of a parent's children, from the board. The exclusivity
        // check above refused every write flag before this point, so nothing
        // below can mutate. The report is assembled ONCE
        // (`core/aggregate-children`) and BOTH renderings print that object:
        // the text lines below and the `--json` payload. The first attempt
        // built them separately — the JSON path emitted store order while the
        // text path sorted — which is exactly how one question got two
        // answers.
        if (opts.aggregate) {
          const aggregateCtx: OperationContext = {
            projectDir: resolve(dir),
            mode: (await getMode(dir)) === "saas" ? "saas" : "local",
            hookScope: handle.scope,
          };
          // The parent resolves through the SAME operation `--get` uses: the
          // one-id rule (exact id, unique prefix, ambiguous prefix refused
          // naming the candidates) and the same refusal envelope.
          const aggregateParent = await operations.getTask(aggregateCtx, {
            id: opts.aggregate,
          });
          if (!aggregateParent.ok) {
            const refusal = operationRefusalEnvelope(aggregateParent.error);
            if (opts.json) {
              outputEnvelope({ ...refusal, json: opts.json });
            } else {
              console.log(chalk.red(`✗ ${refusal.message}`));
              if (refusal.suggestion) {
                console.log(chalk.dim(`  ${refusal.suggestion}`));
              }
            }
            process.exitCode = refusalExitCode(aggregateParent.error.code);
            return;
          }
          // SAFETY: the operation reports `ok: true` only with a task body;
          // the cast names that for the reader (the `--get` path does the same).
          const aggregateParentTask = aggregateParent.data as Task;
          const { store: aggregateStore } = resolveReadPorts(aggregateCtx);
          // Children come from the relations SLICE (the parent + the child
          // rows the store names), so a remote board is never enumerated:
          // locally that is a store read, remotely it is the detail response
          // already fetched above it.
          const aggregateScope =
            typeof aggregateStore.relationScope === "function"
              ? await aggregateStore.relationScope(
                  aggregateCtx.projectDir,
                  aggregateParentTask.id,
                )
              : await aggregateStore.listTasks(aggregateCtx.projectDir);
          const { taskRelations } = await import("./core/task-links.js");
          const childRefs = taskRelations(
            aggregateScope,
            aggregateParentTask.id,
          ).children;
          const aggregateRows: ChildAggregateRow[] = [];
          for (const ref of childRefs) {
            const child = await aggregateStore.getTask(
              aggregateCtx.projectDir,
              ref.id,
            );
            if (!child) {
              // Vanished between the relation read and the child read. It is
              // still a child the parent has; losing it silently would make
              // the report's count a lie, so it is listed by name with the
              // reason — the same honesty rule as "no block yet".
              aggregateRows.push({
                id: ref.id,
                title: ref.title,
                status: ref.status ?? "todo",
                verdict: "none",
                block: null,
                note: "the child's record could not be read — it vanished between the relation read and the child read",
              });
              continue;
            }
            // Comments come from the store's comment port (not the embedded
            // field) so the same normalization and soft-delete rule applies on
            // both backends — the submit warning reads comments the same way.
            const comments = await aggregateStore.listComments(
              aggregateCtx.projectDir,
              child.id,
            );
            aggregateRows.push(
              aggregateChild({
                id: child.id,
                title: child.title,
                status: child.status,
                verified: child.verified,
                comments,
              }),
            );
          }
          const report = assembleReport(aggregateParentTask, aggregateRows);
          if (opts.json) {
            outputEnvelope({ ok: true, json: opts.json, payload: { report } });
            return;
          }
          for (const line of renderAggregate(report)) {
            console.log(line);
          }
          return;
        }

        // ── Get single task mode ───────────────────────────────────────
        // P2 (ticket d7b9dc13): reads through the operations layer. Local
        // get resolves through the get_task operation (same authority and
        // ports as MCP get_task); remote get reads through the remote
        // port's detail-first resolveTask below, NOT the relation-deriving
        // operation — the pinned `--get` contract (one detail request,
        // raw detail shape passing through: see
        // tests/unit/commands/saas-get-relations.test.ts) forbids both the
        // operation's second (relations) request and its mapped rows. The
        // remote branch never touches local files, so the phantom class
        // (stale local data presented as current) cannot occur there;
        // envelopes and exit codes for BOTH modes are assembled by
        // `cli/renderers/task-reads.ts`.
        if (opts.get) {
          const getTaskMode = await getMode(dir);
          const getOpCtx: OperationContext = {
            projectDir: resolve(dir),
            mode: getTaskMode === "saas" ? "saas" : "local",
            hookScope: handle.scope,
          };
          const getFields = opts.fields
            ? opts.fields
                .split(",")
                .map((f: string) => f.trim())
                .filter(Boolean)
            : [];
          if (resolveReadBackend(getTaskMode) === "remote") {
            // The linked board (backend signal, ticket la1kmhzlfbo368aor1497vnb).
            const getOnlineWorkspace = readProjectPointer(dir);
            // One detail request — never a (hydrated) whole-board fetch.
            // A 404 falls back to an UNHYDRATED listing for prefix
            // resolution only (--get accepts a unique prefix, resolved by
            // the ONE resolver `resolveSaasTaskId`: exact id wins, a unique
            // prefix resolves, an ambiguous prefix is E_AMBIGUOUS naming
            // the candidates — never a silent first-match); the matched
            // full id is then read back as one detail request. Any online
            // failure is reported with its status/path — the run never
            // silently falls back to the local store.
            const reportSaasReadError = (error: {
              code: string;
              message: string;
              status?: number;
              path?: string;
              serverCode?: string;
            }) => {
              const message = saasReadErrorMessage(error);
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  ...saasFailure(error),
                  message,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${message}`));
              }
              process.exitCode = ExitCode.GENERAL;
            };
            const detail = await fetchSaasTaskDetail(opts.get, dir);
            let saasTask: SaasTask | undefined;
            if (detail.ok) {
              saasTask = detail.data.task;
            } else if (detail.error.code !== "TASK_NOT_FOUND") {
              reportSaasReadError(detail.error);
              return;
            } else {
              const board = await fetchSaasTasks(getOnlineWorkspace?.id, {
                hydrate: false,
                projectDir: dir,
              });
              if (!board.ok) {
                reportSaasReadError(board.error);
                return;
              }
              const prefixResolved = resolveSaasTaskId(
                board.data.tasks,
                opts.get!,
              );
              if (!prefixResolved.ok) {
                if (prefixResolved.code === "E_AMBIGUOUS") {
                  if (opts.json) {
                    outputEnvelope({
                      ok: false,
                      code: prefixResolved.code,
                      message: prefixResolved.message,
                      suggestion:
                        "Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                      json: opts.json,
                    });
                  } else {
                    console.log(chalk.red(`✗ ${prefixResolved.message}`));
                    console.log(
                      chalk.dim(
                        "  Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                      ),
                    );
                  }
                  process.exitCode = ExitCode.USAGE;
                  return;
                }
                // TASK_NOT_FOUND: leave saasTask unset and fall through
                // to the TASK_NOT_FOUND branch below.
              } else {
                const match = board.data.tasks.find(
                  (t) => t.id === prefixResolved.id,
                );
                if (match && match.id !== opts.get) {
                  const resolved = await fetchSaasTaskDetail(match.id, dir);
                  if (!resolved.ok) {
                    // A 404 here (deleted between the two reads) is still a
                    // miss: leave saasTask unset and fall through to the
                    // TASK_NOT_FOUND branch below.
                    if (resolved.error.code !== "TASK_NOT_FOUND") {
                      reportSaasReadError(resolved.error);
                      return;
                    }
                  } else {
                    saasTask = resolved.data.task;
                  }
                } else if (match) {
                  // Exact id answered 404 above but the listing carries it
                  // (read-after-write race): render the listed row as-is.
                  saasTask = match;
                }
              }
            }
            if (!saasTask) {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "TASK_NOT_FOUND",
                  message: `Task not found: ${opts.get}`,
                  suggestion:
                    "Run 'vibeflow tasks' to see available task IDs.",
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ Task not found: ${opts.get}`));
              }
              process.exitCode = ExitCode.NOT_FOUND;
              return;
            }
            const cliStatus = toCliStatus(saasTask.status);
            if (opts.json) {
              const emittedTask = {
                ...saasTask,
                status: cliStatus,
                ...(saasTask.parentId !== undefined
                  ? { parentId: saasTask.parentId }
                  : {}),
                ...(saasTask.children !== undefined
                  ? { children: saasTask.children }
                  : {}),
              };
              outputEnvelope({
                ok: true,
                json: opts.json,
                // The detail contract (ticket 086b40aa) travels in the
                // envelope ONLY as the server sent it: a key the response
                // did not carry stays absent — never synthesised to
                // null/[] (a listing-row fallback has links[] but no
                // detail-relation fields, and null/children:[] would assert
                // facts the server never sent). (Local MCP get_task already
                // merges derived relations in operations.getTask — nothing
                // to change there.)
                // --fields: the LOCAL branch has always projected
                // (localGetJsonPayload); the online branch computed the
                // flag and dropped it — the same flag must mean the same
                // thing in both modes (ticket 13ab0652).
                payload: {
                  task:
                    getFields.length > 0
                      ? pickTaskFields(
                          // SAFETY: `emittedTask` is the online detail DTO
                          // with only `status` re-spelled to the CLI
                          // vocabulary; `pickTaskFields` reads the keys the
                          // local `Task` and the online DTO share (and
                          // `--fields` only ever names those), so the
                          // nominal DTO↔Task difference TypeScript cannot
                          // check cannot widen what the envelope emits.
                          emittedTask as unknown as Task,
                          getFields,
                        )
                      : emittedTask,
                  ...onlineBackendFields(
                    getOnlineWorkspace ?? {
                      id: "",
                      apiUrl: getApiUrl(),
                    },
                  ),
                },
              });
              return;
            }
            const colorFnSaas = STATUS_COLORS[cliStatus] ?? chalk.white;
            console.log(
              `  ${colorFnSaas(`[${cliStatus}]`)} ${chalk.bold(saasTask.title)}`,
            );
            console.log(
              chalk.dim(`    ${onlineModeTag(getOnlineWorkspace ?? { id: "" })}`),
            );
            console.log(chalk.dim(`    id:       ${saasTask.id}`));
            // The v0 view carries the stored annotation (ticket 9029e53c):
            // this line used to print a hardcoded "selector: /" and url was
            // never shown, so the human read disagreed with the board.
            const shownSelector =
              typeof saasTask.selector === "string" && saasTask.selector.length > 0
                ? saasTask.selector
                : "/";
            console.log(chalk.dim(`    selector: ${shownSelector}`));
            if (saasTask.url)
              console.log(chalk.dim(`    url:      ${saasTask.url}`));
            if (saasTask.type)
              console.log(chalk.dim(`    type:     ${saasTask.type}`));
            if (saasTask.priority)
              console.log(chalk.dim(`    priority: ${saasTask.priority}`));
            console.log(chalk.dim(`    created:  ${saasTask.createdAt}`));
            if (saasTask.description) {
              console.log(chalk.dim(`    description:`));
              for (const line of saasTask.description.split("\n"))
                console.log(chalk.dim(`      ${line}`));
            }
            if (saasTask.annotatedElementText) {
              console.log(
                chalk.dim(`    element text: ${saasTask.annotatedElementText}`),
              );
            }
            if (saasTask.branchName)
              console.log(chalk.dim(`    branch:   ${saasTask.branchName}`));
            const saasComments = [...(saasTask.comments ?? [])].sort(
              sortByCreatedAt,
            );
            if (saasComments.length > 0) {
              console.log(chalk.dim(`    comments (${saasComments.length}):`));
              for (const c of saasComments) {
                console.log(
                  chalk.dim(
                    `      [${c.author ?? "agent"}] ${c.createdAt}`,
                  ),
                );
                for (const line of c.body.split("\n"))
                  console.log(chalk.dim(`        ${line}`));
              }
            }
            if (saasTask.files && saasTask.files.length > 0) {
              console.log(
                chalk.dim(`    linked files (${saasTask.files.length}):`),
              );
              for (const f of saasTask.files) {
                // Cloud-only URL: getApiUrl() is the SaaS base → always
                // "cloud", so the legacy files path maps to /api/v0.
                const fileUrl =
                  f.url ??
                  `${getApiUrl()}${surfacePath("cloud", `/api/tasks/${saasTask.id}/files/${encodeURIComponent(f.name)}`)}`;
                console.log(chalk.dim(`      - ${f.name}  ${fileUrl}`));
                if (f.content) {
                  console.log(chalk.dim(`        ┌── content ──`));
                  for (const line of f.content.split("\n"))
                    console.log(chalk.dim(`        │  ${line}`));
                  console.log(chalk.dim(`        └─────────────`));
                }
              }
            }
            // ONLINE relations (ticket 086b40aa): rendered from the DETAIL
            // RESPONSE alone — one detail request, never a board listing or a
            // second fetch. A response carrying neither field may be an older
            // server OR the listing-row fallback (an exact-id 404 answered
            // from a current listing, which carries no detail relations) —
            // the cause is unproven, so one dim cause-neutral line says the
            // relations are unavailable in this response, never silence.
            if (!hasSaasDetailRelations(saasTask)) {
              console.log(
                chalk.dim(`    relations unavailable in this response`),
              );
            } else {
              for (const line of formatSaasDetailRelations(saasTask))
                console.log(chalk.dim(`    ${line}`));
            }
            const saasGetSettings = loadSettings(resolve(dir));
            const isResearch =
              (saasTask.type ?? "").toLowerCase() === "research";
            const isBug = (saasTask.type ?? "").toLowerCase() === "bug";
            printAgentInstructions({
              hasResearchTasks: isResearch,
              hasBugTasks: isBug,
              autoCommit: saasGetSettings.autoCommit,
              autoPush: saasGetSettings.autoPush,
              autoComment: saasGetSettings.autoComment,
              createBranch: saasGetSettings.createBranch,
              requireVerifyBeforeReview:
                saasGetSettings.requireVerifyBeforeReview,
            });
            return;
          }

          // ── Local mode: through the get_task operation ──────────────
          // Existence, prefix rule, and relations come from the operation
          // (same ports as MCP get_task). The one-id rule is enforced in
          // the local port itself now, so an ambiguous prefix refuses
          // here exactly as it does on the remote path.
          const getResult = await operations.getTask(getOpCtx, {
            id: opts.get!,
            ...(getFields.length > 0 ? { fields: getFields } : {}),
          });
          if (!getResult.ok) {
            const refusal = operationRefusalEnvelope(getResult.error);
            if (opts.json) {
              outputEnvelope({ ...refusal, json: opts.json });
            } else {
              console.log(chalk.red(`✗ ${refusal.message}`));
              if (refusal.suggestion) {
                console.log(chalk.dim(`  ${refusal.suggestion}`));
              }
            }
            process.exitCode = refusalExitCode(getResult.error.code);
            return;
          }
          const projectDir = resolve(dir);
          const config = readConfig(projectDir);
          const task = getResult.data as Task;
          // Mark task as opened by current user
          const currentUser = getCurrentUserId();
          markTaskOpened(projectDir, task.id, currentUser);

          // Display details through the read ports — the same authority
          // the operation read.
          const { store: getDisplayStore } = resolveReadPorts(getOpCtx);
          const structuredComments = (
            await getDisplayStore.listComments(projectDir, task.id)
          ).sort(sortByCreatedAt);
          const linkedFiles = (
            await getDisplayStore.listFiles(projectDir, task.id)
          ).map((f) => ({
            ...f,
            url: `http://localhost:${config.port}${f.url}`,
          }));
          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: localGetJsonPayload(task, getFields, {
                comments: structuredComments,
                files: linkedFiles,
              }),
            });
            return;
          }
          const colorFn = STATUS_COLORS[task.status] ?? chalk.white;
          const allTasks = await getDisplayStore.listTasks(projectDir);
          const agentMessage = renderTaskForAgent(
            task,
            findTaskFilePath(projectDir, task.id) ?? "(unknown)",
            structuredComments,
            linkedFiles,
            projectDir,
            allTasks,
          );
          // Prepend the colored status/title line, then print the rest dimmed
          const agentLines = agentMessage.split("\n");
          if (agentLines.length > 0) {
            const firstLine = agentLines[0];
            const match = firstLine.match(/^\[(\w+)\]\s+(.+)$/);
            if (match) {
              console.log(
                `  ${colorFn(`[${match[1]}]`)} ${chalk.bold(match[2])}`,
              );
            } else {
              console.log(chalk.dim(firstLine));
            }
            for (let i = 1; i < agentLines.length; i++) {
              console.log(chalk.dim(agentLines[i]));
            }
          }
          const localGetSettings = loadSettings(projectDir);
          const isLocalResearch =
            (task.type ?? "").toLowerCase() === "research";
          const isLocalBug = (task.type ?? "").toLowerCase() === "bug";
          printAgentInstructions({
            hasResearchTasks: isLocalResearch,
            hasBugTasks: isLocalBug,
            autoCommit: localGetSettings.autoCommit,
            autoPush: localGetSettings.autoPush,
            autoComment: localGetSettings.autoComment,
            createBranch: localGetSettings.createBranch,
            requireVerifyBeforeReview:
              localGetSettings.requireVerifyBeforeReview,
          });
          return;
        }

        // ── Next mode ──────────────────────────────────────────────────────
        if (opts.next) {
          const nextMode = await getMode(dir);
          if (nextMode === "saas") {
            // P3 (ticket 6452504d): the online claim goes through the shared
            // claimNextTask operation — exactly ONE versioned agent-claim
            // POST whose selection and write the server owns — never a
            // client-side list-then-PATCH. That read-then-write raced (two
            // agents could take the same task), ignored blockers/ancestry,
            // and could report success the remote refused.
            const nextSaasDir = resolve(dir);
            const nextSaasCtx: OperationContext = {
              projectDir: nextSaasDir,
              mode: "saas",
              userId: getGitUser(nextSaasDir).name,
              ...(isHookBypass(opts) ? { hookBypass: true as const } : {}),
              hookScope: handle.scope,
            };
            if (opts.type && !validateTypeFilter(opts.type, opts.json)) return;
            if (opts.user) {
              // The user hint still names unknown authors before claiming:
              // one unhydrated snapshot through the read ports (the same
              // authority the claim resolves through).
              const { store: nextSaasScopeStore } =
                resolveReadPorts(nextSaasCtx);
              const nextSaasScope = await nextSaasScopeStore.listTasks(
                nextSaasDir,
              );
              if (!validateUserFilter(opts.user, nextSaasScope, opts.json))
                return;
            }
            const nextSaasClaim = await operations.claimNextTask(
              nextSaasCtx,
              {
                type: opts.type as ClaimNextTaskInputType["type"],
                user: opts.user,
                tag: opts.tag,
                dryRun: opts.dryRun === true,
                override: opts.override === true,
              },
            );
            if (!nextSaasClaim.ok) {
              // A remote refusal travels verbatim (old-server, auth, scope,
              // transport) — never relabelled, never worked around.
              const refusal = operationRefusalEnvelope(nextSaasClaim.error);
              if (opts.json) {
                outputEnvelope({ ...refusal, json: opts.json });
              } else {
                console.log(chalk.red(`✗ ${refusal.message}`));
                if (refusal.suggestion) {
                  console.log(chalk.dim(`  ${refusal.suggestion}`));
                }
              }
              process.exitCode = refusalExitCode(nextSaasClaim.error.code);
              return;
            }
            const nextTask = nextSaasClaim.data;
            const nextSaasIsDryRun = opts.dryRun === true;
            const nextSaasChildClaim = (nextSaasClaim.steps ?? []).some(
              (s) => s.code === "CHILD_CLAIM",
            );
            if (!nextTask) {
              // "No work available" is a SUCCESS on both surfaces, so the
              // filter hints stay a human-mode nicety and the machine answer
              // is the SAME payload the local path emits.
              outputNothingToClaim(opts.json);
              if (opts.json) return;
              const filterHints = [
                opts.type && `type=${opts.type}`,
                opts.user && `user=${opts.user}`,
                opts.tag?.length && `tag=${opts.tag.join(",")}`,
              ].filter(Boolean);
              const suffix =
                filterHints.length > 0
                  ? ` matching ${filterHints.join(" ")}`
                  : "";
              console.log(
                chalk.dim(`No todo tasks found${suffix}. Nothing to work on.`),
              );
              return;
            }

            const nextSaasNextActions = nextSaasIsDryRun
              ? []
              : getNextActions("set-status:in-progress", nextTask.id);
            // Needs-attention (owner round 2): the shared claim operation
            // flags the payload when the claimed task carries the flag —
            // surface its notice here (payload + human line below); the
            // dynamic instruction line already rides instructions.
            const nextSaasAttention = (nextSaasClaim.steps ?? []).filter(
              (s) => s.code === ATTENTION_NOTICE_CODE,
            );
            // WHICH SOURCE NAMED US (ticket prrdscuqf4cr1rgwao81lc6b): present
            // only when the identity came from this project's live attach — the
            // one case that used to be a refusal, so nothing existing moves.
            const nextSaasIdentity = (nextSaasClaim.steps ?? []).filter(
              (s) => s.code === IDENTITY_NOTICE_CODE,
            );
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  task: nextTask,
                  next_actions: nextSaasNextActions,
                  childClaim: nextSaasChildClaim,
                  ...noticeFields([...nextSaasIdentity, ...nextSaasAttention]),
                  ...hookInstructionsField(nextSaasClaim.instructions),
                },
              });
              return;
            }

            const nextSettings = loadSettings(resolve(dir));
            const isResearch =
              (nextTask.type ?? "").toLowerCase() === "research";
            const isBug = (nextTask.type ?? "").toLowerCase() === "bug";
            printAgentInstructions({
              hasResearchTasks: isResearch,
              hasBugTasks: isBug,
              autoCommit: nextSettings.autoCommit,
              autoPush: nextSettings.autoPush,
              autoComment: nextSettings.autoComment,
              createBranch: nextSettings.createBranch,
              requireVerifyBeforeReview: nextSettings.requireVerifyBeforeReview,
            });
            printHookInstructions(nextSaasClaim.instructions, opts.json);

            // The claimed record arrives through the shared operation in the
            // local Task shape (mapped from the online row, status already
            // in-progress — a dry-run preview stays todo, which is how a
            // consumer tells nothing was written).
            console.log(
              nextSaasIsDryRun
                ? chalk.green.bold(
                    "▶ WOULD CLAIM (dry-run — nothing was written):",
                  )
                : chalk.green.bold(
                    "▶ NEXT TASK — Status moved to in-progress. Implement this now:",
                  ),
            );
            console.log();
            for (const notice of nextSaasIdentity)
              console.log(chalk.dim(`  ${notice.message}`));
            console.log(
              `  ${chalk.blue(`[${nextTask.status}]`)} ${chalk.bold(nextTask.title)}`,
            );
            console.log(chalk.dim(`    id:       ${nextTask.id}`));
            if (nextTask.type)
              console.log(chalk.dim(`    type:     ${nextTask.type}`));
            if (nextTask.priority)
              console.log(chalk.dim(`    priority: ${nextTask.priority}`));
            console.log(chalk.dim(`    created:  ${nextTask.created}`));
            if (nextSaasChildClaim) {
              const saasParentId = (nextTask.links ?? []).find(
                (l) => l.type === "parent",
              )?.taskId;
              console.log(
                chalk.yellow(
                  `  ⤷ CHILD CLAIM — no todo root was available, so this claims a todo child${saasParentId ? ` of ${saasParentId.slice(0, 8)}` : ""}.`,
                ),
              );
            }
            if (nextTask.description) {
              console.log(chalk.dim(`    description:`));
              for (const line of nextTask.description.split("\n"))
                console.log(chalk.dim(`      ${line}`));
            }
            const sortedNextComments = [...(nextTask.comments ?? [])].sort(
              sortByCreatedAt,
            );
            if (sortedNextComments.length > 0) {
              console.log(
                chalk.dim(`    comments (${sortedNextComments.length}):`),
              );
              for (const c of sortedNextComments) {
                console.log(chalk.dim(`      [${c.author}] ${c.createdAt}`));
                for (const line of c.text.split("\n"))
                  console.log(chalk.dim(`        ${line}`));
              }
            }
            console.log();
            if (!nextSaasIsDryRun) {
              console.log(
                chalk.yellow(
                  "  ⚡ This task is already in-progress. Implement it now and mark as review when done.",
                ),
              );
              for (const a of nextSaasAttention)
                console.log(chalk.yellow(`  ⚠ ${a.message}`));
              printNextHint(nextSaasNextActions);
            }
            return;
          }

          // ── Local next mode ──────────────────────────────────────────────
          // P3 (ticket 6452504d): the claim goes through the shared
          // claimNextTask operation (same primitive the MCP tool calls),
          // and the blocked/stranded/children context below derives from a
          // board snapshot read through the operation's ports — never a
          // second store read at this surface. The --user empty-list
          // validation pin (tasks-json-refusals) is preserved verbatim.
          const nextProjectDir = resolve(dir);
          if (opts.type && !validateTypeFilter(opts.type, opts.json)) return;
          if (opts.user && !validateUserFilter(opts.user, [], opts.json)) return;

          const nextClaimFilter = {
            type: opts.type as ClaimNextTaskInputType["type"],
            user: opts.user,
            tag: opts.tag,
          };
          const nextCtx: OperationContext = {
            projectDir: nextProjectDir,
            mode: "local",
            userId: getGitUser(nextProjectDir).name,
            ...(isHookBypass(opts) ? { hookBypass: true as const } : {}),
            hookScope: handle.scope,
          };
          const nextIsDryRun = opts.dryRun === true;
          const nextClaim = await operations.claimNextTask(nextCtx, {
            ...nextClaimFilter,
            dryRun: nextIsDryRun,
            override: opts.override === true,
          });
          if (!nextClaim.ok) {
            const refusal = operationRefusalEnvelope(nextClaim.error);
            if (opts.json) {
              outputEnvelope({ ...refusal, json: opts.json });
            } else {
              console.log(chalk.red(`✗ ${refusal.message}`));
              if (refusal.suggestion) {
                console.log(chalk.dim(`  ${refusal.suggestion}`));
              }
            }
            process.exitCode = refusalExitCode(nextClaim.error.code);
            return;
          }
          // Roots first is the operation's two-phase shape (rootsOnly claim,
          // live-children fallback saying so explicitly) — the root is the
          // unit of work, so a todo child parented under non-todo work is
          // never invisible (revised rule — see the --next help text).
          const nextUpdated = nextClaim.data;
          const nextIsChildClaim = (nextClaim.steps ?? []).some(
            (s) => s.code === "CHILD_CLAIM",
          );

          // Blocked candidates the claim above skipped: every filter-matching
          // todo whose `blocks` link points at unfinished work. Computed AFTER
          // the claim, so the just-claimed task (now in-progress) is excluded
          // and the remainder is exactly what `--next` refused to hand out.
          // Only `done` satisfies a link — `review` is NOT done. The snapshot
          // comes from the read ports (same authority the operation read),
          // and the policy itself is the shared selector module.
          const { store: nextDisplayStore } = resolveReadPorts(nextCtx);
          const nextBoard = await nextDisplayStore.listTasks(nextProjectDir);
          const nextBlocked = collectBlockedCandidates(
            nextBoard,
            nextClaimFilter,
          );
          const formatBlockedLine = (b: {
            task: { id: string; title: string };
            blockers: { id: string; title: string; status: string }[];
          }): string =>
            `${b.task.id.slice(0, 8)} ${b.task.title} — blocked by ${b.blockers
              .map((bl) => `${bl.id.slice(0, 8)} ${bl.title} [${bl.status}]`)
              .join(", ")}`;
          // Stranded candidates the claim above refused: filter-matching
          // todo children whose parent chain is not live work (backlog/done
          // parent, or a dangling link). Owner rule (ticket 4ab7104a): these
          // are never claimed by the fallback, and they are named here so
          // the refusal is visible — silence would make them unreachable
          // (root-only listing hides children, --next will not take them).
          // A backlog parent still shows its children locally (`tasks --get
          // <id>` ends with "children (n):"), so the unit stays actionable
          // by hand: move the parent to todo, or claim the child by id.
          const nextStranded = collectStrandedCandidates(
            nextBoard,
            nextClaimFilter,
          );
          const nextBlockedPayload = nextBlocked.map((b) => ({
            id: b.task.id,
            title: b.task.title,
            blockedBy: b.blockers.map((bl) => ({
              id: bl.id,
              title: bl.title,
              status: bl.status,
            })),
          }));

          if (!nextUpdated) {
            const nextHasStranded = nextStranded.length > 0;
            if (nextBlocked.length > 0 || nextHasStranded) {
              // Every remaining candidate is blocked or stranded: claim
              // nothing and say so explicitly — "all work is blocked" and
              // "only stranded children remain" must each read differently
              // from "no work".
              if (opts.json) {
                outputEnvelope({
                  ok: true,
                  json: true,
                  payload: {
                    task: null,
                    next_actions: [],
                    ...(nextBlocked.length > 0
                      ? {
                          blocked: nextBlockedPayload,
                          allBlocked: nextBlocked.length > 0 && !nextHasStranded,
                        }
                      : {}),
                    ...(nextHasStranded ? { stranded: nextStranded } : {}),
                  },
                });
                return;
              }
              if (nextBlocked.length > 0) {
                console.log(
                  chalk.yellow(
                    `All remaining todo tasks are blocked (${nextBlocked.length}) — nothing claimed:`,
                  ),
                );
                for (const b of nextBlocked)
                  console.log(chalk.dim(`    • ${formatBlockedLine(b)}`));
              }
              if (nextHasStranded) {
                console.log(
                  chalk.yellow(
                    `  ⊘ skipped ${nextStranded.length} stranded todo child${nextStranded.length === 1 ? "" : "ren"} (parent not live work, not claimed):`,
                  ),
                );
                for (const s of nextStranded)
                  console.log(
                    chalk.dim(
                      `    • ${s.id.slice(0, 8)} ${s.title} — parent ${s.parentId?.slice(0, 8) ?? "?"} ${s.parentTitle} [${s.parentStatus ?? "missing"}]`,
                    ),
                  );
                console.log(
                  chalk.dim(
                    `    Move the parent to todo, or claim the child by id.`,
                  ),
                );
              }
              return;
            }
            // A filter that matched nothing lands HERE too — same success,
            // same payload, no special case.
            outputNothingToClaim(opts.json);
            if (opts.json) return;
            const filterHints = [
              opts.type && `type=${opts.type}`,
              opts.user && `user=${opts.user}`,
              opts.tag?.length && `tag=${opts.tag.join(",")}`,
            ].filter(Boolean);
            const suffix =
              filterHints.length > 0
                ? ` matching ${filterHints.join(" ")}`
                : "";
            console.log(
              chalk.dim(`No todo tasks found${suffix}. Nothing to work on.`),
            );
            return;
          }

          // A claim IS a mutation: the `task.claim` after-hook below records
          // the confirmed effect on the invocation scope, and the wrapper
          // projects it into the one notification event (ticket ecba6126).

          // A dry-run preview names the task but writes nothing: no
          // next actions (there is nothing to act on yet) and no
          // "moved to in-progress" wording below — the previewed record
          // stays todo, which is how a consumer tells nothing was claimed.
          const nextLocalNextActions = nextIsDryRun
            ? []
            : getNextActions("set-status:in-progress", nextUpdated.id);
          // The root is the unit of work: report its children and their
          // statuses alongside it, so the agent can see what remains without a
          // second call. Empty for a childless root. For a child claim the
          // useful context runs the other way — the parent it was taken from.
          // Reuses the port snapshot above (no second store read).
          const nextLocalChildren = summariseChildren(
            nextBoard,
            nextUpdated.id,
          );
          const nextClaimedParent: {
            id: string;
            title: string;
            status?: string;
          } | null = nextIsChildClaim
            ? (() => {
                const pid = getParentId(nextUpdated);
                if (!pid) return null;
                const p = nextBoard.find((t) => t.id === pid);
                return p
                  ? { id: p.id, title: p.title, status: p.status as string }
                  : { id: pid, title: "(not found)" };
              })()
            : null;
          // Needs-attention (owner round 2): same surfacing as the saas
          // --next path above — the shared claim operation flags the
          // payload when the claimed task carries the flag.
          const nextLocalAttention = (nextClaim.steps ?? []).filter(
            (s) => s.code === ATTENTION_NOTICE_CODE,
          );
          // Same provenance line as the online branch: `identity: attach` when
          // the name came from this project's attach rather than the env var.
          const nextLocalIdentity = (nextClaim.steps ?? []).filter(
            (s) => s.code === IDENTITY_NOTICE_CODE,
          );
          if (opts.json) {
            const nextLocalPayload: Record<string, unknown> = {
              task: nextUpdated,
              next_actions: nextLocalNextActions,
              childClaim: nextIsChildClaim,
              ...noticeFields([...nextLocalIdentity, ...nextLocalAttention]),
            };
            if (nextBlockedPayload.length > 0) {
              nextLocalPayload.blocked = nextBlockedPayload;
            }
            if (nextStranded.length > 0) {
              nextLocalPayload.stranded = nextStranded;
            }
            if (nextLocalChildren.length > 0) {
              nextLocalPayload.children = nextLocalChildren;
            }
            if (nextClaimedParent) {
              nextLocalPayload.parent = nextClaimedParent;
            }
            Object.assign(
              nextLocalPayload,
              hookInstructionsField(nextClaim.instructions),
            );
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: nextLocalPayload,
            });
            return;
          }

          const nextLocalSettings = loadSettings(nextProjectDir);
          const isLocalNextResearch =
            (nextUpdated.type ?? "").toLowerCase() === "research";
          const isLocalNextBug =
            (nextUpdated.type ?? "").toLowerCase() === "bug";
          printAgentInstructions({
            hasResearchTasks: isLocalNextResearch,
            hasBugTasks: isLocalNextBug,
            autoCommit: nextLocalSettings.autoCommit,
            autoPush: nextLocalSettings.autoPush,
            autoComment: nextLocalSettings.autoComment,
            createBranch: nextLocalSettings.createBranch,
            requireVerifyBeforeReview:
              nextLocalSettings.requireVerifyBeforeReview,
          });
          printHookInstructions(nextClaim.instructions, opts.json);

          const config = readConfig(nextProjectDir);
          // Display details through the read ports (same authority the
          // operation read — the get-task precedent), reusing the board
          // snapshot above for relations instead of a third store read.
          const structuredComments = (
            await nextDisplayStore.listComments(nextProjectDir, nextUpdated.id)
          ).sort(sortByCreatedAt);
          const linkedFiles = (
            await nextDisplayStore.listFiles(nextProjectDir, nextUpdated.id)
          ).map((f) => ({
            ...f,
            url: `http://localhost:${config.port}${f.url}`,
          }));
          const nextLocalFilePath =
            findTaskFilePath(nextProjectDir, nextUpdated.id) ?? "";
          const agentMessage = renderTaskForAgent(
            nextUpdated,
            nextLocalFilePath,
            structuredComments,
            linkedFiles,
            nextProjectDir,
            nextBoard,
          );

          console.log(
            nextIsDryRun
              ? chalk.green.bold(
                  "▶ WOULD CLAIM (dry-run — nothing was written):",
                )
              : chalk.green.bold(
                  "▶ NEXT TASK — Status moved to in-progress. Implement this now:",
                ),
          );
          console.log();
          for (const notice of nextLocalIdentity)
            console.log(chalk.dim(`  ${notice.message}`));
          if (nextBlocked.length > 0) {
            // Name what the claim skipped, with numbers: invisibility is
            // the bug being fixed, so silence here is not acceptable.
            console.log(
              chalk.yellow(
                `  ⊘ skipped ${nextBlocked.length} blocked task${nextBlocked.length === 1 ? "" : "s"} (still todo, not claimed):`,
              ),
            );
            for (const b of nextBlocked)
              console.log(chalk.dim(`    • ${formatBlockedLine(b)}`));
            console.log();
          }
          if (nextStranded.length > 0) {
            // Name the children the fallback refused: a stranded todo is
            // not claimable until its parent returns to live work — say so
            // with the remedy, so the refusal never reads as invisibility.
            console.log(
              chalk.yellow(
                `  ⊘ skipped ${nextStranded.length} stranded todo child${nextStranded.length === 1 ? "" : "ren"} (parent not live work, not claimed):`,
              ),
            );
            for (const s of nextStranded)
              console.log(
                chalk.dim(
                  `    • ${s.id.slice(0, 8)} ${s.title} — parent ${s.parentId?.slice(0, 8) ?? "?"} ${s.parentTitle} [${s.parentStatus ?? "missing"}]`,
                ),
              );
            console.log(
              chalk.dim(
                `    Move the parent to todo, or claim the child by id.`,
              ),
            );
            console.log();
          }
          if (nextIsChildClaim && nextClaimedParent) {
            // Unambiguous: this run claimed a CHILD, not a root — name the
            // parent and its status so the agent knows which unit it sliced off.
            const claimedParentStatus = nextClaimedParent.status
              ? ` [${nextClaimedParent.status}]`
              : "";
            console.log(
              chalk.yellow(
                `  ⤷ CHILD CLAIM — no todo root was available, so this claims a todo child of ${nextClaimedParent.id.slice(0, 8)}${claimedParentStatus}.`,
              ),
            );
            console.log();
          }
          const agentLines = agentMessage.split("\n");
          if (agentLines.length > 0) {
            const match = agentLines[0].match(/^\[(\w+)\]\s+(.+)$/);
            if (match) {
              console.log(
                `  ${chalk.blue(`[${match[1]}]`)} ${chalk.bold(match[2])}`,
              );
            } else {
              console.log(chalk.dim(agentLines[0]));
            }
            for (let i = 1; i < agentLines.length; i++) {
              console.log(chalk.dim(agentLines[i]));
            }
          }
          console.log();
          // The root is the unit of work — surface its children and their statuses
          // so the agent sees what remains without a second call.
          if (nextLocalChildren.length > 0) {
            const doneCount = nextLocalChildren.filter(
              (c) => c.status === "done",
            ).length;
            console.log(
              chalk.bold(
                `  ↓ ${nextLocalChildren.length} child task${nextLocalChildren.length === 1 ? "" : "s"} (${doneCount} done)`,
              ),
            );
            for (const child of nextLocalChildren) {
              const statusColour =
                child.status === "done"
                  ? chalk.green
                  : child.status === "in-progress"
                    ? chalk.blue
                    : chalk.dim;
              console.log(
                `    ${statusColour(`[${child.status}]`)} ${chalk.dim(child.id)} ${child.title}`,
              );
            }
            console.log();
          }
          if (!nextIsDryRun) {
            console.log(
              chalk.yellow(
                "  ⚡ This task is already in-progress. Implement it now and mark as review when done.",
              ),
            );
            for (const a of nextLocalAttention)
              console.log(chalk.yellow(`  ⚠ ${a.message}`));
            printNextHint(nextLocalNextActions);
          }
          return;
        }

        // ── Add mode ───────────────────────────────────────────────────────
        if (opts.add) {
          if (!opts.title?.trim()) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message: "--title is required with --add",
              suggestion:
                'Example: vibeflow tasks --add --title "Fix CTA spacing" --description "Button overflows on mobile"',
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }

          // ── Annotation fields (--url / --selector / --sort-key) ───────
          // Resolved ONCE, here, so the dry-run preview and the real write
          // below cannot drift apart: a preview that omits a field the write
          // sets is a lie. `selector` keeps its historic "/" default when
          // the flag is absent (and falls back to it for a blank value), so
          // an `--add` with no annotation flags writes byte-identical JSON to
          // before. A malformed --url is refused with the same E_USAGE
          // envelope --parent uses for a dangling target, before anything is
          // written.
          const url = opts.url?.trim();
          const selector = opts.selector?.trim() || "/";
          const sortKey = opts.sortKey?.trim();
          if (url && !isParsableUrl(url)) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message: `Invalid --url: "${opts.url}"`,
              suggestion:
                '--url must be a full URL including the scheme (example: vibeflow tasks --add --title "Fix CTA spacing" --url https://example.com/pricing --selector "#cta")',
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }

          const addMode = await getMode(dir);

          // ── The shape of a DECOMPOSED CHILD (workflow §12.1 stage 4; ticket
          // ovji0sfj2) ─────────────────────────────────────────────────────
          // Stage 4 promises every child the orchestrator creates is a child of
          // the epic, assigned, `todo`, and carries an outcome / constraints /
          // acceptance / evidence shape. That promise used to be prose only, so
          // the only way to keep it was to remember it. The checker is shared
          // (`core/agents/decompose.ts`), runs BEFORE the dry-run preview and
          // before either write — a preview that blessed a child the write
          // refuses is the same lie as a refusal that names the wrong reason —
          // and answers with a CODE per missing piece instead of one sentence.
          //
          // `--assignee` with `--add` is the create-time setter (the same
          // double meaning `--type` and `--tag` already carry). It is refused
          // on a hosted board because the v0 create contract has no assignee
          // field: a child created "assigned" that lands unassigned is exactly
          // the invisible work this ticket exists to stop.
          const addAssigneeGiven = (opts.assignee ?? "").trim() !== "";
          const validAddStatuses = [
            "backlog",
            "todo",
            "in-progress",
            "review",
            "done",
          ];
          // The canonical spelling the write stores — never the raw flag, so
          // `--assignee "  ADA "` and `ada` are one agent on the ticket too.
          let addAssigneeName: string | undefined;
          if (opts.decompose || addAssigneeGiven) {
            if (addMode === "saas") {
              outputEnvelope({
                ok: false,
                code: "ASSIGNEE_ONLINE_UNSUPPORTED",
                message:
                  "The online create contract has no assignee field, so this ticket would land unassigned while the command reported success.",
                suggestion:
                  "Create it on a local board with --assignee (which guarantees the child's shape), or create it here and assign it on the board afterwards (the hosted `delegate_task`).",
                json: opts.json,
              });
              process.exitCode = ExitCode.USAGE;
              return;
            }
            const addProjectDir = resolve(dir);
            const addRoster = listAgents(addProjectDir).map((a) => a.name);
            // An unknown name is refused even WITHOUT --decompose: `--assignee`
            // writes the same field `delegate_task` writes, and a name nothing
            // can claim is invisible work on any path. WITH --decompose the
            // shape checker owns the name (`DECOMPOSE_UNKNOWN_ASSIGNEE`), so the
            // decomposed caller gets the refusal that also says what a child
            // needs — one code per situation, never two names for one mistake.
            const resolvedAssignee = addAssigneeGiven
              ? findAgentByName(addProjectDir, opts.assignee ?? "")
              : null;
            if (addAssigneeGiven && resolvedAssignee === null && !opts.decompose) {
              outputEnvelope({
                ok: false,
                code: "AGENT_NOT_FOUND",
                message: `No agent named "${opts.assignee}" in this project.`,
                suggestion:
                  addRoster.length === 0
                    ? "Register it first: vibeflow agents add --name <name> (an assignment to nobody is invisible work)."
                    : `Registered here: ${addRoster.join(", ")}. Register another with 'vibeflow agents add --name <name>', or pass one of these.`,
                json: opts.json,
              });
              process.exitCode = ExitCode.USAGE;
              return;
            }
            if (resolvedAssignee !== null) {
              addAssigneeName = resolvedAssignee.name;
            }
            if (opts.decompose) {
              const shapeRefusal = checkDecomposedChild(
                {
                  parentId:
                    typeof opts.parent === "string" ? opts.parent : "",
                  assignee: opts.assignee ?? "",
                  status: validAddStatuses.includes(opts.setStatus ?? "")
                    ? (opts.setStatus as string)
                    : "todo",
                  description: opts.description ?? "",
                },
                addRoster,
              );
              if (shapeRefusal !== null) {
                outputEnvelope({
                  ok: false,
                  code: shapeRefusal.code,
                  message: shapeRefusal.message,
                  suggestion: shapeRefusal.suggestion,
                  json: opts.json,
                });
                process.exitCode = ExitCode.USAGE;
                return;
              }
            }
          }

          if (addMode === "saas") {
            // Online parent links (parity with hosted MCP create_task):
            // the v0 POST body carries `links`, and a parent entry is the
            // online spelling of the local `--parent` flag. The raw value
            // is resolved against the online board BEFORE the POST — a
            // prefix must name the task it means (exact id wins, a unique
            // prefix resolves, anything else is refused here) so a
            // user-supplied prefix is never passed through to the server
            // unresolved. A dangling target is refused here with
            // INVALID_LINKS — a dangling parent is a LINK problem, so the
            // CLI's client-side pre-check (better message, no round trip)
            // reports the same code the server answers for the same
            // mistake (and the same code every other surface reports).
            // Detail-first: a FULL
            // parent id hits one GET and never enumerates the board; only
            // a 404 falls back to ONE listing for prefix resolution.
            let addLinks: Array<{ taskId: string; type: string }> | undefined;
            const addWorkspace = readProjectPointer(dir);
            if (typeof opts.parent === "string") {
              const addParentProbe = await fetchSaasTaskDetail(opts.parent, dir);
              if (addParentProbe.ok) {
                addLinks = [
                  { taskId: addParentProbe.data.task.id, type: "parent" },
                ];
              } else if (addParentProbe.error.code !== "TASK_NOT_FOUND") {
                const addParentReadMessage = saasReadErrorMessage(
                  addParentProbe.error,
                );
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    ...saasFailure(addParentProbe.error),
                    message: `Unable to resolve parent ${opts.parent} in the online board (${addParentReadMessage}).`,
                    json: opts.json,
                  });
                } else {
                  console.log(
                    chalk.red(
                      `✗ Unable to resolve parent ${opts.parent} in the online board (${addParentReadMessage}).`,
                    ),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
                return;
              } else {
                const addBoard = await fetchSaasTasks(addWorkspace?.id, {
                  hydrate: false,
                  projectDir: dir,
                });
                if (!addBoard.ok) {
                  const addParentReadMessage = saasReadErrorMessage(
                    addBoard.error,
                  );
                  if (opts.json) {
                    outputEnvelope({
                      ok: false,
                      ...saasFailure(addBoard.error),
                      message: `Unable to resolve parent ${opts.parent} in the online board (${addParentReadMessage}).`,
                      json: opts.json,
                    });
                  } else {
                    console.log(
                      chalk.red(
                        `✗ Unable to resolve parent ${opts.parent} in the online board (${addParentReadMessage}).`,
                      ),
                    );
                  }
                  process.exitCode = ExitCode.GENERAL;
                  return;
                }
                const addResolved = resolveSaasTaskId(
                  addBoard.data.tasks,
                  opts.parent,
                );
                if (!addResolved.ok) {
                  if (addResolved.code === "TASK_NOT_FOUND") {
                    const addParentMessage = `Parent task not found: ${opts.parent}`;
                    if (opts.json) {
                      outputEnvelope({
                        ok: false,
                        code: "INVALID_LINKS",
                        message: addParentMessage,
                        suggestion:
                          "Run 'vibeflow tasks' to see available task IDs.",
                        json: opts.json,
                      });
                    } else {
                      console.log(chalk.red(`✗ ${addParentMessage}`));
                      console.log(
                        chalk.dim(
                          "  Run 'vibeflow tasks' to see available task IDs.",
                        ),
                      );
                    }
                    process.exitCode = ExitCode.GENERAL;
                  } else {
                    if (opts.json) {
                      outputEnvelope({
                        ok: false,
                        code: addResolved.code,
                        message: addResolved.message,
                        suggestion:
                          "Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                        json: opts.json,
                      });
                    } else {
                      console.log(chalk.red(`✗ ${addResolved.message}`));
                      console.log(
                        chalk.dim(
                          "  Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                        ),
                      );
                    }
                    process.exitCode = ExitCode.USAGE;
                  }
                  return;
                }
                addLinks = [{ taskId: addResolved.id, type: "parent" }];
              }
            }
            const validSaasStatuses = [
              "backlog",
              "todo",
              "in-progress",
              "review",
              "done",
            ];
            const saasStatus = validSaasStatuses.includes(opts.setStatus ?? "")
              ? opts.setStatus
              : "todo";
            const newId = generateTaskId();
            if (opts.dryRun) {
              const dryTask = {
                id: newId,
                title: opts.title.trim(),
                description: opts.description?.trim() ?? "",
                status: saasStatus,
                boardId: addWorkspace?.id,
                ...(addLinks ? { links: addLinks } : {}),
              };
              if (opts.json) {
                outputEnvelope({
                  ok: true,
                  json: opts.json,
                  payload: {
                    dryRun: true,
                    action: "create",
                    task: dryTask,
                    next_actions: getNextActions("add", newId),
                    ...onlineBackendFields(
                      addWorkspace ?? { id: "", apiUrl: getApiUrl() },
                    ),
                  },
                });
              } else {
                console.log(chalk.yellow("  [dry-run] Would create task:"));
                console.log(
                  chalk.dim(
                    `    ${onlineModeTag(addWorkspace ?? { id: "" })}`,
                  ),
                );
                console.log(chalk.dim(`    title:  ${dryTask.title}`));
                console.log(chalk.dim(`    status: ${dryTask.status}`));
                if (addLinks)
                  console.log(
                    chalk.dim(`    parent: ${addLinks[0].taskId}`),
                  );
                if (dryTask.description)
                  console.log(
                    chalk.dim(`    description: ${dryTask.description}`),
                  );
                printNextHint(getNextActions("add", newId));
              }
              return;
            }
            // Pre-gate (Stage 2, ADR-0006): INTENT payload (no generated
            // id); runs after the dry-run return, before the POST.
            // Deny/timeout/garbage/trust-fail BLOCKS with the existing
            // refusal shape + non-zero exit.
            let saasAddGateInstructions: string[] = [];
            {
              const { emitBeforeHook, beforeGateRefusal } = await import(
                "./core/hooks/emit.js"
              );
              const saasAddGate = await emitBeforeHook(
                { projectDir: resolve(dir), mode: "saas" },
                handle.scope,
                "task.create",
                {
                  payload: {
                    title: opts.title.trim(),
                    ...(opts.description !== undefined
                      ? { description: opts.description.trim() }
                      : {}),
                    status: saasStatus,
                    // Intent parity with the operations create gate — the
                    // online `--add` carries the same annotation fields
                    // (ticket 684114fb).
                    ...(opts.type ? { type: opts.type } : {}),
                    ...(opts.priority ? { priority: opts.priority } : {}),
                    ...(opts.tag?.length ? { tags: opts.tag } : {}),
                  },
                  task: {
                    title: opts.title.trim(),
                    ...(opts.description !== undefined
                      ? { description: opts.description.trim() }
                      : {}),
                    status: saasStatus as "todo",
                  },
                  bypass: isHookBypass(opts),
                  command: "tasks --add",
                },
              );
              if (!saasAddGate.allowed) {
                const refusal = beforeGateRefusal(saasAddGate);
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: refusal.code,
                    message: refusal.message,
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${refusal.message}`));
                }
                process.exitCode = refusalExitCode(refusal.code);
                return;
              }
              if (saasAddGate.instructions.length > 0)
                saasAddGateInstructions = [...saasAddGate.instructions];
            }
            const saasCreated = await createSaasTask({
              // NO client-minted id (ticket 73cb9048): identity is
              // server-stamped on the v0 create contract, exactly as the
              // hosted MCP create already behaves. Sending one let a route
              // that echoes the body answer with an id the board never
              // minted, and the printed "created" id then resolved to
              // nothing. `newId` stays the DRY-RUN preview's placeholder.
              title: opts.title.trim(),
              description: opts.description?.trim(),
              status: saasStatus,
              // Same annotations the local `--add` stores (ticket 684114fb):
              // these flags used to be parsed, validated and then silently
              // dropped on the online path. selector mirrors local (the
              // historic "/" default); sortKey stays local-only — no v0
              // column, and an extra key trips the strict record schema
              // (c0557b6c).
              ...(opts.type ? { type: opts.type } : {}),
              ...(opts.priority ? { priority: opts.priority } : {}),
              ...(opts.tag?.length ? { tags: opts.tag } : {}),
              ...(url ? { url } : {}),
              selector,
              boardId: addWorkspace?.id,
              ...(addLinks ? { links: addLinks } : {}),
              projectDir: dir,
            });
            if (!saasCreated.ok) {
              // A structured backend refusal (e.g. INVALID_LINKS for a
              // dangling parent) is the server's answer, not an outage —
              // surface its code verbatim so CLI-online and hosted MCP
              // refuse identically instead of hiding behind
              // E_BACKEND_UNAVAILABLE ("retry" would never fix it).
              // INVALID_RESPONSE (ticket 73cb9048) is the same shape from
              // the client side: a 2xx whose body names no task is a
              // refusal, never a `✓ Task created` line with an id nothing
              // can resolve.
              const createErr = saasCreated.error;
              const createRefusalCode =
                createErr.serverCode ??
                (createErr.code === "INVALID_RESPONSE"
                  ? createErr.code
                  : undefined);
              // Ticket 5094958f: the generic branch used to discard the
              // HTTP status (and any non-JSON body head) — a proxy 502 HTML
              // page or an empty body surfaced as a bare "Failed to create"
              // with nothing to diagnose. Name status + path + head here;
              // a true transport failure (no status) keeps the old message
              // and the connection hint verbatim.
              const createWhere =
                typeof createErr.status === "number"
                  ? `HTTP ${createErr.status}${createErr.path ? ` ${createErr.path}` : ""}`
                  : null;
              const createHead =
                typeof createErr.bodyHead === "string" &&
                createErr.bodyHead.length > 0
                  ? ` — response head: ${createErr.bodyHead}`
                  : "";
              // Deadline marker (ticket d13fa9f5): a timed-out POST names
              // the phase and budget; refused connections keep the exact
              // bare wording the refusals suite asserts.
              const createTimeout = saasCreated.error.timeout ?? null;
              const createGenericMessage =
                createWhere !== null
                  ? `Failed to create task in online board (${createWhere}${createHead}).`
                  : createTimeout !== null
                    ? `Failed to create task in online board (timed out after ${createTimeout.timeoutMs} ms during ${createTimeout.phase}).`
                    : "Failed to create task in online board.";
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  ...(createRefusalCode
                    ? {
                        code: createRefusalCode,
                        message: saasCreated.error.message,
                      }
                    : {
                        ...saasFailure(saasCreated.error),
                        message: createGenericMessage,
                      }),
                  json: opts.json,
                });
              } else if (createRefusalCode) {
                console.log(chalk.red(`✗ ${saasCreated.error.message}`));
              } else {
                console.log(chalk.red(`✗ ${createGenericMessage}`));
                if (createWhere === null) {
                  console.log(
                    chalk.yellow(
                      "  Check your connection or run 'vibeflow login'.",
                    ),
                  );
                }
              }
              process.exitCode = ExitCode.GENERAL;
              return;
            }
            const saasCreatedTask = saasCreated.data;
            const addNextActions = getNextActions("add", saasCreatedTask.id);
            // After-hook (Stage 1, ADR-0006): online create confirmed.
            // Generic contract (ticket 431ee1c0): the AFTER envelope
            // carries the CONFIRMED server record as `task` (mapped onto
            // the local shape; the minimal legacy payload above is
            // untouched). The mapper only refuses a row missing
            // id/title/createdAt — the fallback keeps the confirmed
            // id/title/status rather than a null.
            const saasAddInstructions = [
              ...saasAddGateInstructions,
              ...(await emitAfterHook(
                { projectDir: resolve(dir), mode: "saas" },
                handle.scope,
                "task.create",
                {
                  task: {
                    id: saasCreatedTask.id,
                    title: saasCreatedTask.title,
                    status: String(saasCreatedTask.status),
                  },
                },
                undefined,
                {
                  task:
                    toLocalTask(saasCreatedTask) ?? {
                      id: saasCreatedTask.id,
                      title: saasCreatedTask.title,
                      status: toCliStatus(saasCreatedTask.status) as TaskStatus,
                    },
                },
              )),
            ];
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  task: saasCreatedTask,
                  next_actions: addNextActions,
                  ...onlineBackendFields(
                    addWorkspace ?? { id: "", apiUrl: getApiUrl() },
                  ),
                  ...hookInstructionsField(saasAddInstructions),
                },
              });
            } else {
              console.log(
                chalk.green(`✓ Task created: ${saasCreatedTask.title}`) +
                  chalk.dim(`  ${onlineModeTag(addWorkspace ?? { id: "" })}`),
              );
              console.log(
                chalk.dim(
                  `  id: ${saasCreatedTask.id} | status: ${toCliStatus(saasCreatedTask.status)}`,
                ),
              );
              printHookInstructions(saasAddInstructions, opts.json);
              printNextHint(addNextActions);
            }
            return;
          }

          const projectDir = resolve(dir);
          ensureTaskDirs(projectDir);
          const validStatuses = [
            "backlog",
            "todo",
            "in-progress",
            "review",
            "done",
          ];
          const status = validStatuses.includes(opts.setStatus ?? "")
            ? (opts.setStatus as TaskStatus)
            : "todo";

          // ── Parent link (--parent) ─────────────────────────────────────
          // ONE id rule (`resolveSaasTaskId`, shared with --get/--edit/--delete
          // and the online --parent path): exact id wins, a UNIQUE prefix
          // resolves, an ambiguous prefix is E_AMBIGUOUS naming the
          // candidates — never a silent first-match. A brand-new task has
          // no id yet, so self-link, duplicate and cycle are structurally
          // impossible (see report).
          let parentId: string | undefined;
          if (typeof opts.parent === "string") {
            const rawParent = opts.parent;
            const parentResolved = resolveSaasTaskId(
              listTasks(projectDir).map((t) => ({ id: t.id, title: t.title })),
              rawParent,
            );
            if (!parentResolved.ok) {
              if (parentResolved.code === "E_AMBIGUOUS") {
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: parentResolved.code,
                    message: parentResolved.message,
                    suggestion:
                      "Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${parentResolved.message}`));
                  console.log(
                    chalk.dim(
                      "  Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                    ),
                  );
                }
                process.exitCode = ExitCode.USAGE;
              } else {
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    // A dangling parent is a LINK problem: INVALID_LINKS on
                    // every surface (same code the hosted backend and the
                    // MCP path answer for the same mistake). Wording stays
                    // human-friendly; only the code is unified.
                    code: "INVALID_LINKS",
                    message: `Parent task not found: ${rawParent}`,
                    suggestion: "Run 'vibeflow tasks' to see available task IDs.",
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ Parent task not found: ${rawParent}`));
                  console.log(
                    chalk.dim("  Run 'vibeflow tasks' to see available task IDs."),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
              }
              return;
            }
            parentId = parentResolved.id;
          }

          if (opts.dryRun) {
            const dryId = generateTaskId();
            const dryTask = {
              id: dryId,
              title: opts.title.trim(),
              description: opts.description?.trim() ?? "",
              status,
              ...(url ? { url } : {}),
              selector,
              ...(sortKey ? { sortKey } : {}),
              ...(parentId
                ? { links: [{ taskId: parentId, type: "parent" as const }] }
                : {}),
              // The assignee the write below stores (a decomposed child is
              // created owned, not assigned in a second act).
              ...(addAssigneeName ? { agent: addAssigneeName } : {}),
            };
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  action: "create",
                  task: dryTask,
                  next_actions: getNextActions("add", dryId),
                },
              });
            } else {
              console.log(chalk.yellow("  [dry-run] Would create task:"));
              console.log(chalk.dim(`    title:  ${dryTask.title}`));
              console.log(chalk.dim(`    status: ${dryTask.status}`));
              if (dryTask.description)
                console.log(
                  chalk.dim(`    description: ${dryTask.description}`),
                );
              // Only shown when the flags were passed, so the pre-existing
              // preview output is unchanged for an unannotated --add.
              if (dryTask.url)
                console.log(chalk.dim(`    url:      ${dryTask.url}`));
              if (selector !== "/")
                console.log(chalk.dim(`    selector: ${selector}`));
              if (dryTask.sortKey)
                console.log(chalk.dim(`    sortKey:  ${dryTask.sortKey}`));
              if (addAssigneeName)
                console.log(chalk.dim(`    assignee: ${addAssigneeName}`));
              printNextHint(getNextActions("add", dryId));
            }
            return;
          }

          // Pre-gate (Stage 2, ADR-0006): INTENT payload (no generated
          // id); runs after the dry-run return, before the write.
          // Deny/timeout/garbage/trust-fail BLOCKS with the existing
          // refusal shape + non-zero exit.
          let localAddGateInstructions: string[] = [];
          {
            const { emitBeforeHook, beforeGateRefusal } = await import(
              "./core/hooks/emit.js"
            );
            const localAddGate = await emitBeforeHook(
              { projectDir, mode: "local" },
              handle.scope,
              "task.create",
              {
                payload: {
                  title: opts.title.trim(),
                  ...(opts.description !== undefined
                    ? { description: opts.description.trim() }
                    : {}),
                  status,
                },
                task: {
                  title: opts.title.trim(),
                  ...(opts.description !== undefined
                    ? { description: opts.description.trim() }
                    : {}),
                  status: status as "todo",
                },
                bypass: isHookBypass(opts),
                command: "tasks --add",
              },
            );
            if (!localAddGate.allowed) {
              const refusal = beforeGateRefusal(localAddGate);
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: refusal.code,
                  message: refusal.message,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${refusal.message}`));
              }
              process.exitCode = refusalExitCode(refusal.code);
              return;
            }
            if (localAddGate.instructions.length > 0)
              localAddGateInstructions = [...localAddGate.instructions];
          }
          const created = createTask(projectDir, {
            title: opts.title.trim(),
            description: opts.description?.trim() ?? "",
            status,
            // Annotation fields mirror the dry-run preview above field for
            // field: url only when --url was given, selector always (the
            // historic "/" default), sortKey only when --sort-key was given
            // (core mints its own otherwise).
            ...(url ? { url } : {}),
            selector,
            ...(sortKey ? { sortKey } : {}),
            // Attribute the task to the task-store repo's git identity so an
            // agent-created task matches a human-created one.
            author: getGitUser(projectDir).name,
            ...(opts.type ? { type: opts.type } : {}),
            ...(opts.priority ? { priority: opts.priority } : {}),
            ...(opts.tag?.length ? { tags: opts.tag } : {}),
            // Link shape matches the --edit --set-parent path exactly.
            ...(parentId
              ? { links: [{ taskId: parentId, type: "parent" as const }] }
              : {}),
            // `--assignee` on `--add` (ticket ovji0sfj2): a decomposed child is
            // created OWNED. Canonical registry spelling, never the raw flag.
            ...(addAssigneeName ? { agent: addAssigneeName } : {}),
          });

          // The `task.create` after-hook below records the confirmed effect
          // on the invocation scope; the wrapper projects it into the one
          // notification event (ticket ecba6126).

          const localAddNextActions = getNextActions("add", created.id);
          // After-hook (Stage 1, ADR-0006): the legacy local add writes
          // through core/tasks.ts directly, so the CLI handler is the
          // event-owning site here (same shared helper the operations use).
          // Generic contract (ticket 431ee1c0): the AFTER envelope
          // carries the CONFIRMED record as `task` (payload untouched).
          const localAddInstructions = [
            ...localAddGateInstructions,
            ...(await emitAfterHook(
              { projectDir, mode: "local" },
              handle.scope,
              "task.create",
              {
                task: {
                  id: created.id,
                  title: created.title,
                  status: created.status,
                },
              },
              undefined,
              { task: created },
            )),
          ];
          if (opts.json) {
            // --fields narrows the returned task (same selector the MCP
            // create_task `fields` takes; parity contract 83159002).
            const addFields = opts.fields
              ? opts.fields
                  .split(",")
                  .map((f: string) => f.trim())
                  .filter(Boolean)
              : [];
            // SAFETY: Task objects are plain JSON-serializable; Record<string, unknown> is the superset for field picking.
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                task: pickFields(
                  created as unknown as Record<string, unknown>,
                  addFields,
                ),
                next_actions: localAddNextActions,
                ...hookInstructionsField(localAddInstructions),
              },
            });
          } else {
            console.log(chalk.green(`✓ Task created: ${created.title}`));
            console.log(
              chalk.dim(`  id: ${created.id} | status: ${created.status}`),
            );
            printHookInstructions(localAddInstructions, opts.json);
            printNextHint(localAddNextActions);
          }
          return;
        }

        // ── Commit mode ────────────────────────────────────────────────────
        // `tasks --commit --task <id> [--message "<msg>"] [-- <paths...>]`
        // records a pathspec-scoped commit and links it to the task. Flag
        // parsing and the gate above stay here; every effect — id
        // resolution, the scoped commit, the record link, the best-effort
        // auto-push — runs in the shared `commitTaskPathsOperation`
        // (core/operations/git.ts), so an explicit commit can never sweep
        // another lane's staged work into this task's commit. The renderer
        // below performs no store or git reads of its own.
        if (opts.commit) {
          if (!opts.task) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message: "--task <task-id> is required with --commit",
              suggestion:
                'Example: vibeflow tasks --commit --task abc12345 --message "fix button alignment"',
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }
          // Mode-aware like every other id-taking flag (ticket e47d3004):
          // saas mode resolves the id against the board, local mode
          // against the local files. The git effect and the record link
          // stay local either way — only the resolution follows the mode.
          const commitOpCtx: OperationContext = {
            projectDir: resolve(dir),
            mode: await getMode(dir),
            hookScope: handle.scope,
          };
          const commitResult = await operations.commitTaskPathsOperation(commitOpCtx, {
            id: opts.task,
            ...(opts.message !== undefined ? { message: opts.message } : {}),
            ...(commitPathspec.length > 0 ? { paths: commitPathspec } : {}),
            ...(opts.dryRun ? { dryRun: true } : {}),
            ...(opts.json ? { capturePushOutput: true } : {}),
          });
          if (!commitResult.ok) {
            const commitErr = commitResult.error;
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: commitErr.code,
                message: commitErr.message,
                ...(commitErr.suggestion
                  ? { suggestion: commitErr.suggestion }
                  : {}),
                json: opts.json,
              });
            } else if (commitErr.code === "GIT_COMMIT_FAILED") {
              console.log(chalk.red(`✗ ${commitErr.message}`));
              // Throw-path detail only: the notice path carries a
              // suggestion but prints no `reason:` line, exactly as before.
              if (commitErr.reason) {
                console.log(chalk.dim(`  reason: ${commitErr.reason}`));
              }
            } else {
              outputEnvelope({
                ok: false,
                code: commitErr.code,
                message: commitErr.message,
                ...(commitErr.suggestion
                  ? { suggestion: commitErr.suggestion }
                  : {}),
                json: opts.json,
              });
            }
            process.exitCode =
              commitErr.code === "TASK_NOT_FOUND" ||
              commitErr.code === "E_NOT_FOUND"
                ? ExitCode.NOT_FOUND
                : commitErr.code === "E_AMBIGUOUS" ||
                    commitErr.code === "E_USAGE"
                  ? ExitCode.USAGE
                  : ExitCode.GENERAL;
            return;
          }
          const committed = commitResult.data;
          const commitNextActions = getNextActions("commit", committed.taskId);
          if (committed.dryRun) {
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  action: "commit",
                  message: committed.message,
                  taskId: committed.taskId,
                  next_actions: commitNextActions,
                },
              });
            } else {
              console.log(chalk.yellow("  [dry-run] Would commit:"));
              console.log(chalk.dim(`    message: ${committed.message}`));
              console.log(chalk.dim(`    task:    ${committed.taskId}`));
              printNextHint(commitNextActions);
            }
            return;
          }
          // Warn when committing for a Research task — code changes should not be made.
          // (Under --json stdout carries only the envelope — this warning is
          // human-mode only.)
          if (!opts.json && (committed.taskType ?? "").toLowerCase() === "research") {
            console.log(
              chalk.yellow(
                "⚠  WARNING: This is a Research task. Research tasks must NOT produce code changes.",
              ),
            );
            console.log(
              chalk.yellow(
                "   Only commit research report files (.md). Do not commit code changes.",
              ),
            );
            console.log();
          }
          // Visibility: with no pathspec the scope is the task's own record.
          // Name any other staged paths so the caller knows they were left in
          // the index on purpose rather than silently dropped.
          if (commitPathspec.length === 0 && committed.foreign.length > 0 && !opts.json) {
            // Human mode only — under --json the same paths are reported as
            // `leftStaged` inside the envelope, and stdout carries only that.
            console.log(
              chalk.yellow(
                "⚠  Staged changes that do NOT belong to this task were left in the index (not committed):",
              ),
            );
            for (const p of committed.foreign) {
              console.log(chalk.dim(`     ${p}`));
            }
            console.log(
              chalk.dim(
                '   Commit explicit paths with: tasks --commit --task <id> --message "<msg>" -- <paths...>',
              ),
            );
            console.log();
          }
          const autoPush = committed.autoPush;
          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                commit: committed.sha,
                linkedExisting: committed.linkedExisting,
                committed: committed.committed,
                leftStaged: committed.foreign,
                // The push ran; this says how it went. `attempted: false`
                // covers a linked existing commit (nothing new to push) and a
                // store with autoPush off.
                autoPush,
                next_actions: commitNextActions,
              },
            });
          } else if (committed.linkedExisting) {
            // Nothing to commit is NOT a dead end: the caller's intent is to
            // record that this task's work is in commit X, and when the work
            // is already committed, X is HEAD.
            const reason =
              commitPathspec.length > 0
                ? `no changes to commit for: ${commitPathspec.join(", ")}`
                : "the task's own record has no staged changes";
            console.log(chalk.yellow(`ℹ  Nothing to commit — ${reason}.`));
            console.log(
              chalk.green(`✓ Linked existing commit to task: ${committed.taskTitle}`),
            );
            console.log(chalk.dim(`  commit: ${committed.sha} (HEAD)`));
            console.log(chalk.dim(`  vibeflow:  ${committed.taskId}`));
            printNextHint(commitNextActions);
          } else {
            console.log(
              chalk.green(`✓ Committed and linked to task: ${committed.taskTitle}`),
            );
            console.log(chalk.dim(`  commit: ${committed.sha}`));
            console.log(chalk.dim(`  vibeflow:  ${committed.taskId}`));
            printNextHint(commitNextActions);
          }

          // Human-mode only: the push itself already ran above; these lines
          // are the progress report, and under `--json` they would be
          // trailing garbage behind the envelope.
          if (autoPush.attempted && !opts.json) {
            console.log(
              chalk.dim("  auto-push: pushing commit to remote..."),
            );
            if (autoPush.ok) {
              console.log(chalk.green("✓ Auto-push complete"));
            } else {
              console.log(
                chalk.yellow(
                  "⚠ Auto-push failed. Commit is local; run 'git push' manually.",
                ),
              );
              if (autoPush.error) {
                console.log(chalk.dim(`  reason: ${autoPush.error}`));
              }
            }
          }
          return;
        }

        // ── Attach mode ────────────────────────────────────────────────────
        // `tasks --attach <path> --task <id>`: upload one file to a task's
        // file list without touching any of its fields (any task type, no
        // status change — unlike Research-only --report-file, which is tied
        // to the review transition). Flag parsing and the gates above stay
        // here; every effect — id resolution, source gates, the duplicate
        // policy, the upload, the --move consumption — runs in the shared
        // `attachStandalone` operation (core/operations/files.ts), so the
        // CLI and MCP `attach_file` cannot disagree on what a pair means.
        // The policy split is explicit in the call: the CLI refuses a
        // repeated (task, name) pair (E_FILE_EXISTS), MCP replaces in place.
        if (opts.attach !== undefined) {
          const attachRawTask = opts.task!.trim();
          const attachMode = await getMode(dir);
          const attachOpCtx: OperationContext = {
            projectDir: resolve(dir),
            mode: attachMode === "saas" ? "saas" : "local",
            hookScope: handle.scope,
          };
          const attachResult = await operations.attachStandalone(attachOpCtx, {
            id: attachRawTask,
            // The source resolves against the invocation cwd (like
            // --report-file); the [dir] positional is the project root.
            source: {
              kind: "localPath",
              path: opts.attach,
              cwd: process.cwd(),
            },
            onExisting: "refuse",
            ...(opts.move ? { moveAfterSuccess: true } : {}),
            ...(opts.dryRun ? { dryRun: true } : {}),
          });
          if (!attachResult.ok) {
            const attachErr = attachResult.error;
            outputEnvelope({
              ok: false,
              code: attachErr.code,
              message: attachErr.message,
              suggestion: attachErr.suggestion,
              json: opts.json,
            });
            // Caller errors (bad id, bad path, duplicate) are USAGE; a
            // missing task or source is NOT_FOUND; anything else (dead
            // backend, rejected token, failed upload) is GENERAL. A code
            // the operation invents tomorrow fails closed to GENERAL —
            // never silently to USAGE.
            process.exitCode =
              attachErr.code === "TASK_NOT_FOUND" ||
              attachErr.code === "E_NOT_FOUND"
                ? ExitCode.NOT_FOUND
                : attachErr.code === "E_AMBIGUOUS" ||
                    attachErr.code === "E_USAGE" ||
                    attachErr.code === "E_FILE_EXISTS" ||
                    attachErr.code === "E_FILE_TOO_LARGE" ||
                    attachErr.code === "INVALID_FILENAME" ||
                    attachErr.code === "UNSUPPORTED_FILE_TYPE"
                  ? ExitCode.USAGE
                  : ExitCode.GENERAL;
            return;
          }
          const attached = attachResult.data!;
          const attachNotices: PartialSuccessNotice[] = attachResult.steps ?? [];
          if (opts.dryRun) {
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  action: "attach",
                  taskId: attached.taskId,
                  name: attached.name,
                  size: attached.size,
                  ...(opts.move ? { move: "(source file kept)" } : {}),
                },
              });
            } else {
              console.log(chalk.yellow("  [dry-run] Would attach:"));
              console.log(chalk.dim(`    file: ${attached.name}`));
              console.log(chalk.dim(`    size: ${attached.size}`));
              console.log(chalk.dim(`    task: ${attached.taskId}`));
              if (opts.move)
                console.log(chalk.dim("    move: (source file kept)"));
            }
            return;
          }
          if (!opts.json) {
            for (const notice of attachNotices) {
              console.log(chalk.yellow(`⚠ ${notice.message}`));
            }
          }
          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                taskId: attached.taskId,
                fileId: attached.fileId ?? attached.name,
                name: attached.name,
                size: attached.size,
                ...noticeFields(attachNotices),
              },
            });
          } else {
            console.log(
              chalk.green(
                `✓ Attached ${attached.name} (${attached.size} bytes) to task ${attached.taskId}`,
              ),
            );
            console.log(
              chalk.dim(`  file id: ${attached.fileId ?? attached.name}`),
            );
          }
          return;
        }

        // ── Download mode ──────────────────────────────────────────────
        // `tasks --get-file <id> <name> [--out <path>]`: read one attached
        // file's bytes back out without touching any task field. The task id
        // accepts a partial prefix (the ONE shared rule); the name must
        // match an attachment exactly. Every effect — id resolution, name
        // gates, the local read / online download, the size cap — runs in
        // the shared `getFile` operation (core/operations/files.ts), so the
        // CLI and MCP `get_file` cannot disagree on what a download means.
        // The CLI writes the bytes to disk (--out, default ./<filename>);
        // MCP returns the same bytes as contentB64.
        if (opts.getFile !== undefined) {
          const selector = Array.isArray(opts.getFile)
            ? opts.getFile
            : [opts.getFile];
          if (selector.length !== 2 || !selector[0]?.trim() || !selector[1]?.trim()) {
            outputEnvelope({ ok: false,
              code: "E_USAGE",
              message: "--get-file needs a task id and a filename: --get-file <id> <name>",
              suggestion:
                'Example: vibeflow tasks --get-file <id> notes.md --out /tmp/notes.md',
              json: opts.json,
            });
            process.exitCode = ExitCode.USAGE;
            return;
          }
          const [getFileId, getFileName] = selector as [string, string];
          const getFileMode = await getMode(dir);
          const getFileOpCtx: OperationContext = {
            projectDir: resolve(dir),
            mode: getFileMode === "saas" ? "saas" : "local",
            hookScope: handle.scope,
          };
          const downloaded = await operations.getFile(getFileOpCtx, {
            id: getFileId.trim(),
            filename: getFileName.trim(),
          });
          if (!downloaded.ok) {
            const getFileErr = downloaded.error;
            outputEnvelope({
              ok: false,
              code: getFileErr.code,
              message: getFileErr.message,
              suggestion: getFileErr.suggestion,
              json: opts.json,
            });
            // Caller errors (bad id, bad name, oversize) are USAGE; a
            // missing task or file is NOT_FOUND; anything else (dead
            // backend, rejected token, failed write) is GENERAL.
            process.exitCode =
              getFileErr.code === "TASK_NOT_FOUND" ||
              getFileErr.code === "E_NOT_FOUND" ||
              getFileErr.code === "FILE_NOT_FOUND"
                ? ExitCode.NOT_FOUND
                : getFileErr.code === "E_AMBIGUOUS" ||
                    getFileErr.code === "E_USAGE" ||
                    getFileErr.code === "E_FILE_TOO_LARGE" ||
                    getFileErr.code === "INVALID_FILENAME" ||
                    getFileErr.code === "UNSUPPORTED_FILE_TYPE"
                  ? ExitCode.USAGE
                  : ExitCode.GENERAL;
            return;
          }
          const file = downloaded.data!;
          const { basename } = await import("node:path");
          const dest = opts.out !== undefined
            ? resolve(process.cwd(), opts.out)
            : resolve(process.cwd(), basename(file.filename));
          try {
            writeFileSync(dest, Buffer.from(file.contentB64, "base64"));
          } catch (err) {
            outputEnvelope({ ok: false,
              code: "E_WRITE_FAILED",
              message: `Could not write download to ${dest}: ${err instanceof Error ? err.message : String(err)}`,
              suggestion: "Pick a writable --out path and retry — the download itself succeeded.",
              json: opts.json,
            });
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          if (opts.json) {
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                taskId: getFileId.trim(),
                filename: file.filename,
                mimeType: file.mimeType,
                size: file.size,
                out: dest,
              },
            });
          } else {
            console.log(
              chalk.green(
                `✓ Downloaded ${file.filename} (${file.size} bytes) to ${dest}`,
              ),
            );
          }
          return;
        }

        // ── Edit mode ──────────────────────────────────────────────────────
        if (opts.edit !== undefined) {
          const taskId = typeof opts.edit === "string" ? opts.edit : undefined;
          const wantsParentChange =
            opts.setParent !== undefined || opts.parent === false;
          const hasEdits =
            opts.title ||
            opts.setStatus ||
            opts.description ||
            wantsParentChange ||
            opts.reportFile ||
            opts.setVerify ||
            opts.verifyReason?.trim() ||
            opts.setAttention ||
            opts.clearAttention ||
            opts.relates?.length ||
            opts.blocks?.length ||
            opts.unrelates?.length ||
            opts.unblocks?.length ||
            opts.comment?.trim();

          if (!taskId || !hasEdits) {
            if (opts.type && !validateTypeFilter(opts.type, opts.json)) return;
            // Under `--json` this block is a refusal, not a help screen: the
            // help is chalk prose, and a machine consumer asked to
            // `JSON.parse(stdout)` cannot read it. It IS an impossible flag
            // combination (no task id and nothing to edit), which is exactly
            // what `E_USAGE` means everywhere else in this command. Human mode
            // keeps the browse/help block verbatim — it is a real affordance
            // for an agent that passed the wrong flags.
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: "E_USAGE",
                message: !taskId
                  ? "--edit needs a task id and at least one edit flag, e.g. --edit <id> --set-status review"
                  : "nothing to edit: pass at least one of --title / --set-status / --description / --set-parent / --no-parent / --report-file / --set-verify / --verify-reason / --set-attention / --clear-attention / --comment",
                suggestion:
                  "Run 'vibeflow tasks' (without --json) for the usage instructions and the list of editable task ids.",
                json: opts.json,
              });
              process.exitCode = ExitCode.USAGE;
              return;
            }
            let all = listTasks(dir);
            if (opts.status) all = all.filter((t) => t.status === opts.status);
            if (opts.type)
              all = all.filter(
                (t) =>
                  (t.type ?? "Task").toLowerCase() === opts.type!.toLowerCase(),
              );
            if (opts.user && !validateUserFilter(opts.user, all, opts.json)) return;
            if (opts.user)
              all = all.filter((t) => matchesUserFilter(t.author, opts.user!));
            if (opts.tag && opts.tag.length > 0)
              all = all.filter((t) =>
                opts.tag!.every((tag) => (t.tags ?? []).includes(tag)),
              );
            console.log(
              chalk.bold("vibeflow tasks --edit — LLM Usage Instructions"),
            );
            console.log();
            console.log("Edit a task:");
            console.log(
              chalk.cyan(
                '  vibeflow tasks [dir] --edit <task-id> [--title "new title"] [--set-status backlog|todo|in-progress|review|done] [--description "new description"] [--set-parent <task-id> | --no-parent]',
              ),
            );
            console.log(
              chalk.cyan(
                "  verification verdict (agent-only): [--set-verify pass|fail|cannot]  (required at review for annotated tasks; pass = correct, fail = NOT correct — blocks review; cannot needs --verify-reason \"<why>\" and records no badge)",
              ),
            );
            console.log(
              chalk.cyan(
                "  needs attention: [--set-attention --comment \"<why>\" | --clear-attention]  (set REQUIRES --comment carrying the reason; shows an amber badge)",
              ),
            );
            console.log();
            console.log("Examples:");
            console.log(
              chalk.dim("  vibeflow tasks --edit abc12345 --set-status done"),
            );
            console.log(
              chalk.dim(
                "  vibeflow tasks --edit abc12345 --set-status in-progress",
              ),
            );
            console.log(
              chalk.dim(
                '  vibeflow tasks --edit abc12345 --title "Updated title" --description "More detail"',
              ),
            );
            console.log(
              chalk.dim(
                "  vibeflow tasks --edit abc12345 --set-parent parent12345",
              ),
            );
            console.log();
            if (all.length === 0) {
              console.log(chalk.dim("No tasks found."));
            } else {
              console.log("Available tasks:");
              for (const task of all) {
                const colorFn = STATUS_COLORS[task.status] ?? chalk.white;
                console.log(
                  `  ${colorFn(`[${task.status}]`)} ${chalk.bold(task.id)} — ${task.title}`,
                );
              }
            }
            return;
          }

          // ── Fail fast: --commit-message on review (before ANY work) ──
          // The review gate also enforces this, but the gate runs after a
          // long chain of validation output — so a run missing only the
          // commit message looked like it did work before refusing. Check
          // it here, first, so the refusal is the only output. (Also
          // stated on the --commit-message flag itself.)
          if (opts.setStatus === "review") {
            const failFastSettings = loadSettings(resolve(dir));
            if (
              failFastSettings.autoCommit &&
              !opts.commitMessage?.trim()
            ) {
              const failFastMessage =
                "--commit-message is required (auto-commit setting is ON)";
              const failFastSuggestion =
                'Stage your changes first, then give a one-line commit summary — vibeflow tasks --edit <id> --set-status review --commit-message "fix: description" --comment "what changed and why"';
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "COMMIT_MESSAGE_REQUIRED",
                  message: failFastMessage,
                  suggestion: failFastSuggestion,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${failFastMessage}`));
                console.log(chalk.dim(`  ${failFastSuggestion}`));
              }
              process.exitCode = ExitCode.USAGE;
              return;
            }
          }

          // ── Resolve the --edit target ONCE, through the ONE resolver ──
          // Every id-taking flag routes through `resolveSaasTaskId` (exact
          // id wins, else a UNIQUE prefix; an ambiguous prefix is
          // E_AMBIGUOUS naming the candidates; only then TASK_NOT_FOUND;
          // an empty id is refused, never a prefix of everything). The
          // resolved FULL id feeds every step below (probes, gate, write,
          // auto-commit), so a prefix can never resolve one way for the
          // gate and another for the write. In online mode a FULL id hits
          // ONE detail request and never enumerates the board (no listing
          // pages, no 500-page cap failure for a valid id, no
          // tasks:read-of-everything for a straight PATCH); only a 404
          // falls back to ONE unhydrated listing for prefix resolution
          // through the ONE resolver — resolver semantics are identical.
          // The same listing is reused for link-target resolution below
          // instead of being fetched twice.
          const editMode = await getMode(dir);
          // The linked board, read once for the whole edit (id resolution and
          // the success signal). Local mode leaves it null.
          const editWorkspace =
            editMode === "saas" ? readProjectPointer(dir) : null;
          let editTargetId: string;
          /**
           * The resolved target itself, when the resolver already had it.
           * Online mode gets it from the detail request, so the research
           * `--report-file` probe can ask about the task it just resolved
           * instead of re-reading the LOCAL store, which is empty online and
           * made a correctly resolved ticket report `TASK_NOT_FOUND`
           * (ticket ets0rzn7).
           */
          let editTargetTask: { id: string; type?: string | null } | undefined;
          let editLinkBoard: SaasTask[] | undefined;
          if (editMode === "saas") {
            const editDetail = await fetchSaasTaskDetail(taskId, dir);
            if (editDetail.ok) {
              editTargetId = editDetail.data.task.id;
              editTargetTask = editDetail.data.task;
            } else if (editDetail.error.code !== "TASK_NOT_FOUND") {
              const editReadMessage = saasReadErrorMessage(editDetail.error);
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  ...saasFailure(editDetail.error),
                  message: `Unable to resolve task ${taskId} in the online board (${editReadMessage}).`,
                  json: opts.json,
                });
              } else {
                console.log(
                  chalk.red(
                    `✗ Unable to resolve task ${taskId} in the online board (${editReadMessage}).`,
                  ),
                );
              }
              process.exitCode = ExitCode.GENERAL;
              return;
            } else {
              const editBoard = await fetchSaasTasks(editWorkspace?.id, {
                hydrate: false,
                projectDir: dir,
              });
              if (!editBoard.ok) {
                const editReadMessage = saasReadErrorMessage(editBoard.error);
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    ...saasFailure(editBoard.error),
                    message: `Unable to resolve task ${taskId} in the online board (${editReadMessage}).`,
                    json: opts.json,
                  });
                } else {
                  console.log(
                    chalk.red(
                      `✗ Unable to resolve task ${taskId} in the online board (${editReadMessage}).`,
                    ),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
                return;
              }
              const editResolved = resolveSaasTaskId(
                editBoard.data.tasks,
                taskId,
              );
              if (!editResolved.ok) {
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: editResolved.code,
                    message:
                      editResolved.code === "TASK_NOT_FOUND"
                        ? `Task not found: ${taskId}`
                        : editResolved.message,
                    suggestion:
                      editResolved.code === "TASK_NOT_FOUND"
                        ? "Run 'vibeflow tasks' to see available task IDs."
                        : "Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                    json: opts.json,
                  });
                } else {
                  console.log(
                    chalk.red(
                      `✗ ${editResolved.code === "TASK_NOT_FOUND" ? `Task not found: ${taskId}` : editResolved.message}`,
                    ),
                  );
                  console.log(
                    chalk.dim(
                      editResolved.code === "TASK_NOT_FOUND"
                        ? "  Run 'vibeflow tasks' to see available task IDs."
                        : "  Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                    ),
                  );
                }
                process.exitCode =
                  editResolved.code === "TASK_NOT_FOUND"
                    ? ExitCode.NOT_FOUND
                    : ExitCode.USAGE;
                return;
              }
              editTargetId = editResolved.id;
              editLinkBoard = editBoard.data.tasks;
            }
            // Link flags resolve against ONE board listing, fetched here
            // only when the detail hit left us without one (a full-id
            // target plus link flags). A prefix-resolved target already
            // holds the listing above — this never adds a second one.
            if (
              editLinkBoard === undefined &&
              (wantsParentChange ||
                (opts.relates?.length ?? 0) > 0 ||
                (opts.blocks?.length ?? 0) > 0 ||
                (opts.unrelates?.length ?? 0) > 0 ||
                (opts.unblocks?.length ?? 0) > 0)
            ) {
              const editLinkFetch = await fetchSaasTasks(editWorkspace?.id, {
                hydrate: false,
                projectDir: dir,
              });
              if (!editLinkFetch.ok) {
                const editLinkMessage = saasReadErrorMessage(
                  editLinkFetch.error,
                );
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    ...saasFailure(editLinkFetch.error),
                    message: `Unable to resolve link targets for task ${editTargetId} in the online board (${editLinkMessage}).`,
                    json: opts.json,
                  });
                } else {
                  console.log(
                    chalk.red(
                      `✗ Unable to resolve link targets for task ${editTargetId} in the online board (${editLinkMessage}).`,
                    ),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
                return;
              }
              editLinkBoard = editLinkFetch.data.tasks;
            }
          } else {
            const editLocalResolved = resolveSaasTaskId(
              listTasks(resolve(dir)).map((t) => ({
                id: t.id,
                title: t.title,
              })),
              taskId,
            );
            if (!editLocalResolved.ok) {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: editLocalResolved.code,
                  message:
                    editLocalResolved.code === "TASK_NOT_FOUND"
                      ? `Task not found: ${taskId}`
                      : editLocalResolved.message,
                  suggestion:
                    editLocalResolved.code === "TASK_NOT_FOUND"
                      ? "Run 'vibeflow tasks' to see available task IDs."
                      : "Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                  json: opts.json,
                });
              } else {
                console.log(
                  chalk.red(
                    `✗ ${editLocalResolved.code === "TASK_NOT_FOUND" ? `Task not found: ${taskId}` : editLocalResolved.message}`,
                  ),
                );
                console.log(
                  chalk.dim(
                    editLocalResolved.code === "TASK_NOT_FOUND"
                      ? "  Run 'vibeflow tasks' to see available task IDs."
                      : "  Use the full task id — run 'vibeflow tasks' to see available task IDs.",
                  ),
                );
              }
              process.exitCode =
                editLocalResolved.code === "TASK_NOT_FOUND"
                  ? ExitCode.NOT_FOUND
                  : ExitCode.USAGE;
              return;
            }
            editTargetId = editLocalResolved.id;
          }

          // ── --report-file preconditions (validated before any mutation) ──
          // The flag only means something when a Research task moves to review.
          // Fail loudly instead of silently ignoring an impossible upload.
          let reportTaskId: string | undefined;
          if (opts.reportFile) {
            if (opts.setStatus !== "review") {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "E_USAGE",
                  message: "--report-file requires --set-status review",
                  suggestion: `Example: vibeflow tasks --edit ${taskId} --set-status review --report-file report.md`,
                  json: opts.json,
                });
              } else {
                console.log(
                  chalk.red("✗ --report-file requires --set-status review"),
                );
                console.log(
                  chalk.dim(
                    `  Example: vibeflow tasks --edit ${taskId} --set-status review --report-file report.md`,
                  ),
                );
              }
              process.exitCode = ExitCode.USAGE;
              return;
            }
            // The target was already resolved to its full id above (ONE
            // resolver, either store), so the probe is an exact lookup —
            // never a second, possibly divergent prefix guess.
            //
            // Which STORE that lookup reads is the whole of ticket ets0rzn7:
            // this used to call the local store unconditionally, so on the
            // hosted board (where local tasks live nowhere) a perfectly
            // resolved ticket answered `Task not found`, and the documented
            // Research submission could not be performed at all. The resolved
            // object is reused when the resolver already had it — no second
            // request, and no chance of the two disagreeing.
            const reportTask =
              editTargetTask ??
              listTasks(resolve(dir)).find((t) => t.id === editTargetId);
            if (!reportTask) {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "TASK_NOT_FOUND",
                  message: `Task not found: ${taskId}`,
                  suggestion:
                    "Run 'vibeflow tasks' to see available task IDs.",
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ Task not found: ${taskId}`));
                console.log(
                  chalk.dim(
                    "  Run 'vibeflow tasks' to see available task IDs.",
                  ),
                );
              }
              process.exitCode = ExitCode.NOT_FOUND;
              return;
            }
            if ((reportTask.type ?? "").toLowerCase() !== "research") {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "E_USAGE",
                  message: `--report-file is only supported for Research tasks (this task has type: ${reportTask.type || "none"}).`,
                  json: opts.json,
                });
              } else {
                console.log(
                  chalk.red(
                    `✗ --report-file is only supported for Research tasks (this task has type: ${reportTask.type || "none"}).`,
                  ),
                );
              }
              process.exitCode = ExitCode.USAGE;
              return;
            }
            reportTaskId = reportTask.id;
          }

          // Notes about work that landed but did not finish — the human prose
          // below is prose, and under `--json` stdout must stay parseable, so
          // each note is also collected here and rides the success payload as
          // `notices`. Collected ABOVE both the SaaS and the local edit branch
          // so every payload of this command carries the same field.
          const editNotices: PartialSuccessNotice[] = [];

          if (opts.setStatus === "done") {
            editNotices.push({
              code: "SET_STATUS_DONE",
              message:
                'Agents should NEVER set a task status to "done" — only a human marks a task done after reviewing. Use --set-status review instead.',
            });
            if (!opts.json) {
              console.log(
                chalk.yellow(
                  '⚠ WARNING: Agents should NEVER set a task status to "done".',
                ),
              );
              console.log(
                chalk.yellow(
                  "  Only humans should mark tasks as done after reviewing.",
                ),
              );
              console.log(
                chalk.dim(
                  "  If you are an agent, use --set-status review instead.",
                ),
              );
              console.log();
            }
          }

          if (
            opts.setStatus &&
            !VALID_STATUSES.includes(
              opts.setStatus as (typeof VALID_STATUSES)[number],
            )
          ) {
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: "E_USAGE",
                message: `Invalid status: "${opts.setStatus}"`,
                suggestion: `Valid statuses: ${VALID_STATUSES.join(" | ")} — Example: vibeflow tasks --edit ${taskId} --set-status in-progress`,
                json: opts.json,
              });
            } else {
              console.log(
                chalk.red(`✗ Invalid status: "${opts.setStatus}"`),
              );
              console.log(
                chalk.yellow(
                  `  Valid statuses: ${VALID_STATUSES.join(" | ")}`,
                ),
              );
              console.log(
                chalk.dim(
                  `  Example: vibeflow tasks --edit ${taskId} --set-status in-progress`,
                ),
              );
            }
            process.exitCode = ExitCode.USAGE;
            return;
          }

          // NOTE: the missing-comment check used to live here as a duplicate
          // early return with a human-only message — it fired BEFORE the
          // unified gate below, so `--json` consumers never saw
          // REVIEW_COMMENT_REQUIRED. The gate is the single source of truth.

          // ── Agent verification verdict ────────────────────────────────────
          // `verified` is written by the AGENT, never by `vibeflow verify`:
          // verify only proves the annotated element resolves and that no NEW
          // console errors appeared, which cannot tell whether the task was
          // accomplished. Resolve the tri-state flag once, before the review
          // gate: pass → true, fail → false, cannot → absent (with a reason).
          const { resolveVerifyAttestation } = await import(
            "./core/verify-attestation.js"
          );
          const attestation = resolveVerifyAttestation({
            setVerify: opts.setVerify,
            verifyReason: opts.verifyReason,
          });
          if (!attestation.ok) {
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: attestation.code,
                message: attestation.message,
                // The attestation contract carries its own recovery text (it is
                // the only place that knows the valid flag combination); before
                // the field existed the CLI had nowhere to put it and printed a
                // bare refusal.
                suggestion: attestation.suggestion,
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ ${attestation.message}`));
              // The recovery text is part of the attestation contract, so the
              // human path prints it like every other refusal does (the gate
              // branch below already did). Without this line `--json` callers
              // got the suggestion and a human agent did not.
              console.log(chalk.dim(`  ${attestation.suggestion}`));
            }
            process.exitCode = ExitCode.USAGE;
            return;
          }

          // ── Needs-attention flag (ticket 0752d55c) ───────────────────────
          // --set-attention flags the task; the --comment on the same call
          // carries the reason, so a set without one is refused (a bare
          // flag with no reason is the same loss as a dropped --comment).
          // --clear-attention needs no comment. Both together contradict.
          // Runs before any write, so the --dry-run preview path refuses
          // identically — the gate is the single source of truth.
          if (opts.setAttention && opts.clearAttention) {
            const message =
              "--set-attention and --clear-attention contradict — pass only one";
            const suggestion =
              'Pass --set-attention (with --comment "<why>") to flag, or --clear-attention to clear.';
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: "E_USAGE",
                message,
                suggestion,
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ ${message}`));
              console.log(chalk.dim(`  ${suggestion}`));
            }
            process.exitCode = ExitCode.USAGE;
            return;
          }
          if (opts.setAttention && !opts.comment?.trim()) {
            const message =
              "--set-attention requires --comment — the comment carries the reason";
            const suggestion =
              'Resend with --comment naming why the task needs attention, e.g. --set-attention --comment "<reason>".';
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: "E_USAGE",
                message,
                suggestion,
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ ${message}`));
              console.log(chalk.dim(`  ${suggestion}`));
            }
            process.exitCode = ExitCode.USAGE;
            return;
          }

          // ── Research tasks cannot carry a verification verdict ─────────────
          // Standalone --set-verify on a Research task must be rejected the same
          // way the review gate does (RESEARCH_VERIFY_NOT_ALLOWED). This covers
          // both the real write and the --dry-run preview path.
          if (attestation.verdict) {
            // Exact lookup on the already-resolved id (see the --report-file
            // probe above) — never a second prefix guess.
            const probeTask = listTasks(resolve(dir)).find(
              (t) => t.id === editTargetId,
            );
            if (probeTask && isResearchType(probeTask.type)) {
              // The code mirrors what the review gate returns for the same rule,
              // so --json consumers see one code whichever path refuses first —
              // and the WORDING comes from the gate's one definition rather
              // than from a third copy of the sentence (this branch used to
              // carry two).
              const { RESEARCH_VERIFY_NOT_ALLOWED_REFUSAL: refusal } =
                await import("./core/review-gate.js");
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: refusal.code,
                  message: refusal.message,
                  suggestion: refusal.suggestion,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${refusal.message}`));
                console.log(chalk.dim(`  ${refusal.suggestion}`));
              }
              process.exitCode = ExitCode.USAGE;
              return;
            }
          }

          // ── Settings-based enforcement on review ─────────────────────────
          // (editMode was resolved once, above, next to the target id.)
          const projectDir = resolve(dir);
          const settings = loadSettings(projectDir);
          // ── Research report validation (read-only — runs BEFORE the gate)
          // Existence / extension refuse here with E_NOT_FOUND / E_USAGE
          // before the review gate is consulted — but NOTHING is written:
          // the save + source-file delete wait until the gate passes below,
          // so a run that cannot succeed leaves nothing behind.
          let reportPath: string | undefined;
          let dryRunReportName: string | undefined;
          if (opts.setStatus === "review" && opts.reportFile) {
            reportPath = resolve(opts.reportFile);
            if (!existsSync(reportPath)) {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "E_NOT_FOUND",
                  message: `Report file not found: ${reportPath}`,
                  suggestion: "Pass an existing .md path to --report-file.",
                  json: opts.json,
                });
              } else {
                console.log(
                  chalk.red(`✗ Report file not found: ${reportPath}`),
                );
              }
              process.exitCode = ExitCode.NOT_FOUND;
              return;
            }
            if (!/\.md$/i.test(reportPath)) {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "E_USAGE",
                  message: "Report file must be a Markdown (.md) file",
                  suggestion: "Rename the report to <name>.md and retry.",
                  json: opts.json,
                });
              } else {
                console.log(
                  chalk.red(
                    "✗ Report file must be a Markdown (.md) file",
                  ),
                );
              }
              process.exitCode = ExitCode.USAGE;
              return;
            }
          }
          // ── Unified review gate (shared with MCP update_task) ──────────────
          if (opts.setStatus === "review") {
            const { checkReviewTransition } = await import(
              "./core/review-gate.js"
            );
            // The gate reads the task file by id, so it takes the FULL id
            // resolved once above — a prefix reaching it unresolved would
            // bypass the verdict check entirely.
            const gate = checkReviewTransition(
              projectDir,
              editTargetId,
              {
                comment: opts.comment,
                commitMessage: opts.commitMessage,
                branch: opts.branch,
                // A --report-file carried on THIS transition satisfies gate 5
                // (the path was validated above; the upload lands right after
                // the gate passes). MCP never sends this — it attaches first.
                reportFile: opts.reportFile,
                verifyVerdict: attestation.verdict,
                verifyReason: opts.verifyReason,
              },
              { projectDir, settings },
            );
            if (!gate.ok) {
              if (opts.json) {
                // Machine-readable gate refusal: the gate's code (e.g.
                // REVIEW_COMMENT_REQUIRED, COMMIT_MESSAGE_REQUIRED) reaches
                // --json consumers on stderr instead of human prose on stdout.
                outputEnvelope({
                  ok: false,
                  code: gate.code,
                  message: gate.message,
                  suggestion: gate.suggestion,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${gate.message}`));
                if (gate.suggestion)
                  console.log(chalk.dim(`  ${gate.suggestion}`));
              }
              process.exitCode = ExitCode.USAGE;
              return;
            }

            // ── The result block (§12.1 stage 7; ticket veauupz25) ────────
            // The worker skill REQUIRES a fenced `{done, changed[], blocked,
            // verify}` block in the submitting comment, and §12.2 treats a
            // submit without one as incomplete. Until now nothing read it, so
            // "required" was a sentence — and the aggregate step (§12.1 stage
            // 8, `tasks --aggregate`) had nothing to check a claim against.
            //
            // NON-BLOCKING BY DEFAULT, on purpose: a human typing a comment is
            // not submitting machine work and must not be stopped by a format
            // they never agreed to. `--require-result-block` makes it a
            // refusal for the caller that DOES want the gate (CI, a hook, an
            // agent harness); the code and the shape are the same either way,
            // and the warning names exactly what is missing.
            //
            // RESEARCH IS EXEMPT, stated here rather than inferred: a report
            // IS the artifact and the review gate already demands the .md, so
            // asking for a block on top would be a second format for the same
            // answer. (The type is read from the local record, the same read
            // the Research verdict check above and gate 5 use.)
            const blockTask = listTasks(projectDir).find(
              (t) => t.id === editTargetId,
            );
            if (!isResearchType(blockTask?.type)) {
              const { parseResultBlock } = await import(
                "@vibeflow-tools/shared"
              );
              const resultBlock = parseResultBlock(opts.comment ?? "");
              if (!resultBlock.ok) {
                if (opts.requireResultBlock) {
                  const suggestion =
                    'Add the block to --comment as a fenced json last line — { "done": true, "changed": ["path/to/file.ts"], "blocked": null, "verify": "pass" } — or drop --require-result-block to submit without one (`tasks --aggregate <parent>` reads it)';
                  if (opts.json) {
                    // Same single failure channel as every other refusal: the
                    // code reaches --json consumers on stderr.
                    outputEnvelope({
                      ok: false,
                      code: resultBlock.code,
                      message: resultBlock.message,
                      suggestion,
                      json: opts.json,
                    });
                  } else {
                    console.log(chalk.red(`✗ ${resultBlock.message}`));
                    console.log(chalk.dim(`  ${suggestion}`));
                  }
                  process.exitCode = ExitCode.USAGE;
                  return;
                }
                // Warning: stdout for a human, stderr under --json so the
                // machine document on stdout stays parseable (the same split
                // the list notices use).
                if (opts.json) {
                  console.error(chalk.yellow(`⚠ ${resultBlock.message}`));
                } else {
                  console.log(chalk.yellow(`⚠ ${resultBlock.message}`));
                }
              }
            }
          }
          // ── Research report upload (mutation — runs AFTER the gate) ──
          // The gate above is the run's validation, and the path was already
          // proven (existing, .md) in the validation block before it — so
          // reaching here means the run WILL succeed. --dry-run stays a TRUE
          // dry run: the file is never saved or deleted, and the preview
          // rides the dry-run branch below.
          // The source file is still CONSUMED (moved, not copied) on a real
          // run: the task store owns the report from then on, and a copy
          // would leave two divergent copies with no owner. A report meant
          // to keep living in docs/ should be copied by the caller first.
          if (reportPath !== undefined) {
            if (opts.dryRun) {
              dryRunReportName = basename(reportPath);
            } else {
              // ONE upload path for both modes (ticket ets0rzn7). This used
              // to call `saveTaskFile`, the local file store, which on the
              // hosted board would have written the report beside a task the
              // board does not own — the same local-only assumption as the
              // probe above. `attachStandalone` is the operation `tasks
              // --attach` uses; it picks the local store or the v0 upload, and
              // it consumes the source exactly when the caller asks it to.
              const reportCtx: OperationContext = {
                projectDir: resolve(dir),
                mode: editMode === "saas" ? "saas" : "local",
                hookScope: handle.scope,
              };
              const reportUpload = await operations.attachStandalone(
                reportCtx,
                {
                  id: reportTaskId!,
                  source: {
                    kind: "localPath",
                    path: reportPath,
                    cwd: process.cwd(),
                  },
                  // A report is a single well-known artefact, not a library of
                  // attachments: re-running the transition replaces it rather
                  // than refusing (the pre-ets0rzn7 local save also overwrote).
                  onExisting: "replace",
                  moveAfterSuccess: true,
                },
              );
              if (!reportUpload.ok) {
                const uploadErr = reportUpload.error;
                outputEnvelope({
                  ok: false,
                  code: uploadErr.code,
                  message: uploadErr.message,
                  suggestion: uploadErr.suggestion,
                  json: opts.json,
                });
                process.exitCode =
                  uploadErr.code === "TASK_NOT_FOUND" ||
                  uploadErr.code === "E_NOT_FOUND"
                    ? ExitCode.NOT_FOUND
                    : ExitCode.GENERAL;
                return;
              }
              if (!opts.json) {
                console.log(
                  chalk.green(
                    `✓ Report uploaded: ${basename(reportPath)} (local file removed)`,
                  ),
                );
              }
            }
          }

          // ── SaaS edit path (online mode) ────────────────────────────────
          // Online links (parity with hosted MCP update_task): the v0 PATCH
          // `links` replaces the whole set, so every link-flag change
          // (--set-parent/--no-parent/--relates/--blocks/--unrelates/
          // --unblocks) is computed here from the task just read and sent
          // as one `links` array. The edited target was already resolved to
          // its full id above, and every id-taking link flag is resolved
          // against the online board BEFORE the PATCH — exact id wins, a
          // unique prefix resolves, anything else is refused here — so a
          // user-supplied prefix is never passed through unresolved. A
          // dangling --set-parent target is refused here with INVALID_LINKS
          // (a dangling parent is a LINK problem — the same code the local
          // path and the server answer for the same mistake); other link
          // flags keep their existing codes. Cycle validation still lives
          // server-side and its INVALID_LINKS code is surfaced verbatim
          // below.
          const wantsLinkChange =
            wantsParentChange ||
            (opts.relates?.length ?? 0) > 0 ||
            (opts.blocks?.length ?? 0) > 0 ||
            (opts.unrelates?.length ?? 0) > 0 ||
            (opts.unblocks?.length ?? 0) > 0;
          let saasLinks: Array<{ taskId: string; type: string }> | undefined;
          if (wantsLinkChange && editMode === "saas") {
            // One detail request for the edited task's current links —
            // never a (hydrated) whole-board fetch. The failure names its
            // status/path; a 404 is the existing TASK_NOT_FOUND below.
            // The id is the FULL id resolved once above, never the raw
            // user input.
            const boardTasks = await fetchSaasTaskDetail(editTargetId, dir);
            if (!boardTasks.ok) {
              if (boardTasks.error.code !== "TASK_NOT_FOUND") {
                const parentReadMessage = saasReadErrorMessage(
                  boardTasks.error,
                );
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    ...saasFailure(boardTasks.error),
                    message: `Unable to read task ${editTargetId} from the online board — the link change needs its current links (${parentReadMessage}).`,
                    json: opts.json,
                  });
                } else {
                  console.log(
                    chalk.red(
                      `✗ Unable to read task ${editTargetId} from the online board — the link change needs its current links (${parentReadMessage}).`,
                    ),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
                return;
              }
            }
            const current = boardTasks.ok
              ? boardTasks.data.task
              : undefined;
            if (!current) {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: "TASK_NOT_FOUND",
                  message: `Task not found: ${editTargetId}`,
                  suggestion:
                    "Run 'vibeflow tasks' to see available task IDs.",
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ Task not found: ${editTargetId}`));
              }
              process.exitCode = ExitCode.NOT_FOUND;
              return;
            }
            // Resolve every id-taking link flag (--set-parent/--relates/
            // --blocks/--unrelates/--unblocks) against the same source
            // the PATCH writes to. Refusals mirror the local path's
            // wording and codes (INVALID_LINKS for a dangling --set-parent
            // target, TASK_NOT_FOUND naming the value for the other flags,
            // E_AMBIGUOUS naming the candidates, E_USAGE for a self-link).
            // Link targets resolve against the board listing fetched once
            // for the --edit target above — no second listing read, so the
            // target and its links resolve against the same board state.
            const linkBoard: SaasTask[] | undefined = editLinkBoard;
            const refuseLinkTarget = (
              code: string,
              message: string,
              suggestion: string | undefined,
            ): null => {
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code,
                  message,
                  suggestion,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${message}`));
                if (suggestion) console.log(chalk.dim(`  ${suggestion}`));
              }
              process.exitCode =
                code === "TASK_NOT_FOUND"
                  ? ExitCode.NOT_FOUND
                  : code === "INVALID_LINKS"
                    ? ExitCode.GENERAL
                    : ExitCode.USAGE;
              return null;
            };
            const resolveLinkTarget = (
              raw: string,
              flag: string,
            ): string | null => {
              const resolved = resolveSaasTaskId(linkBoard ?? [], raw);
              if (resolved.ok) return resolved.id;
              if (resolved.code === "TASK_NOT_FOUND") {
                const message =
                  flag === "--set-parent"
                    ? `Parent task not found: ${raw}`
                    : `Task ${raw} not found`;
                return refuseLinkTarget(
                  flag === "--set-parent" ? "INVALID_LINKS" : resolved.code,
                  message,
                  "Run 'vibeflow tasks' to see available task IDs.",
                );
              }
              return refuseLinkTarget(
                resolved.code,
                `${resolved.message} (${flag} ${raw})`,
                "Use the full task id — run 'vibeflow tasks' to see available task IDs.",
              );
            };
            // Merge order mirrors the local path: the parent swap first
            // (old parent out, new parent appended — never stacked), then
            // additive relates/blocks (dedupe on taskId+type, self refused),
            // then subtractive unrelates/unblocks (absent pairs are no-ops).
            // The v0 PATCH replaces the whole set, so this merged array IS
            // the new link set — nothing the caller did not name is dropped.
            let merged = wantsParentChange
              ? (current.links ?? []).filter((l) => l.type !== "parent")
              : [...(current.links ?? [])];
            if (
              wantsParentChange &&
              !(opts.parent === false || opts.setParent === "")
            ) {
              const parentId = resolveLinkTarget(
                opts.setParent ?? "",
                "--set-parent",
              );
              if (parentId === null) return;
              // Self-link is compared against the FULL resolved id: a
              // prefix of the edited task must not slip past this check.
              if (parentId === editTargetId) {
                refuseLinkTarget(
                  "E_USAGE",
                  "Cannot link a task to itself",
                  undefined,
                );
                return;
              }
              merged = [...merged, { taskId: parentId, type: "parent" }];
            }
            for (const { raw, flag, type } of [
              ...(opts.relates ?? []).map((raw) => ({
                raw,
                flag: "--relates",
                type: "relates",
              })),
              ...(opts.blocks ?? []).map((raw) => ({
                raw,
                flag: "--blocks",
                type: "blocks",
              })),
            ]) {
              const targetId = resolveLinkTarget(raw, flag);
              if (targetId === null) return;
              if (targetId === editTargetId) {
                refuseLinkTarget(
                  "E_USAGE",
                  "Cannot link a task to itself",
                  undefined,
                );
                return;
              }
              if (
                !merged.some(
                  (l) => l.taskId === targetId && l.type === type,
                )
              )
                merged.push({ taskId: targetId, type });
            }
            for (const { raw, flag, type } of [
              ...(opts.unrelates ?? []).map((raw) => ({
                raw,
                flag: "--unrelates",
                type: "relates",
              })),
              ...(opts.unblocks ?? []).map((raw) => ({
                raw,
                flag: "--unblocks",
                type: "blocks",
              })),
            ]) {
              const targetId = resolveLinkTarget(raw, flag);
              if (targetId === null) return;
              merged = merged.filter(
                (l) => !(l.taskId === targetId && l.type === type),
              );
            }
            saasLinks = merged;
          }
          if (editMode === "saas") {
            const saasPatch: {
              status?: string;
              title?: string;
              description?: string;
              branchName?: string;
              verified?: boolean | null;
              needsAttention?: boolean;
              attentionReasonId?: string | null;
              links?: Array<{ taskId: string; type: string }>;
            } = {};
            if (opts.setStatus) saasPatch.status = opts.setStatus;
            if (opts.title) saasPatch.title = opts.title;
            if (opts.description) saasPatch.description = opts.description;
            if (opts.branch) saasPatch.branchName = opts.branch;
            if (saasLinks !== undefined) saasPatch.links = saasLinks;

            // ── Agent attestation (--set-verify) ─────────────────────
            // Same tri-state mapping the local path uses (see
            // core/verify-attestation.ts and the local `updates.verified`
            // block below): pass → true, fail → false, cannot → cleared.
            // The SaaS column is a tri-state boolean too (`verified` accepts
            // null), so `undefined` means "no change" and `null` clears to
            // absent — matching how updateSaasTask sends null explicitly to
            // clear. Claiming (in-progress) with no verdict clears it as
            // well, mirroring the local reset-on-claim. This branch
            // previously never read opts.setVerify, so a verdict was
            // silently dropped while the command reported success.
            if (attestation.value !== undefined)
              saasPatch.verified = attestation.value;
            else if (
              attestation.verdict === "cannot" ||
              attestation.clear
            )
              saasPatch.verified = null;
            else if (opts.setStatus === "in-progress")
              saasPatch.verified = null;

            // ── Needs-attention flag (ticket 0752d55c) ───────────────
            // Plain boolean on the v0 wire (no tri-state): set writes true,
            // clear writes false and clears the reason link (null). The
            // --comment requirement was enforced at the gate above, so the
            // reason always travels with the set; the set link rides a
            // second PATCH after the comment below, once its id exists
            // (best-effort: an older server strips the unknown key and the
            // UI falls back to the proxy).
            if (opts.setAttention) saasPatch.needsAttention = true;
            else if (opts.clearAttention) {
              saasPatch.needsAttention = false;
              saasPatch.attentionReasonId = null;
            }

            // Conflict detection: warn when attempting in-progress on an already in-progress task
            // (the FULL resolved id — a prefix never reaches the server).
            if (opts.setStatus === "in-progress") {
              const current = await fetchSaasTask(editTargetId, dir);
              // Human-mode only: under --json stdout carries only the envelope.
              if (
                !opts.json &&
                current &&
                toCliStatus(current.status) === "in-progress"
              ) {
                const assignee = current.author ?? "another user";
                console.log(
                  chalk.yellow(
                    `⚠  Task is already in-progress (last updated by: ${assignee})`,
                  ),
                );
                console.log(
                  chalk.yellow(
                    "   Another agent or user may be working on this task.",
                  ),
                );
                console.log(
                  chalk.yellow(
                    "   Proceeding — but verify the task is not being worked on elsewhere.",
                  ),
                );
                console.log();
              }
            }

            // ── Dry run: preview only, never touch the backend ──────
            // updateSaasTask PATCHes shared remote state (and addSaasComment
            // POSTs to it below), so --dry-run returns before either is
            // called. The fetchSaasTask conflict check above stays: it is a
            // read-only GET. The preview mirrors the local path's shape
            // (JSON payload { dryRun: true, ... }; human "[dry-run]" lines).
            if (opts.dryRun) {
              const dryUpdates: Record<string, unknown> = {};
              if (saasPatch.status !== undefined)
                dryUpdates.status = saasPatch.status;
              if (saasPatch.title !== undefined)
                dryUpdates.title = saasPatch.title;
              if (saasPatch.description !== undefined)
                dryUpdates.description = saasPatch.description;
              if (saasPatch.branchName !== undefined)
                dryUpdates.branchName = saasPatch.branchName;
              if (saasPatch.verified !== undefined)
                dryUpdates.verified = saasPatch.verified;
              if (saasPatch.needsAttention !== undefined)
                dryUpdates.needsAttention = saasPatch.needsAttention;
              if (saasPatch.attentionReasonId !== undefined)
                dryUpdates.attentionReasonId = saasPatch.attentionReasonId;
              if (saasPatch.links !== undefined)
                dryUpdates.links = saasLinks;
              // A `cannot` verdict also posts the reason as a comment (see
              // the write path below), so the preview names that second
              // write instead of letting --dry-run hide it.
              if (attestation.verdict === "cannot" && attestation.reason)
                dryUpdates.verifyReason =
                  `${attestation.reason} (would record as comment)`;
              if (dryRunReportName)
                dryUpdates.report = `${dryRunReportName} (would attach; source file kept)`;
              if (opts.comment?.trim()) dryUpdates.comment = "(would add)";
              // The set path stores the written comment's id as the reason
              // link in a second PATCH (ticket 0752d55c, reason-link fix);
              // the id does not exist yet at preview time.
              if (opts.setAttention && opts.comment?.trim())
                dryUpdates.attentionReasonId = "(would link reason comment)";
              const saasDryRunNextActions = opts.setStatus
                ? getNextActions(
                    opts.setStatus === "review"
                      ? "set-status:review"
                      : "set-status:in-progress",
                    editTargetId,
                  )
                : [];
              if (opts.json) {
                outputEnvelope({
                  ok: true,
                  json: opts.json,
                  payload: {
                    dryRun: true,
                    action: "update",
                    taskId: editTargetId,
                    updates: dryUpdates,
                    next_actions: saasDryRunNextActions,
                    ...onlineBackendFields(
                      editWorkspace ?? { id: "", apiUrl: getApiUrl() },
                    ),
                    ...noticeFields(editNotices),
                  },
                });
              } else {
                console.log(chalk.yellow("  [dry-run] Would update task:"));
                console.log(
                  chalk.dim(
                    `    ${onlineModeTag(editWorkspace ?? { id: "" })}`,
                  ),
                );
                console.log(chalk.dim(`    id: ${editTargetId}`));
                for (const [k, v] of Object.entries(dryUpdates)) {
                  console.log(chalk.dim(`    ${k}: ${v}`));
                }
                if (saasDryRunNextActions.length > 0)
                  printNextHint(saasDryRunNextActions);
              }
              return;
            }

            // Pre-gate (Stage 2, ADR-0006): INTENT payload (changed keys,
            // no generated ids); runs after the dry-run return, before the
            // PATCH. Deny/timeout/garbage/trust-fail BLOCKS with the
            // existing refusal shape + non-zero exit.
            let saasEditGateInstructions: string[] = [];
            {
              const { emitBeforeHook, beforeGateRefusal } = await import(
                "./core/hooks/emit.js"
              );
              const saasEditGate = await emitBeforeHook(
                { projectDir: resolve(dir), mode: "saas" },
                handle.scope,
                "task.update",
                {
                  payload: {
                    taskId: editTargetId,
                    changed: Object.keys(saasPatch),
                  },
                  task: null,
                  activityObject: { changed: Object.keys(saasPatch) },
                  bypass: isHookBypass(opts),
                  command: "tasks --edit",
                },
              );
              if (!saasEditGate.allowed) {
                const refusal = beforeGateRefusal(saasEditGate);
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: refusal.code,
                    message: refusal.message,
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${refusal.message}`));
                }
                process.exitCode = refusalExitCode(refusal.code);
                return;
              }
              if (saasEditGate.instructions.length > 0)
                saasEditGateInstructions = [...saasEditGate.instructions];
            }
            // The PATCH carries the FULL resolved id — a prefix never
            // reaches the server (this was the reported bug: --edit sent
            // the raw prefix while --get resolved it).
            const saasResult = await updateSaasTask(editTargetId, saasPatch, dir);
            if (!saasResult.ok) {
              // Like the --add path: a structured backend refusal (e.g.
              // INVALID_LINKS for a dangling parent) keeps its code so
              // CLI-online and hosted MCP refuse identically.
              const updateServerCode = saasResult.error.serverCode;
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  ...(updateServerCode
                    ? {
                        code: updateServerCode,
                        message: saasResult.error.message,
                      }
                    : {
                        ...saasFailure(saasResult.error),
                        message: `Failed to update task: ${editTargetId}`,
                      }),
                  json: opts.json,
                });
              } else if (updateServerCode) {
                console.log(chalk.red(`✗ ${saasResult.error.message}`));
              } else {
                console.log(chalk.red(`✗ Failed to update task: ${editTargetId}`));
                console.log(
                  chalk.yellow(
                    "  Ensure you are connected and the task ID exists in the online board.",
                  ),
                );
              }
              process.exitCode = ExitCode.GENERAL;
              return;
            }
            const saasResultData = saasResult.data;

            if (saasResultData.warning && !opts.json) {
              console.log(
                chalk.yellow(`⚠  Server warning: ${saasResultData.warning}`),
              );
            }

            let saasCommentError: string | undefined;
            let saasWrittenCommentId: string | null = null;
            let saasWrittenComment: SaasComment | null = null;
            if (opts.comment?.trim()) {
              const commented = await addSaasComment(
                editTargetId,
                opts.comment.trim(),
                dir,
              );
              if (commented.ok) {
                saasWrittenCommentId = commented.data.id;
                saasWrittenComment = commented.data;
                if (!opts.json) console.log(chalk.dim("  comment: added"));
              } else {
                saasCommentError = commented.error.message;
                if (!opts.json) {
                  console.log(
                    chalk.red(
                      `✗ Comment was NOT saved: ${commented.error.message}`,
                    ),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
              }
            }

            // Reason-comment link (ticket 0752d55c, reason-link fix): a
            // second PATCH storing the written comment's id, so the feed
            // tints the exact reason instead of proxying the latest
            // comment. Best-effort: the flag and the reason text already
            // landed (an older server strips the unknown key and the UI
            // falls back to the proxy), so a failure is a dim note, never
            // a refusal for data that is already on the server.
            if (opts.setAttention && saasWrittenCommentId !== null) {
              const linked = await updateSaasTask(
                editTargetId,
                { attentionReasonId: saasWrittenCommentId },
                dir,
              );
              if (!linked.ok && !opts.json) {
                console.log(
                  chalk.dim("  reason link: not stored (older server?)"),
                );
              }
            }

            // A "cannot" verdict's reason lives in activity (system comment)
            // on the local path — the verified column is a tri-state boolean
            // on BOTH sides with no free-text reason field — so mirror it
            // here as a SaaS comment instead of dropping it. The caller is
            // told plainly it landed as a comment (not a field), so nobody
            // believes a reason column was written. A lost reason is the
            // same loss as a lost --comment, so it earns the same
            // E_COMMENT_SAVE refusal the local path uses.
            let saasVerifyReasonError: string | undefined;
            if (attestation.verdict === "cannot" && attestation.reason) {
              const recorded = await addSaasComment(
                editTargetId,
                `**Cannot verify:** ${attestation.reason}`,
                dir,
              );
              if (recorded.ok) {
                if (!opts.json)
                  console.log(
                    chalk.dim("  verify reason: recorded as comment"),
                  );
              } else {
                saasVerifyReasonError = recorded.error.message;
                if (!opts.json) {
                  console.log(
                    chalk.red(
                      `✗ Verify reason was NOT recorded: ${saasVerifyReasonError}`,
                    ),
                  );
                }
                process.exitCode = ExitCode.GENERAL;
              }
            }

            const saasEditNextActions = opts.setStatus
              ? getNextActions(
                  opts.setStatus === "review"
                    ? "set-status:review"
                    : "set-status:in-progress",
                  editTargetId,
                )
              : [];
            // After-hook (Stage 1, ADR-0006): online update confirmed.
            // Partial paths (comment/verify-reason lost) refuse below but
            // still carry the task.update instructions for the confirmed
            // effect; the user comment (when written) adds task.comment in
            // the same action scope. System notes never emit (no cycle).
            const saasEditScope = handle.scope;
            // Generic contract (ticket 431ee1c0): the AFTER envelopes
            // carry the CONFIRMED server record as `task` (mapped onto
            // the local shape; payloads untouched) — the update names the
            // changed keys, the comment carries the written comment — as
            // `activityObject`. The mapper only refuses a row missing
            // id/title/createdAt; the fallback keeps the confirmed
            // id/title/status rather than a null.
            // Inferred `Task | { id, title, status }`: both arms satisfy
            // `HookTaskSnapshot` (full record or title-bearing partial).
            const saasEditSnapshot =
              toLocalTask(saasResultData.task) ?? {
                id: editTargetId,
                title: saasResultData.task.title,
                status: toCliStatus(saasResultData.task.status) as TaskStatus,
              };
            const saasEditChanged = { changed: Object.keys(saasPatch) };
            const saasEditUpdateInstructions = [
              ...saasEditGateInstructions,
              ...(await emitAfterHook(
              { projectDir: resolve(dir), mode: "saas" },
              saasEditScope,
              "task.update",
              { taskId: editTargetId, changed: Object.keys(saasPatch) },
              undefined,
              { task: saasEditSnapshot, activityObject: saasEditChanged },
              )),
            ];
            const saasEditCommentInstructions =
              saasWrittenCommentId !== null
                ? await emitAfterHook(
                    { projectDir: resolve(dir), mode: "saas" },
                    saasEditScope,
                    "task.comment",
                    {
                      taskId: editTargetId,
                      commentId: saasWrittenCommentId,
                      // The body this edit just wrote — the `to.text` preview.
                      text: saasWrittenComment?.body,
                    },
                    undefined,
                    {
                      task: saasEditSnapshot,
                      ...(saasWrittenComment !== null
                        ? { activityObject: saasWrittenComment }
                        : {}),
                    },
                  )
                : [];
            const saasEditInstructions = [
              ...saasEditUpdateInstructions,
              ...saasEditCommentInstructions,
            ];
            // Needs-attention (owner round 2): moving a flagged task into
            // progress surfaces the flag + reason — same helper the shared
            // operations use, so the wording cannot drift. Suppressed when
            // this same call set the flag (the agent just wrote the reason).
            const saasEditAttention =
              opts.setStatus === "in-progress" && !opts.setAttention
                ? attentionClaimAlert(
                    {
                      needsAttention:
                        "needsAttention" in saasEditSnapshot
                          ? (saasEditSnapshot.needsAttention ?? undefined)
                          : undefined,
                      comments:
                        "comments" in saasEditSnapshot
                          ? (saasEditSnapshot.comments ?? undefined)
                          : undefined,
                    },
                    editTargetId,
                  )
                : null;
            if (saasEditAttention) {
              editNotices.push({ ...saasEditAttention.notice });
              saasEditInstructions.push(saasEditAttention.instruction);
            }
            if (opts.json) {
              // A comment is part of the TASK DATA: losing it leaves the
              // task genuinely incomplete, so this stays a refusal with a
              // non-zero exit — mirroring the local path's combined
              // commentError/verifyReasonError block under one code.
              const saasLost = saasCommentError
                ? {
                    message: `Task updated, but the comment was NOT saved: ${saasCommentError}`,
                    suggestion:
                      'Re-add the comment with --edit <task-id> --comment "..."',
                  }
                : saasVerifyReasonError
                  ? {
                      message: `Task updated, but the verify reason was NOT recorded: ${saasVerifyReasonError}`,
                      suggestion:
                        'Re-record it with --edit <task-id> --set-verify cannot --verify-reason "<why>"',
                    }
                  : null;
              if (saasLost) {
                outputEnvelope({
                  ok: false,
                  code: "E_COMMENT_SAVE",
                  message: saasLost.message,
                  suggestion: saasLost.suggestion,
                  json: opts.json,
                  instructions: saasEditInstructions,
                });
              } else {
                outputEnvelope({
                  ok: true,
                  json: opts.json,
                  payload: {
                    task: saasResultData.task,
                    next_actions: saasEditNextActions,
                    ...onlineBackendFields(
                      editWorkspace ?? { id: "", apiUrl: getApiUrl() },
                    ),
                    // Two different fields on purpose: `warning` is the
                    // server's own passthrough STRING, `notices` is this CLI's
                    // structured array. A consumer that branches on one cannot
                    // trip over the other's shape.
                    ...(saasResultData.warning
                      ? { warning: saasResultData.warning }
                      : {}),
                    ...noticeFields(editNotices),
                    ...hookInstructionsField(saasEditInstructions),
                  },
                });
              }
            } else {
              console.log(
                chalk.green(`✓ Task updated: ${saasResultData.task.title}`) +
                  chalk.dim(
                    `  ${onlineModeTag(editWorkspace ?? { id: "" })}`,
                  ),
              );
              console.log(
                chalk.dim(
                  `  id: ${saasResultData.task.id} | status: ${toCliStatus(saasResultData.task.status)}`,
                ),
              );
              if (saasEditAttention)
                console.log(
                  chalk.yellow(`  ⚠ ${saasEditAttention.notice.message}`),
                );
              printHookInstructions(saasEditInstructions, opts.json);
              if (saasEditNextActions.length > 0)
                printNextHint(saasEditNextActions);
            }
            return;
          }

          // ── Local edit path ──────────────────────────────────────────────
          // The target was already resolved to its full id through the ONE
          // resolver above (exact id wins, UNIQUE prefix, E_AMBIGUOUS /
          // TASK_NOT_FOUND) — the write below takes the full id, so a
          // prefix can never hit an exact-match miss here while the gate
          // saw something else.
          const localProjectDir = resolve(dir);
          const resolvedTaskId = editTargetId;

          // Verify gate already checked above via checkReviewTransition

          if (opts.dryRun) {
            const dryUpdates: Record<string, unknown> = {};
            if (opts.title) dryUpdates.title = opts.title;
            if (opts.setStatus) dryUpdates.status = opts.setStatus;
            if (opts.description) dryUpdates.description = opts.description;
            if (dryRunReportName)
              dryUpdates.report = `${dryRunReportName} (would attach; source file kept)`;
            if (wantsParentChange)
              dryUpdates.parent =
                opts.parent === false || opts.setParent === ""
                  ? "(cleared)"
                  : (opts.setParent ?? "(cleared)");
            if (opts.branch) dryUpdates.branchName = opts.branch;
            if (attestation.verdict === "cannot") {
              dryUpdates.verified = "(cleared — cannot verify)";
              dryUpdates.verifyReason = attestation.reason;
            } else if (attestation.clear) {
              dryUpdates.verified = "(cleared)";
            } else if (attestation.value !== undefined) {
              dryUpdates.verified = attestation.value;
            }
            if (opts.setAttention) dryUpdates.needsAttention = true;
            else if (opts.clearAttention) dryUpdates.needsAttention = false;
            // The set path stores the written comment's id as the reason
            // link in a second write (ticket 0752d55c, reason-link fix); a
            // clear drops it. Neither id exists yet at preview time.
            if (opts.setAttention && opts.comment?.trim())
              dryUpdates.attentionReasonId = "(would link reason comment)";
            else if (opts.clearAttention)
              dryUpdates.attentionReasonId = "(cleared)";
            if (opts.json) {
              outputEnvelope({
                ok: true,
                json: opts.json,
                payload: {
                  dryRun: true,
                  action: "update",
                  taskId: resolvedTaskId,
                  updates: dryUpdates,
                  next_actions: opts.setStatus
                    ? getNextActions(
                        opts.setStatus === "review"
                          ? "set-status:review"
                          : "set-status:in-progress",
                        resolvedTaskId,
                      )
                    : [],
                },
              });
            } else {
              console.log(chalk.yellow("  [dry-run] Would update task:"));
              console.log(chalk.dim(`    id: ${resolvedTaskId}`));
              for (const [k, v] of Object.entries(dryUpdates)) {
                console.log(chalk.dim(`    ${k}: ${v}`));
              }
              if (opts.setStatus)
                printNextHint(
                  getNextActions(
                    opts.setStatus === "review"
                      ? "set-status:review"
                      : "set-status:in-progress",
                    resolvedTaskId,
                  ),
                );
            }
            return;
          }

          const updates: Partial<
            Pick<
              Task,
              | "status"
              | "title"
              | "description"
              | "branchName"
              | "verified"
              | "needsAttention"
              | "attentionReasonId"
              | "author"
              | "links"
            >
          > = {};
          if (opts.title) updates.title = opts.title;
          if (opts.setStatus) updates.status = opts.setStatus as TaskStatus;
          if (opts.description) updates.description = opts.description;
          if (opts.branch) updates.branchName = opts.branch;

          // Author attribution on status changes: claiming a task
          // (in-progress) sets the current git identity; any other transition
          // only backfills a missing author so an existing one is never lost.
          if (opts.setStatus) {
            const existingAuthor = listTasks(localProjectDir).find(
              (t) => t.id === resolvedTaskId,
            )?.author;
            if (opts.setStatus === "in-progress" || !existingAuthor) {
              updates.author = getGitUser(localProjectDir).name;
            }
          }

          // ── Parent link change (--set-parent / --no-parent) ────────────
          // The parent value resolves through the ONE resolver
          // (`resolveSaasTaskId`, shared with every other id-taking flag):
          // exact id wins, a UNIQUE prefix resolves, an ambiguous prefix is
          // E_AMBIGUOUS naming the candidates — never a silent first-match.
          // The pure helper then computes the new links (set/replace/clear
          // with exists/self/cycle validation).
          let parentDisplay: string | undefined;
          if (wantsParentChange) {
            const rawParent =
              opts.parent === false ? "" : (opts.setParent ?? "");
            if (rawParent === "") {
              const cleared = buildSetParentLinks({
                allTasks: listTasks(localProjectDir),
                taskId: resolvedTaskId,
                parentId: null,
              });
              if (!cleared.ok) {
                // The producer knows why it refused — pass its code straight
                // through instead of re-deriving one from the reason string.
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: cleared.code,
                    message: cleared.reason,
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${cleared.reason}`));
                }
                process.exitCode = ExitCode.NOT_FOUND;
                return;
              }
              updates.links = cleared.links;
              parentDisplay = "(cleared)";
            } else {
              const setParentResolved = resolveSaasTaskId(
                listTasks(localProjectDir).map((t) => ({
                  id: t.id,
                  title: t.title,
                })),
                rawParent,
              );
              if (!setParentResolved.ok) {
                // A dangling parent is a LINK problem: INVALID_LINKS on
                // every surface (same code the hosted backend and the MCP
                // path answer for the same mistake). Wording stays
                // human-friendly; only the code is unified.
                const setParentCode =
                  setParentResolved.code === "TASK_NOT_FOUND"
                    ? "INVALID_LINKS"
                    : setParentResolved.code;
                const setParentSuggestion =
                  setParentResolved.code === "TASK_NOT_FOUND"
                    ? "Run 'vibeflow tasks' to see available task IDs."
                    : "Use the full task id — run 'vibeflow tasks' to see available task IDs.";
                const setParentMessage =
                  setParentResolved.code === "TASK_NOT_FOUND"
                    ? `Parent task not found: ${rawParent}`
                    : setParentResolved.message;
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: setParentCode,
                    message: setParentMessage,
                    suggestion: setParentSuggestion,
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${setParentMessage}`));
                  console.log(chalk.dim(`  ${setParentSuggestion}`));
                }
                process.exitCode =
                  setParentCode === "INVALID_LINKS"
                    ? ExitCode.GENERAL
                    : setParentResolved.code === "TASK_NOT_FOUND"
                      ? ExitCode.NOT_FOUND
                      : ExitCode.USAGE;
                return;
              }
              const resolvedParentId = setParentResolved.id;
              const applied = buildSetParentLinks({
                allTasks: listTasks(localProjectDir),
                taskId: resolvedTaskId,
                parentId: resolvedParentId,
              });
              if (!applied.ok) {
                // The producer knows why it refused — pass its code straight
                // through instead of re-deriving one from the reason string.
                const appliedSuggestion =
                  applied.code === "TASK_NOT_FOUND" ||
                  applied.code === "INVALID_LINKS"
                    ? "Run 'vibeflow tasks' to see available task IDs."
                    : undefined;
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code: applied.code,
                    message: applied.reason,
                    suggestion: appliedSuggestion,
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${applied.reason}`));
                  console.log(
                    chalk.dim(
                      `  Run 'vibeflow tasks' to see available task IDs.`,
                    ),
                  );
                }
                process.exitCode =
                  applied.code === "TASK_NOT_FOUND"
                    ? ExitCode.NOT_FOUND
                    : applied.code === "INVALID_LINKS"
                      ? ExitCode.GENERAL
                      : ExitCode.USAGE;
                return;
              }
              updates.links = applied.links;
              parentDisplay = resolvedParentId;
            }
          }

          // ── relates / blocks links (--relates / --blocks / --unrelates /
          // --unblocks) ───────────────────────────────────────────────────
          // Additive and surgical, matching the MCP addLinks/removeLinks
          // exactly: each flag is applied through the same pure helpers, in the
          // same order (adds then removes), against the state the previous
          // flag left behind. Nothing here can drop a link the caller did not
          // name — that guarantee is the whole reason these exist, and the CLI
          // previously could not express relates/blocks AT ALL.
          const linksAddRequests = [
            ...(opts.relates ?? []).map((raw) => ({
              raw,
              type: "relates" as const,
            })),
            ...(opts.blocks ?? []).map((raw) => ({
              raw,
              type: "blocks" as const,
            })),
          ];
          const linksRemoveRequests = [
            ...(opts.unrelates ?? []).map((raw) => ({
              raw,
              type: "relates" as const,
            })),
            ...(opts.unblocks ?? []).map((raw) => ({
              raw,
              type: "blocks" as const,
            })),
          ];

          if (linksAddRequests.length > 0 || linksRemoveRequests.length > 0) {
            // Every id-taking link flag resolves through the ONE resolver
            // (`resolveSaasTaskId`) BEFORE any link is touched: exact id
            // wins, a UNIQUE prefix resolves, an ambiguous prefix is
            // E_AMBIGUOUS naming the candidates — never a silent
            // first-match. A dangling target is refused here with the same
            // wording the SaaS path uses.
            const resolveEditLinkTargets = (
              requests: Array<{ raw: string; type: "relates" | "blocks" }>,
            ): Array<{ id: string; type: "relates" | "blocks" }> | null => {
              const resolvedRows = listTasks(localProjectDir).map((t) => ({
                id: t.id,
                title: t.title,
              }));
              const out: Array<{ id: string; type: "relates" | "blocks" }> =
                [];
              for (const req of requests) {
                const linkResolved = resolveSaasTaskId(
                  resolvedRows,
                  req.raw,
                );
                if (!linkResolved.ok) {
                  const linkMessage =
                    linkResolved.code === "TASK_NOT_FOUND"
                      ? `Task ${req.raw} not found`
                      : linkResolved.message;
                  const linkSuggestion =
                    linkResolved.code === "TASK_NOT_FOUND"
                      ? "Run 'vibeflow tasks' to see available task IDs."
                      : "Use the full task id — run 'vibeflow tasks' to see available task IDs.";
                  if (opts.json) {
                    outputEnvelope({
                      ok: false,
                      code: linkResolved.code,
                      message: linkMessage,
                      suggestion: linkSuggestion,
                      json: opts.json,
                    });
                  } else {
                    console.log(chalk.red(`✗ ${linkMessage}`));
                    console.log(chalk.dim(`  ${linkSuggestion}`));
                  }
                  process.exitCode =
                    linkResolved.code === "TASK_NOT_FOUND"
                      ? ExitCode.NOT_FOUND
                      : ExitCode.USAGE;
                  return null;
                }
                out.push({ id: linkResolved.id, type: req.type });
              }
              return out;
            };
            const resolvedAdds =
              resolveEditLinkTargets(linksAddRequests);
            if (!resolvedAdds) return;
            const resolvedRemoves = resolveEditLinkTargets(
              linksRemoveRequests,
            );
            if (!resolvedRemoves) return;
            const applyLinkChange = (): boolean => {
              // Fold whatever --set-parent already decided into the board the
              // helpers validate against, so a single call can move the parent
              // and add a relates link without one clobbering the other.
              let board = listTasks(localProjectDir);
              if (updates.links !== undefined) {
                board = board.map((t) =>
                  t.id === resolvedTaskId ? { ...t, links: updates.links } : t,
                );
              }

              const refuse = (
                reason: string,
                code: string,
              ): boolean => {
                if (opts.json) {
                  outputEnvelope({
                    ok: false,
                    code,
                    message: reason,
                    suggestion:
                      code === "TASK_NOT_FOUND"
                        ? "Run 'vibeflow tasks' to see available task IDs."
                        : undefined,
                    json: opts.json,
                  });
                } else {
                  console.log(chalk.red(`✗ ${reason}`));
                  console.log(
                    chalk.dim(
                      `  Run 'vibeflow tasks' to see available task IDs.`,
                    ),
                  );
                }
                process.exitCode =
                  code === "TASK_NOT_FOUND" ? ExitCode.NOT_FOUND : ExitCode.USAGE;
                return false;
              };

              for (const add of resolvedAdds) {
                const added = buildAddLinks({
                  allTasks: board,
                  taskId: resolvedTaskId,
                  incoming: [{ taskId: add.id, type: add.type }],
                });
                if (!added.ok) return refuse(added.reason, added.code);
                updates.links = added.links;
                board = board.map((t) =>
                  t.id === resolvedTaskId ? { ...t, links: added.links } : t,
                );
              }

              for (const remove of resolvedRemoves) {
                const removed = buildRemoveLinks({
                  allTasks: board,
                  taskId: resolvedTaskId,
                  remove: [{ taskId: remove.id, type: remove.type }],
                });
                if (!removed.ok) return refuse(removed.reason, removed.code);
                updates.links = removed.links;
                board = board.map((t) =>
                  t.id === resolvedTaskId ? { ...t, links: removed.links } : t,
                );
              }

              return true;
            };

            if (!applyLinkChange()) return;
          }

          // Warn when setting a Research task to in-progress — should not implement.
          // Also detect in-progress conflicts (task already claimed by another agent/user).
          if (opts.setStatus === "in-progress") {
            const projectDir = resolve(dir);
            // Exact lookup on the already-resolved id — never a second
            // prefix guess.
            const editedTask = listTasks(projectDir).find(
              (t) => t.id === editTargetId,
            );
            if (editedTask) {
              if ((editedTask.type ?? "").toLowerCase() === "research") {
                editNotices.push({
                  code: "RESEARCH_NO_IMPLEMENT",
                  message:
                    "This is a Research task. Policy: do NOT implement code — research only, attach a .md report file, leave a summary comment, mark as review.",
                });
                if (!opts.json) {
                  console.log(
                    chalk.yellow(
                      "⚠  WARNING: This is a Research task. Policy: do NOT implement code.",
                    ),
                  );
                  console.log(
                    chalk.yellow(
                      "   Research only — attach a .md report file, leave a summary comment, mark as review.",
                    ),
                  );
                  console.log();
                }
              }
              if (editedTask.status === "in-progress") {
                const lastUpdated = editedTask.updated
                  ? new Date(editedTask.updated).toLocaleString()
                  : "unknown";
                const assignee = editedTask.author ?? "another user";
                editNotices.push({
                  code: "ALREADY_IN_PROGRESS",
                  message: `Task is already in-progress (author: ${assignee}, last updated: ${lastUpdated}) — another agent or user may be working on this task.`,
                });
                if (!opts.json) {
                  console.log(
                    chalk.yellow(
                      `⚠  Task is already in-progress (author: ${assignee}, last updated: ${lastUpdated})`,
                    ),
                  );
                  console.log(
                    chalk.yellow(
                      "   Another agent or user may be working on this task.",
                    ),
                  );
                  console.log(
                    chalk.yellow(
                      "   Proceeding — but verify the task is not being worked on elsewhere.",
                    ),
                  );
                  console.log();
                }
              }
            }
          }

          // Research report upload + gate already handled above (before SaaS path)

          // Reset the verify flag when claiming a task for new work. Clear it
          // to `undefined` (omit the key) rather than writing `false`, so the
          // persisted value stays tri-state: `true` = the agent verified the
          // task IS implemented correctly, `false` = the agent verified it is
          // NOT, absence = nothing assessed yet.
          if (opts.setStatus === "in-progress") {
            updates.verified = undefined;
          }

          // Agent verdict, applied after the reset-on-claim above: the reset
          // is the default for a claim that carries no verdict, while a verdict
          // passed deliberately in the same call (e.g. in-progress +
          // --set-verify fail) is what gets recorded. `cannot` clears the key
          // (absent = not assessed — no badge) — distinct from `fail`, which
          // stores false (verified WRONG).
          if (attestation.verdict === "cannot") {
            updates.verified = undefined;
          } else if (attestation.clear) {
            updates.verified = undefined;
          } else if (attestation.value !== undefined) {
            updates.verified = attestation.value;
          }

          // Needs-attention flag (ticket 0752d55c): plain boolean write —
          // set writes true, clear writes false and drops the reason link
          // (absence = no link). The --comment gate above guarantees the
          // reason travels with every set; the link rides a second
          // updateTask after the comment below, once its id exists.
          if (opts.setAttention) updates.needsAttention = true;
          else if (opts.clearAttention) {
            updates.needsAttention = false;
            updates.attentionReasonId = undefined;
          }

          // Pre-gate (Stage 2, ADR-0006): INTENT payload (changed keys,
          // no generated ids); runs before the write. Deny/timeout/
          // garbage/trust-fail BLOCKS with the existing refusal shape +
          // non-zero exit.
          let localEditGateInstructions: string[] = [];
          {
            const { emitBeforeHook, beforeGateRefusal } = await import(
              "./core/hooks/emit.js"
            );
            const localEditGate = await emitBeforeHook(
              { projectDir: localProjectDir, mode: "local" },
              handle.scope,
              "task.update",
              {
                payload: {
                  taskId: resolvedTaskId,
                  changed: Object.keys(updates),
                },
                task: null,
                activityObject: { changed: Object.keys(updates) },
                bypass: isHookBypass(opts),
                command: "tasks --edit",
              },
            );
            if (!localEditGate.allowed) {
              const refusal = beforeGateRefusal(localEditGate);
              if (opts.json) {
                outputEnvelope({
                  ok: false,
                  code: refusal.code,
                  message: refusal.message,
                  json: opts.json,
                });
              } else {
                console.log(chalk.red(`✗ ${refusal.message}`));
              }
              process.exitCode = refusalExitCode(refusal.code);
              return;
            }
            if (localEditGate.instructions.length > 0)
              localEditGateInstructions = [...localEditGate.instructions];
          }
          // Claim LEASE (ticket dh4jdeta): the status write IS the claim, so
          // the lease rides the SAME locked write — never a second pass. A
          // status→in-progress write claims (or renews this holder's live
          // lease, or re-admits an expired one with a new fencing token); an
          // explicit --lease-token renews and carries the fence. A refused
          // lease aborts the write entirely — nothing is persisted.
          // The HOLDER is resolved inside the store (agent-session id, else the
          // git/OS user): the CLI surface carries no identity of its own, and a
          // renewal is fenced by the TOKEN, not by the name.
          const leaseRequest =
            opts.leaseToken !== undefined
              ? ({ mode: "renew", token: opts.leaseToken } as const)
              : opts.setStatus === "in-progress"
                ? ({ mode: "claim" } as const)
                : undefined;
          // The id was resolved above, so a miss here is only a
          // delete-between-reads race — still refused, never a guess.
          let updated: Task | null;
          try {
            updated = updateTask(
              dir,
              resolvedTaskId,
              updates,
              leaseRequest ? { lease: leaseRequest } : {},
            );
          } catch (err) {
            if (!(err instanceof TaskLeaseRefusedError)) throw err;
            // The LOSER is told who holds the task and when the lease ends —
            // holder identity + expiry, the same fields the hosted surface
            // returns (parity: `LEASE_HELD` / `LEASE_STALE`).
            const { code, holder, token, expiresAt } = err.refusal;
            const message =
              code === "LEASE_HELD"
                ? `Task is leased by ${holder} until ${expiresAt} — another agent is working on it.`
                : `Lease token ${opts.leaseToken} is stale (current holder ${holder}, token ${token}, until ${expiresAt}) — the task was taken over.`;
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code,
                message,
                details: { holder, token, expiresAt },
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ ${message}`));
              console.log(
                chalk.dim(
                  `  Lease: holder ${holder}, token ${token}, expires ${expiresAt}`,
                ),
              );
            }
            process.exitCode = ExitCode.CONFLICT;
            return;
          }
          if (!updated) {
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: "TASK_NOT_FOUND",
                message: `Task not found: ${editTargetId}`,
                suggestion: "Run 'vibeflow tasks' to see available task IDs.",
                json: opts.json,
              });
            } else {
              console.log(chalk.red(`✗ Task not found: ${editTargetId}`));
              console.log(
                chalk.yellow(
                  `  Run 'vibeflow tasks' to see available task IDs.`,
                ),
              );
            }
            process.exitCode = ExitCode.NOT_FOUND;
            return;
          }

          // A comment is written whenever --comment is supplied, whatever the
          // status. It must be AWAITED before reporting success: addComment is
          // async and takes a task lock, so an un-awaited call is a floating
          // promise that races process exit and silently loses the comment.
          let commentError: string | undefined;
          let localEditCommentId: string | null = null;
          let localEditCommentRecord: TaskComment | null = null;
          if (opts.comment?.trim()) {
            try {
              const localEditComment = await addComment(
                resolve(dir),
                resolvedTaskId,
                "agent",
                opts.comment.trim(),
              );
              localEditCommentId = localEditComment.id;
              localEditCommentRecord = localEditComment;
            } catch (err) {
              commentError = err instanceof Error ? err.message : String(err);
            }
          }

          // The edit's confirmed effects are reported by the after-hooks
          // below (`task.update`, plus `task.comment` when the comment
          // landed); the invocation boundary projects the LAST of them into
          // the one notification event (ticket ecba6126). Its `changed` is
          // the confirmed key list — the richer answer, not a second
          // flag-derived one.

          // Reason-comment link (ticket 0752d55c, reason-link fix): store the
          // written comment's id on the task so the feed tints the exact
          // reason instead of proxying the latest comment. Best-effort like
          // the operations path: flag + reason text already landed.
          if (opts.setAttention && localEditCommentId !== null) {
            updateTask(dir, resolvedTaskId, {
              attentionReasonId: localEditCommentId,
            });
          }

          // A "cannot" verdict's reason is recorded in the task's activity
          // (system comment) so the detail panel shows why the task carries no
          // verdict. Only reachable when the verdict + reason passed the gate.
          // Losing it is the SAME situation as losing `--comment` — task data
          // the caller explicitly asked for went missing — so it earns the
          // same `E_COMMENT_SAVE` refusal below rather than a warning printed
          // to stdout where a `--json` consumer cannot see it.
          let verifyReasonError: string | undefined;
          if (attestation.verdict === "cannot" && attestation.reason) {
            try {
              await addComment(
                resolve(dir),
                resolvedTaskId,
                "agent",
                `**Cannot verify:** ${attestation.reason}`,
                undefined,
                "system",
              );
            } catch (err) {
              verifyReasonError =
                err instanceof Error ? err.message : String(err);
            }
          }

          // What this run LOST, decided once and consumed by every writer
          // below (human printer, --json envelope, auto-commit skip, exit
          // code). A comment is TASK DATA: losing it leaves the task genuinely
          // incomplete, so it is a refusal with a non-zero exit — never a
          // green success line that hides it. (A commit, by contrast, is a
          // VCS side-effect outside the task data, so that one stays a
          // notice; see the auto-commit block.)
          //
          // A lost `--verify-reason` is the same loss with the same remedy, so
          // it is the same code: one code, one meaning. Both wordings name the
          // remedy on BOTH surfaces.
          const lostWrite = commentError
            ? {
                message: `Task updated, but the comment was NOT saved: ${commentError}`,
                suggestion:
                  'Re-add the comment with --edit <task-id> --comment "..."',
              }
            : verifyReasonError
              ? {
                  message: `Task updated, but the verify reason was NOT recorded: ${verifyReasonError}`,
                  suggestion:
                    'Re-record it with --edit <task-id> --set-verify cannot --verify-reason "<why>"',
                }
              : undefined;

          // What the verdict write DID — stated because the caller cannot see
          // it in the task file. `cannot` leaves `verified` ABSENT by design
          // (tri-state: true = verified correct, false = verified WRONG,
          // absent = not assessed / no badge) and its reason lives in the
          // activity comment, not in a field, on either surface. So a reader
          // who opens the json sees no verdict and no reason field and cannot
          // tell "recorded" from "dropped" — which is exactly the
          // misdiagnosis that produced this fix: the verdict WAS recorded, on
          // annotated and unannotated tasks alike, while the success line said
          // nothing about it. One wording, used by the human line and the
          // --json payload so the two cannot disagree.
          const verifyOutcome =
            attestation.verdict === "pass"
              ? "verify: pass — recorded (verified=true)"
              : attestation.verdict === "fail"
                ? "verify: fail — recorded (verified=false; the review gate blocks it)"
                : attestation.verdict === "cannot"
                  ? "verify: cannot — no badge (verified left absent); reason recorded in activity"
                  : undefined;

          const localEditNextActions = opts.setStatus
            ? getNextActions(
                opts.setStatus === "review"
                  ? "set-status:review"
                  : "set-status:in-progress",
                resolvedTaskId,
              )
            : [];
          // After-hook (Stage 1, ADR-0006): legacy local edit writes
          // through core/tasks.ts directly, so the CLI handler is the
          // event-owning site (same shared helper the operations use).
          // The update is confirmed (updated already written); partial
          // paths (lostWrite) refuse below but still carry the task.update
          // instructions for the confirmed effect. The user comment (when
          // written) adds task.comment in the same action scope; the
          // system `cannot` note never emits (no hook cycle).
          const localEditScope = handle.scope;
          // Generic contract (ticket 431ee1c0): the AFTER envelopes carry
          // the CONFIRMED post-write record as `task` (payloads untouched)
          // — the update names the changed keys, the comment carries the
          // written comment — as `activityObject`.
          const localEditChanged = { changed: Object.keys(updates) };
          const localEditUpdateInstructions = [
            ...localEditGateInstructions,
            ...(await emitAfterHook(
              { projectDir: localProjectDir, mode: "local" },
              localEditScope,
              "task.update",
              { taskId: resolvedTaskId, changed: Object.keys(updates) },
              undefined,
              { task: updated, activityObject: localEditChanged },
            )),
          ];
          const localEditCommentInstructions =
            localEditCommentId !== null
              ? await emitAfterHook(
                  { projectDir: localProjectDir, mode: "local" },
                  localEditScope,
                  "task.comment",
                  { taskId: resolvedTaskId, commentId: localEditCommentId, text: localEditCommentRecord?.text },
                  undefined,
                  {
                    task: updated,
                    ...(localEditCommentRecord !== null
                      ? { activityObject: localEditCommentRecord }
                      : {}),
                  },
                )
              : [];
          const localEditInstructions = [
            ...localEditUpdateInstructions,
            ...localEditCommentInstructions,
          ];
          // Needs-attention (owner round 2): moving a flagged task into
          // progress surfaces the flag + reason — same helper the shared
          // operations use, so the wording cannot drift. Suppressed when
          // this same call set the flag (the agent just wrote the reason).
          const localEditAttention =
            opts.setStatus === "in-progress" && !opts.setAttention
              ? attentionClaimAlert(updated, resolvedTaskId)
              : null;
          if (localEditAttention) {
            editNotices.push({ ...localEditAttention.notice });
            localEditInstructions.push(localEditAttention.instruction);
          }
          // The success envelope is written AFTER the auto-commit below, so a
          // commit that did not happen rides the same payload as a `notices`
          // entry instead of being a second document — and the exit code stays
          // 0, because the task data is already on disk and retrying the edit
          // would be wrong. The collection itself is declared far above (next
          // to the `--set-status done` note) so every note of this command
          // lands in one array.
          if (!opts.json) {
            if (lostWrite) {
              // The status write DID land — so the refusal says both halves
              // instead of printing a green tick that hides the lost task
              // data behind an exit code a human never reads.
              console.log(chalk.red(`✗ ${lostWrite.message}`));
              console.log(chalk.dim(`  ${lostWrite.suggestion}`));
            } else {
              console.log(chalk.green(`✓ Task updated: ${updated.title}`));
              console.log(
                chalk.dim(`  id: ${updated.id} | status: ${updated.status}`),
              );
              if (parentDisplay !== undefined)
                console.log(chalk.dim(`  parent: ${parentDisplay}`));
              if (opts.comment?.trim())
                console.log(chalk.dim(`  comment: added`));
              // The verdict the store now holds — see verifyOutcome above.
              if (verifyOutcome)
                console.log(chalk.dim(`  ${verifyOutcome}`));
              if (localEditAttention)
                console.log(
                  chalk.yellow(`  ⚠ ${localEditAttention.notice.message}`),
                );
              printHookInstructions(localEditInstructions, opts.json);
              if (localEditNextActions.length > 0)
                printNextHint(localEditNextActions);
            }
          }
          if (lostWrite) {
            if (opts.json) {
              outputEnvelope({
                ok: false,
                code: "E_COMMENT_SAVE",
                message: lostWrite.message,
                suggestion: lostWrite.suggestion,
                json: opts.json,
                instructions: localEditInstructions,
              });
            }
            process.exitCode = ExitCode.GENERAL;
          }

          // ── Auto-commit (runs after task status + comment are already saved) ──────
          // Keeping this after updateTask/addComment ensures comment is preserved even
          // when git commit fails. Failure sets exitCode=1 but does NOT undo the task.
          if (opts.setStatus === "review" && !lostWrite) {
            const autoDir = resolve(dir);
            const autoSettings = loadSettings(autoDir);
            if (autoSettings.autoCommit && opts.commitMessage?.trim()) {
              // Exact lookup on the already-resolved id — never a second
              // prefix guess (and absent for an online-only task with no
              // local clone, in which case there is nothing local to
              // commit and the block is skipped, as before).
              const taskForCommit = listTasks(autoDir).find(
                (t) => t.id === editTargetId,
              );
              if (taskForCommit) {
                const { commitTaskChanges } = await import("./core/git.js");
                const commitResult = commitTaskChanges(
                  autoDir,
                  taskForCommit.id,
                  opts.commitMessage.trim(),
                );
                if (commitResult.ok) {
                  // Human notices only — under --json stdout already carried
                  // the envelope; progress/failure is signalled by the exit code.
                  // A linked HEAD created no new commit, so "Committed" would
                  // be the same lie this fix removes — say what happened.
                  if (!opts.json) {
                    if (commitResult.linkedExisting) {
                      console.log(
                        chalk.green(
                          `✓ Already committed: ${opts.commitMessage.trim()} ${formatCommitTag(taskForCommit.id)}`,
                        ),
                      );
                      console.log(
                        chalk.dim(
                          `  linked HEAD: ${commitResult.sha} (nothing new to commit)`,
                        ),
                      );
                    } else {
                      console.log(
                        chalk.green(
                          `✓ Committed: ${opts.commitMessage.trim()} ${formatCommitTag(taskForCommit.id)}`,
                        ),
                      );
                      console.log(chalk.dim(`  sha: ${commitResult.sha}`));
                    }
                  }

                  if (autoSettings.autoPush) {
                    if (!opts.json) console.log(chalk.dim("  pushing..."));
                    const pushed = operations.tryAutoPush(autoDir, {
                      captureOutput: opts.json,
                    });
                    if (pushed.ok) {
                      if (!opts.json) console.log(chalk.green("✓ Pushed"));
                    } else if (!opts.json) {
                      console.log(
                        chalk.yellow("⚠ Push failed. Run 'git push' manually."),
                      );
                      if (pushed.error)
                        console.log(chalk.dim(`  reason: ${pushed.error}`));
                    }
                  }
                } else {
                  // Task status and comment are ALREADY saved — only the commit failed.
                  // Say so plainly: the old wording implied nothing was written.
                  // This is a NOTICE, not a refusal (see the note above the
                  // auto-commit block): the task data is on disk, so `ok` stays
                  // true, the exit code stays 0, and the note rides the payload.
                  const taskFilePath = findTaskFilePath(
                    autoDir,
                    taskForCommit.id,
                  );
                  const relTaskPath = taskFilePath
                    ? relative(autoDir, taskFilePath)
                    : `.vibeflow/tasks/<date>/${taskForCommit.id}.json`;
                  const stageHint = `Stage the task's own file, then commit manually: git add ${relTaskPath}`;
                  editNotices.push({
                    code: "GIT_COMMIT_FAILED",
                    message: commitResult.error
                      ? `Task WAS updated (status + comment saved), but the commit did NOT happen: ${commitResult.error}`
                      : "Task WAS updated (status + comment saved), but the commit did NOT happen.",
                  });
                  if (!opts.json) {
                    console.log(
                      chalk.yellow(
                        "⚠ Task WAS updated (status + comment saved), but the commit did NOT happen.",
                      ),
                    );
                    console.log(chalk.dim(`  ${stageHint}`));
                    if (commitResult.error)
                      console.log(chalk.dim(`  reason: ${commitResult.error}`));
                  }
                }
              }
            }
          }

          // The success envelope is written last so `notices` describes the run
          // the consumer actually got — including a commit that did not land.
          // `verification` states the verdict this run wrote, in the SAME
          // wording the human line uses, because the store cannot show it:
          // `cannot` leaves `verified` absent and its reason lives in the
          // activity comment (see verifyOutcome above).
          if (opts.json && !lostWrite) {
            // --fields narrows the returned task (same selector the MCP
            // update_task `fields` takes; parity contract 83159002).
            const editFields = opts.fields
              ? opts.fields
                  .split(",")
                  .map((f: string) => f.trim())
                  .filter(Boolean)
              : [];
            // SAFETY: Task objects are plain JSON-serializable; Record<string, unknown> is the superset for field picking.
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                task: pickFields(
                  updated as unknown as Record<string, unknown>,
                  editFields,
                ),
                ...(verifyOutcome
                  ? {
                      verification: {
                        verdict: attestation.verdict,
                        // null, not false: `cannot` writes ABSENCE, and a
                        // stored false would read as "verified WRONG".
                        verified: updated.verified ?? null,
                        ...(attestation.verdict === "cannot"
                          ? { reasonRecorded: true }
                          : {}),
                      },
                    }
                  : {}),
                next_actions: localEditNextActions,
                ...noticeFields(editNotices),
                ...hookInstructionsField(localEditInstructions),
              },
            });
          }

          return;
        }

        // ── List mode ──────────────────────────────────────────────────────
        if (
          opts.status &&
          !VALID_STATUSES.includes(
            opts.status as (typeof VALID_STATUSES)[number],
          )
        ) {
          if (opts.json) {
            outputEnvelope({
              ok: false,
              code: "E_USAGE",
              message: `Invalid status filter: "${opts.status}"`,
              suggestion: `Valid statuses: ${VALID_STATUSES.join(" | ")} — Example: vibeflow tasks --status todo`,
              json: opts.json,
            });
          } else {
            console.log(
              chalk.red(`✗ Invalid status filter: "${opts.status}"`),
            );
            console.log(
              chalk.yellow(`  Valid statuses: ${VALID_STATUSES.join(" | ")}`),
            );
            console.log(chalk.dim(`  Example: vibeflow tasks --status todo`));
          }
          process.exitCode = ExitCode.USAGE;
          return;
        }
        if (opts.type && !validateTypeFilter(opts.type, opts.json)) return;

        const parsedFields = opts.fields
          ? opts.fields
              .split(",")
              .map((f: string) => f.trim())
              .filter(Boolean)
          : [];

        // ── Reads through the operations layer (P2, ticket d7b9dc13) ──────
        // Every row below arrives through the named registered operations
        // (`listTasks` / `listAllTasksForCli`), which read through
        // `resolveReadPorts` — the ONE shared local-vs-remote authority the
        // MCP read operations use. This branch resolves no store on its own:
        // no `listTasksWithPaths`/`fetchSaasTasks` snapshot here, no inline
        // filter/scope/sort/limit reimplementation. A remote failure refuses
        // below (never a local fallback); envelopes are assembled by
        // `cli/renderers/task-reads.ts` from the operation result.
        // Behaviour notes vs the inline code this replaces:
        // - filtered remote queries now include matching children (the
        //   shared listing contract, ticket scope) instead of the old
        //   remote-only root scoping;
        // - `--all` is honoured in remote mode (bounded internal paging)
        //   instead of silently returning the default page;
        // - projections carry commentCount/fileCount from the read ports
        //   (ticket b2e56212), so nothing silently hides.
        const mode = await getMode(dir);
        // The linked board (backend signal, ticket la1kmhzlfbo368aor1497vnb).
        const listWorkspace = mode === "saas" ? readProjectPointer(dir) : null;
        const listOpCtx: OperationContext = {
          projectDir: resolve(dir),
          mode: mode === "saas" ? "saas" : "local",
          hookScope: handle.scope,
        };
        // WHICH SOURCE ANSWERED `--mine` (ticket prrdscuqf4cr1rgwao81lc6b). One
        // word, on the human summary line only: an identity inherited from this
        // project's live attach is a name the process never stated, so it must be
        // traceable ("why is it listing BO's tickets?") rather than mysterious.
        // Human mode only — no `--json` shape moves for a caveat.
        const mineOrigin =
          opts.mine === true
            ? (() => {
                const actor = resolveBoardActor(process.env, {
                  projectDir: listOpCtx.projectDir,
                });
                return actor === undefined
                  ? ""
                  : chalk.dim(` · ${boardActorOrigin(actor)}`);
              })()
            : "";
        const listBackend = resolveReadBackend(mode);
        const taskLimit = resolveListLimit(opts.limit);
        const rawLimit =
          opts.limit === undefined ? undefined : parseInt(opts.limit, 10);
        const listInput = {
          // opts.status/type were validated above against the same
          // TASK_STATUSES / VALID_FILTER_TYPES vocabularies the operation
          // schema declares; the casts only satisfy the narrower input
          // type. --type matching stays case-insensitive inside the
          // shared listing model.
          status: opts.status as ListTasksInputType["status"],
          type: opts.type as ListTasksInputType["type"],
          user: opts.user,
          // Assignee / mine (ticket yvoyu610qga983be03cc7uoy): both pass
          // straight through — the operation owns the $VIBEFLOW_ACTOR
          // resolution and its refusal, so the CLI and list_tasks cannot
          // disagree about who "mine" is, or about what happens when the
          // process has no board identity.
          assignee: opts.assignee,
          mine: opts.mine === true,
          tag: opts.tag,
          // Fuzzy search (ticket mq8azbxthl824162fnr4at49): passed straight
          // through — the operation validates the length via the schema and
          // the shared model ranks; blank behaves like no search.
          search: opts.search,
          children: opts.children,
        };
        // The operation takes the schema OUTPUT type (defaults applied):
        // an omitted --limit resolves to the default SILENTLY here — the
        // same answer the model gives for `undefined` — while an explicit
        // bad value (0/NaN) still passes through and rides the model LOUD
        // via `limitNotice`. `children` omitted and false are the same
        // query.
        const listResult = opts.all
          ? await operations.listAllTasksForCli(listOpCtx, {
              ...listInput,
              pageSize: taskLimit,
            })
          : await operations.listTasks(listOpCtx, {
              ...listInput,
              limit:
                rawLimit === undefined ? DEFAULT_LIST_LIMIT : rawLimit,
              children: opts.children ?? false,
            });
        // The ok arm carries data unconditionally (a valid page, possibly
        // empty); the second disjunct is unreachable fail-closed belt.
        if (!listResult.ok || !listResult.data) {
          const error = !listResult.ok
            ? listResult.error
            : {
                code: "LIST_TASKS_ERROR",
                message: "The board answered without rows — retry the listing.",
              };
          const refusal = operationRefusalEnvelope(error);
          if (opts.json) {
            outputEnvelope({ ...refusal, json: opts.json });
          } else {
            console.log(chalk.red(`✗ ${refusal.message}`));
            if (refusal.suggestion) {
              console.log(chalk.yellow(`  ${refusal.suggestion}`));
            }
          }
          process.exitCode = refusalExitCode(error.code);
          return;
        }
        const listed = listResult.data;
        const listNotices = listResult.steps ?? [];
        if (!opts.json)
          for (const notice of listNotices) console.error(notice.message);
        // --user validation against the board's author list, read through
        // the ports (the operation already applied the filter; this only
        // preserves the E_USAGE recovery naming the available users).
        if (opts.user) {
          const { store: userScopeStore } = resolveReadPorts(listOpCtx);
          const userScope = await userScopeStore.listTasks(
            listOpCtx.projectDir,
          );
          if (!validateUserFilter(opts.user, userScope, opts.json)) return;
        }
        if (listBackend === "remote") {

          if (opts.json) {
            // REMOTE MODE (ticket 9bb350a7): the legacy `tasks` +
            // `hiddenChildren` envelope, assembled by the read renderer
            // from the operation result — the position vocabulary
            // (offset/remaining/nextCursor) is a local-envelope concern
            // and is never invented here, but `order` IS echoed: a search
            // answer is relevance-ranked and the operation reports which
            // order it applied. Rows are the mapped
            // remote records through the shared listing model, so an
            // unfiltered listing still hides children and `--children`
            // still reveals them.
            outputEnvelope({
              ok: true,
              json: opts.json,
              payload: {
                ...remoteListJsonPayload(listed, parsedFields),
                ...onlineBackendFields(
                  listWorkspace ?? { id: "", apiUrl: getApiUrl() },
                ),
              },
            });
            return;
          }

          // Rows are the operation's mapped remote records (already
          // filtered/scoped/sorted/limited by the shared listing model).
          // Field notes vs the raw rows above: `created` (not createdAt),
          // comments carry `text` (not body), files carry names only (no
          // inlined content — content would cost a hydration request per
          // task, the N+1 the unhydrated listing removed), and list rows
          // carry no detail relations (parentId/children ride the --get
          // detail response, never the listing).
          // Counts ride the row as plain data (the mapped record carries
          // whatever the server sent); the Task TYPE does not name them,
          // so the read is spelled through this row alias, not any-casts.
          type RemoteListRow = Task & {
            commentCount?: number;
            fileCount?: number;
          };
          const remoteRows = listed.tasks as RemoteListRow[];
          const hasResearchTasks = remoteRows.some(
            (t) => (t.type ?? "").toLowerCase() === "research",
          );
          const hasBugTasks = remoteRows.some(
            (t) => (t.type ?? "").toLowerCase() === "bug",
          );

          const saasSettings = loadSettings(resolve(dir));
          printAgentInstructions({
            hasResearchTasks,
            hasBugTasks,
            autoCommit: saasSettings.autoCommit,
            autoPush: saasSettings.autoPush,
            autoComment: saasSettings.autoComment,
            createBranch: saasSettings.createBranch,
            requireVerifyBeforeReview: saasSettings.requireVerifyBeforeReview,
          });

          if (remoteRows.length === 0) {
            console.log(chalk.dim("No tasks found.") + mineOrigin);
            console.log(
              chalk.dim(onlineModeTag(listWorkspace ?? { id: "" })),
            );
          } else {
            for (const [idx, task] of remoteRows.entries()) {
              const colorFn = STATUS_COLORS[task.status] ?? chalk.white;
              const normalizedType = normalizeTaskType(task.type);
              console.log(
                `  ${chalk.dim(`${idx + 1}.`)} ${colorFn(`[${task.status}]`)} ${task.title}`,
              );
              console.log(chalk.dim(`    id:       ${task.id}`));
              console.log(chalk.dim(`    selector: /`));
              if (normalizedType)
                console.log(chalk.dim(`    type:     ${normalizedType}`));
              if (task.priority)
                console.log(chalk.dim(`    priority: ${task.priority}`));
              console.log(chalk.dim(`    created:  ${task.created}`));
              if (task.description) {
                console.log(chalk.dim(`    description:`));
                for (const line of task.description.split("\n"))
                  console.log(chalk.dim(`      ${line}`));
              }
              if (task.comments && task.comments.length > 0) {
                const sortedComments = [...task.comments].sort(sortByCreatedAt);
                console.log(
                  chalk.dim(`    comments (${sortedComments.length}):`),
                );
                for (const c of sortedComments) {
                  console.log(chalk.dim(`      [${c.author ?? "agent"}] ${c.createdAt}`));
                  for (const line of c.text.split("\n"))
                    console.log(chalk.dim(`        ${line}`));
                }
              } else if (
                typeof task.commentCount === "number" &&
                task.commentCount > 0
              ) {
                // Unhydrated listing: the list items carry counts, not
                // bodies — show the count instead of hiding the comments.
                console.log(
                  chalk.dim(`    comments (${task.commentCount})`),
                );
              }
              if (task.files && task.files.length > 0) {
                console.log(
                  chalk.dim(`    linked files (${task.files.length}):`),
                );
                for (const f of task.files) {
                  // Cloud-only URL: getApiUrl() is the remote base → always
                  // "cloud", so the legacy files path maps to /api/v0.
                  const fileUrl =
                    (f as { url?: string }).url ??
                    `${getApiUrl()}${surfacePath("cloud", `/api/tasks/${task.id}/files/${encodeURIComponent(f.name)}`)}`;
                  console.log(chalk.dim(`      - ${f.name}  ${fileUrl}`));
                }
              } else if (
                typeof task.fileCount === "number" &&
                task.fileCount > 0
              ) {
                // Unhydrated listing: the list items carry counts, not
                // rows — show the count instead of hiding the files.
                console.log(
                  chalk.dim(`    linked files (${task.fileCount})`),
                );
              }
              console.log();
            }

            // Board-wide status totals come from one ports snapshot (the
            // operation page carries scope counts, not per-status
            // columns) — human mode only, never on the --json path.
            const { store: countStore } = resolveReadPorts(listOpCtx);
            const allForCount = await countStore.listTasks(
              listOpCtx.projectDir,
            );
            // Never hide existence silently: name the flag that reveals the
            // children, the same disclosure the local listing prints.
            const saasChildSuffix =
              listed.hiddenChildren > 0
                ? chalk.dim(
                    ` · ${listed.hiddenChildren} child task${listed.hiddenChildren === 1 ? "" : "s"} hidden (use --children)`,
                  )
                : "";
            console.log(
              chalk.dim(formatStatusSummary(allForCount)) +
                saasChildSuffix +
                mineOrigin,
            );
            // One-line online banner (ticket la1kmhzlfbo368aor1497vnb): the
            // listing footer names the backend and says no local file exists.
            console.log(chalk.dim(onlineModeTag(listWorkspace ?? { id: "" })));
          }
          return;
        }

        // Local rendering from the same operation result — the remote
        // branch above already returned, so listBackend is "local" here.
        // Envelopes come from the read renderer, never a second snapshot.
        const filtered = listed.tasks;

        if (opts.json) {
          // Counts share the MCP vocabulary (totalMatching/totalRoots /
          // returned/limit(+limitNotice)/truncated/hint/hiddenChildren /
          // offset/remaining/nextCursor/order), read off the same shared
          // listing result the MCP tool returns. A --fields projection
          // carries commentCount/fileCount (ticket b2e56212) attached by
          // the operation from the read ports; the renderer keeps them.
          outputEnvelope({
            ok: true,
            json: opts.json,
            payload: {
              ...noticeFields(listNotices),
              ...localListJsonPayload(listed, parsedFields),
            },
          });
          return;
        }

        if (filtered.length === 0) {
          console.log(chalk.dim("No tasks found.") + mineOrigin);
          return;
        }

        const projectDir = resolve(dir);
        // Display support comes from the read ports — the same authority
        // the operation read — never a direct store import in this branch.
        // One full snapshot feeds the footer totals, the relations view,
        // and the per-task comment/file readers below.
        const { store: displayStore } = resolveReadPorts(listOpCtx);
        const displayScope = await displayStore.listTasks(projectDir);

        const hasResearchTasks = filtered.some(
          (t) => (t.type ?? "").toLowerCase() === "research",
        );
        const hasBugTasks = filtered.some(
          (t) => (t.type ?? "").toLowerCase() === "bug",
        );

        const settings = loadSettings(projectDir);
        printAgentInstructions({
          hasResearchTasks,
          hasBugTasks,
          autoCommit: settings.autoCommit,
          autoPush: settings.autoPush,
          autoComment: settings.autoComment,
          createBranch: settings.createBranch,
          requireVerifyBeforeReview: settings.requireVerifyBeforeReview,
        });

        const config = readConfig(projectDir);
        for (const [idx, task] of filtered.entries()) {
          const structuredComments = (
            await displayStore.listComments(projectDir, task.id)
          ).sort(sortByCreatedAt);
          const linkedFiles = (
            await displayStore.listFiles(projectDir, task.id)
          ).map((f) => ({
            ...f,
            url: `http://localhost:${config.port}${f.url}`,
          }));
          const agent = formatTaskForAgent(
            task,
            structuredComments,
            linkedFiles,
          );
          printTaskDetails(
            {
              ...task,
              filePath:
                findTaskFilePath(projectDir, task.id) ?? "(unknown)",
            },
            agent,
            idx,
            config.port,
            projectDir,
            displayScope,
          );
        }

        // Ticket b2e56212: the footer echoes the shared hint (single
        // spelling, no second wording) — and an explicit --limit 0 is
        // resolved to the default LOUDLY, exactly like the --json
        // envelope's `limitNotice`.
        const limitSuffix = listed.truncated
          ? chalk.yellow(` (${listed.hint})`)
          : "";
        if (listed.limitNotice) {
          console.log(chalk.yellow(`  Note: ${listed.limitNotice}`));
        }
        // Never hide existence silently: name the flag that reveals the children.
        const childSuffix =
          listed.hiddenChildren > 0
            ? chalk.dim(
                ` · ${listed.hiddenChildren} child task${listed.hiddenChildren === 1 ? "" : "s"} hidden (use --children)`,
              )
            : "";
        console.log(
          chalk.dim(formatStatusSummary(displayScope)) +
            limitSuffix +
            childSuffix +
            mineOrigin,
        );
      }
      async function runTasksAndFlush(): Promise<Partial<ToolActionOutcome>> {
        try {
          await runTasks();
        } finally {
          await flushTelemetry();
        }
        // Writes and reads emit from their operations (instructions ride
        // the results into the envelopes above); op-less branches
        // (commit/reindex/normalize) narrate here with no extras. Dry-run
        // previews write nothing and narrate nothing.
        return {
          projectDir: resolve(dir),
          json: opts.json,
          dryRun: opts.dryRun === true,
        };
      }
      return runTasksAndFlush();
      },
    ),
  );

// ── Auth commands (online mode) ─────────────────────────────────────
// Decision (ticket b3b1ee24, 2026-10-17): `vibeflow auth {login,logout,status}`
// is the canonical spelling; bare `login`/`logout` stay as deprecated aliases
// that print a redirect notice and then run the same flow (never a silent
// break, never a silent removal). Internal identifiers (`getMode() === "saas"`,
// token storage, env vars) are untouched — only user-facing strings changed.
function printLoginDeprecationNotice(): void {
  console.log(
    chalk.yellow(
      "  Note: `vibeflow login` is deprecated — use `vibeflow auth login`.",
    ),
  );
}

function printLogoutDeprecationNotice(): void {
  console.log(
    chalk.yellow(
      "  Note: `vibeflow logout` is deprecated — use `vibeflow auth logout`.",
    ),
  );
}

program
  .command("login", { hidden: true })
  .description(
    "Deprecated alias of `vibeflow auth login` (device flow)",
  )
  .action(
    toolAction("auth.login", async (handle) => {
      capture("command_run", { surface: "cli", command: "login" });
      await flushTelemetry();
      printLoginDeprecationNotice();
      await login();
      const projectDir = resolve(".");
      handle.target = { projectDir, mode: "local" };
      return { projectDir, mode: "local" as const };
    }),
  );

program
  .command("logout", { hidden: true })
  .description("Deprecated alias of `vibeflow auth logout`")
  .action(
    toolAction("auth.logout", async (handle) => {
      capture("command_run", { surface: "cli", command: "logout" });
      await flushTelemetry();
      printLogoutDeprecationNotice();
      await logout();
      const projectDir = resolve(".");
      handle.target = { projectDir, mode: "local" };
      return { projectDir, mode: "local" as const };
    }),
  );

/**
 * Shared `auth status` implementation: mode + logged-in account, never
 * secret values (only the board name, email and URL — the token is never
 * printed). Used by `vibeflow auth`, `vibeflow auth status` and the hidden
 * bare `vibeflow status` alias alike.
 */
async function showAuthStatus(opts: { json?: boolean }): Promise<void> {
    // `--json` exists because `status` grew non-zero exits (see the online branch
    // below). The json-refusal guard requires every non-zero exit to speak the
    // envelope, and the honest way to satisfy that is to give the command a
    // json surface rather than to allowlist the exits away.
    const statusDir = resolve(".");
    const mode = await getMode(statusDir);

    if (mode === "local") {
      console.log(
        chalk.yellow("●  Not logged in") + chalk.dim("  (local mode)"),
      );
      console.log(
        chalk.dim("  Run ") +
          chalk.cyan("vibeflow auth login") +
          chalk.dim(" to connect to the Vibeflow cloud."),
      );
      console.log();

      const projectDir = resolve(".");
      // Additive: show the root and branch get_project reports over MCP, so
      // the mapped CLI surface actually displays what the tool returns
      // instead of only resolving a root it never prints.
      console.log(chalk.dim(`  Project:  ${projectDir}`));
      console.log(
        chalk.dim(`  Branch:   ${getCurrentBranch(projectDir) ?? "none"}`),
      );
      console.log();
      const all = listTasksWithPaths(projectDir);
      if (all.length > 0) {
        const byStatus = all.reduce<Record<string, number>>((acc, t) => {
          acc[t.status] = (acc[t.status] ?? 0) + 1;
          return acc;
        }, {});
        console.log(chalk.bold("  Local task statistics:"));
        for (const [status, count] of Object.entries(byStatus)) {
          const colorFn = STATUS_COLORS[status] ?? chalk.white;
          console.log(`    ${colorFn(status.padEnd(12))} ${count}`);
        }
        console.log(chalk.dim(`    ${"total".padEnd(12)} ${all.length}`));
      } else {
        console.log(chalk.dim("  No local tasks found."));
      }
      return;
    }

    // Online mode (ADR-0005): the board is this project's pointer — the
    // name/email/URL lived in the retired global workspace file, so the
    // status shows the linked board id and API base instead.
    const statusAuth = await resolveProjectAuth(statusDir);
    const pointer = statusAuth.workspaceId
      ? { id: statusAuth.workspaceId, apiUrl: statusAuth.apiUrl }
      : null;
    console.log(chalk.green("●  Online") + chalk.dim("  (online mode)"));
    if (pointer) {
      console.log(chalk.dim(`  Board:   ${pointer.id}`));
      console.log(chalk.dim(`  API:     `) + chalk.cyan(pointer.apiUrl));
    } else {
      // Logged in but no board bound. Saying "Online" and then complaining
      // about the connection (which is what happened next, historically) sent
      // people chasing a network problem that did not exist.
      console.log(chalk.yellow("  No board selected yet."));
    }
    console.log();

    // Unhydrated: the status rollup needs statuses only.
    const saasData = await fetchSaasTasks(pointer?.id, { hydrate: false, projectDir: statusDir });
    if (!saasData.ok) {
      // Three genuinely different situations, previously all reported as
      // "Could not reach online backend. Check your connection." — which is
      // wrong for two of them and sent users debugging the wrong layer:
      //
      //   NOT_AUTHENTICATED  the stored token is gone/revoked  → re-login
      //   NETWORK_ERROR      the request never completed      → connection
      //   anything else      the server answered with an error → the server
      if (saasData.error.code === "NOT_AUTHENTICATED") {
        if (opts.json) {
          outputEnvelope({
            ok: false,
            code: "AUTH",
            message: "Not logged in.",
            suggestion: "vibeflow auth login",
            json: true,
          });
        } else {
          console.log(
            chalk.yellow("  ⚠  Not logged in. Run ") +
              chalk.cyan("vibeflow auth login") +
              chalk.yellow(" again."),
          );
        }
        process.exitCode = ExitCode.AUTH;
        return;
      }

      if (saasData.error.code === "NETWORK_ERROR") {
        // Transport failure: name it with the network message verbatim so
        // it stays distinguishable from a server refusal (HTTP_ERROR below).
        const networkDetail = `Could not reach online backend (${saasData.error.message}).`;
        if (opts.json) {
          outputEnvelope({
            ok: false,
            code: "NETWORK",
            message: networkDetail,
            retryable: true,
            suggestion: "Check your connection, then retry.",
            json: true,
          });
        } else {
          console.log(
            chalk.yellow(`  ⚠  ${networkDetail} Check your connection.`),
          );
        }
        process.exitCode = ExitCode.GENERAL;
        return;
      }

      if (!pointer) {
        // A perfectly healthy state: signed in, no board chosen yet, and the
        // backend demonstrably answered (we got an HTTP error, not a network
        // error, which is why we are here rather than in the branch above).
        // Report it plainly and succeed — the user has done nothing wrong and
        // there is no failure to signal.
        console.log(chalk.dim("  Skipped task counts — no board selected yet."));
        return;
      }

      if (opts.json) {
        outputEnvelope({
          ok: false,
          code: "API_ERROR",
          message: saasData.error.message,
          json: true,
        });
      } else {
        console.log(
          chalk.yellow(`  ⚠  Online request failed: ${saasData.error.message}`),
        );
      }
      process.exitCode = ExitCode.GENERAL;
      return;
    }

    const all = saasData.data.tasks.map((t: SaasTask) => ({
      ...t,
      status: toCliStatus(t.status),
    }));
    if (all.length === 0) {
      console.log(chalk.dim("  No tasks found."));
      return;
    }

    const byStatus = all.reduce<Record<string, number>>((acc, t) => {
      acc[t.status] = (acc[t.status] ?? 0) + 1;
      return acc;
    }, {});

    console.log(chalk.bold("  Task statistics:"));
    for (const [status, count] of Object.entries(byStatus)) {
      const colorFn = STATUS_COLORS[status] ?? chalk.white;
      console.log(`    ${colorFn(status.padEnd(12))} ${count}`);
    }
    console.log(chalk.dim(`    ${"total".padEnd(12)} ${all.length}`));
  }

program
  .command("status", { hidden: true })
  .description("Deprecated alias of `vibeflow auth status`")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction("auth.status", async (handle, opts: { json?: boolean }) => {
      capture("command_run", { surface: "cli", command: "status" });
      await flushTelemetry();
      await showAuthStatus(opts);
      const projectDir = resolve(".");
      handle.target = { projectDir, mode: "local" };
      return { projectDir, mode: "local" as const, json: opts.json };
    }),
  );

program
  .command("push", { hidden: true })
  .description(
    "Push local tasks to your online board (never touches the local store)",
  )
  .argument("[dir]", "Project root directory", ".")
  .option(
    "--board <boardId>",
    "Board to push to (wins over the saved board; required on a 2+ board account with no saved board — push refuses without a selection)",
  )
  .option(
    "--workspace <id>",
    "Target workspace ID (defaults to your first workspace)",
  )
  .option(
    "--prune-local",
    "Delete local task files for tasks that pushed cleanly (opt-in; verified per task)",
  )
  .option(
    "--keep-local-files",
    "[deprecated, now the default] Local files are always kept",
  )
  .option(
    "--dry-run",
    "Preview what would be pushed without making any changes",
  )
  .option(
    "--verbose",
    "Show the full skipped-link list instead of the grouped summary",
  )
  .option(
    "--json",
    "Emit the full push result (grouped refusals, all skipped links) as JSON on stdout",
  )
  .option(
    "--no-verify",
    "Skip the pre-hook gate for this invocation (local CLI scope only) — prints HOOK_BYPASSED and writes a local append-only audit record; after-hooks still run",
  )
  .action(
    toolAction(
      "push",
      async (
        handle,
        dir: string,
        opts: { board?: string; workspace?: string; pruneLocal?: boolean; keepLocalFiles?: boolean; dryRun?: boolean; verbose?: boolean; json?: boolean; verify?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "push" });
        handle.target = { projectDir: resolve(dir), mode: "saas" };
        const pushResult = await push(dir, {
          ...opts,
          ...(isHookBypass(opts) ? { hookBypass: true as const } : {}),
          hookScope: handle.scope,
        });
        // After-hook instructions (Stage 1, ADR-0006): --json already rides
        // the single push document; human mode gets dim stderr lines.
        printHookInstructions(pushResult?.instructions, opts.json);
        await flushTelemetry();
        return {
          projectDir: resolve(dir),
          mode: "saas" as const,
          json: opts.json,
          dryRun: opts.dryRun,
        };
      },
    ),
  );

program
  .command("pull")
  .description(
    "Pull the online board into your local task store (additive merge, never deletes)",
  )
  .argument("[dir]", "Project root directory", ".")
  .option(
    "--board <boardId>",
    "Board to pull from (wins over the saved board; required on a 2+ board account with no saved board — pull refuses without a selection)",
  )
  .option(
    "--out <dir>",
    "Project root to write into (default: the [dir] argument — the local store push reads)",
  )
  .option(
    "--prefer-remote",
    "On a conflicting field the REMOTE value wins (default: LOCAL wins, nothing is ever deleted; `status` always follows the remote record unless --prefer-local is passed)",
  )
  .option(
    "--prefer-local",
    "Restore local-wins for `status` (default: status follows the remote record — an offline status edit survives the next pull, but the store stops following the board for it)",
  )
  .option(
    "--dry-run",
    "Fetch and verify the archive, report the plan, write nothing",
  )
  .option(
    "--json",
    "Emit the pull result (added/merged/unchanged, files written) as JSON on stdout",
  )
  .option(
    "--no-verify",
    "Skip the pre-hook gate for this invocation (local CLI scope only) — prints HOOK_BYPASSED and writes a local append-only audit record; after-hooks still run",
  )
  .action(
    toolAction(
      "pull",
      async (
        handle,
        dir: string,
        opts: { board?: string; out?: string; preferRemote?: boolean; preferLocal?: boolean; dryRun?: boolean; json?: boolean; verify?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "pull" });
        handle.target = { projectDir: resolve(dir), mode: "saas" };
        const pullResult = await pull(dir, {
          ...opts,
          ...(isHookBypass(opts) ? { hookBypass: true as const } : {}),
          hookScope: handle.scope,
        });
        // After-hook instructions (Stage 1, ADR-0006): --json already rides
        // the single pull document; human mode gets dim stderr lines.
          printHookInstructions(pullResult?.instructions, opts.json);
        await flushTelemetry();
        return {
          projectDir: resolve(dir),
          mode: "saas" as const,
          json: opts.json,
          dryRun: opts.dryRun,
        };
      },
    ),
  );

const authors = program
  .command("authors")
  .description("Inspect and enrich commit-author attribution in the local task store");

authors
  .command("link")
  .description(
    "Resolve each task commit sha to its original git AUTHOR email (not the committer, not mailmap) and store it as the optional commit-level authorEmail.\n" +
      "  Fills only entries missing a value; a different existing value is reported as a conflict and NEVER overwritten. Never infers a task-level authorEmail and never touches the author text.\n" +
      "  Unresolvable shas (missing object, rewritten history, shallow clone, invalid email) are reported and left unchanged — nothing is fetched automatically. A second run is a no-op.\n" +
      "  Note: .vibeflow is git-tracked — run with --dry-run, review the diff, and commit the enrichment deliberately.",
  )
  .argument("[dir]", "Project root directory", ".")
  .option("--dry-run", "Report what would change without writing anything")
  .action(
    toolAction(
      "authors.link",
      async (handle, dir: string, opts: { dryRun?: boolean; json?: boolean }) => {
        capture("command_run", { surface: "cli", command: "authors link" });
        handle.target = { projectDir: resolve(dir), mode: "local" };
    // Flag parsing and the exit-code rule stay here; the enrichment itself
    // runs in the shared `linkCommitAuthors` operation
    // (core/operations/auxiliary.ts), so the request shape and the report
    // cannot drift from any future caller. The renderer below performs no
    // store or git reads of its own.
    const authorsOpCtx: OperationContext = {
      projectDir: resolve(dir),
      mode: "local",
      hookScope: handle.scope,
    };
    const linkResult = await operations.linkCommitAuthors(authorsOpCtx, {
      ...(opts.dryRun === true ? { dryRun: true as const } : {}),
    });
    const result = linkResult.data.report;
    // Loaded on demand: a top-level import would run git/fs module init for
    // every command, which measurably delays the CLI's first output (and broke
    // a test that waits for the program to go quiet).
    const { formatAuthorsLinkResult } = await import(
      "./commands/authors.js"
    );
    if (opts.json === true) console.log(JSON.stringify(result));
    else console.log(formatAuthorsLinkResult(result, linkResult.data.dryRun));
    // Enrichment that could not run is a FAILURE, not a success with a note:
    // `authors link && git commit` must not sail through after doing nothing.
    if (!result.gitAvailable) process.exitCode = ExitCode.GENERAL;
    await flushTelemetry();
    return {
      projectDir: resolve(dir),
      mode: "local" as const,
      json: opts.json,
      dryRun: opts.dryRun === true,
    };
      },
    ),
  );

program
  .command("telemetry")
  .description("Manage CLI usage telemetry (opt-out at any time)")
  .option("--enable", "Enable usage telemetry (default)")
  .option("--disable", "Disable usage telemetry")
  .option("--status", "Show current telemetry status")
  .action(
    toolAction(
      "telemetry",
      async (
        handle,
        opts: { enable?: boolean; disable?: boolean; status?: boolean },
      ) => {
      // Flag parsing and printing stay here; the enable/disable/status
      // decision and every config read/write run in the shared
      // `manageTelemetry` operation (core/operations/auxiliary.ts).
      const telemetryOpCtx: OperationContext = {
        projectDir: resolve("."),
        mode: "local",
        hookScope: handle.scope,
      };
      handle.target = { projectDir: resolve("."), mode: "local" };
      const telemetryResult = await operations.manageTelemetry(telemetryOpCtx, {
        action:
          opts.disable === true
            ? "disable"
            : opts.enable === true
              ? "enable"
              : "status",
      });
      const { action, enabled, anonymousId, envOverride } =
        telemetryResult.data;
      if (action === "disable") {
        console.log(
          chalk.yellow("Telemetry disabled. No usage data will be collected."),
        );
        console.log(
          chalk.dim(
            "Run `vibeflow telemetry --enable` to re-enable at any time.",
          ),
        );
        return;
      }
      if (action === "enable") {
        console.log(
          chalk.green(
            "Telemetry enabled. Thank you for helping improve Vibeflow!",
          ),
        );
        return;
      }
      // Default: show status
      console.log(chalk.bold("Telemetry status:"));
      console.log(
        `  Enabled: ${enabled ? chalk.green("yes") : chalk.yellow("no")}`,
      );
      if (envOverride) {
        console.log(
          chalk.dim(
            "  (disabled via VIBEFLOW_TELEMETRY=0 environment variable)",
          ),
        );
      }
      if (anonymousId) {
        console.log(chalk.dim(`  Anonymous ID: ${anonymousId}`));
      }
      console.log();
      console.log(
        chalk.dim("  vibeflow telemetry --disable   Opt out of usage tracking"),
      );
      console.log(chalk.dim("  vibeflow telemetry --enable    Opt back in"));
      console.log(
        chalk.dim("  No PII is ever collected. User identity is hashed."),
      );
      return { projectDir: resolve("."), mode: "local" as const };
      },
    ),
  );

const auth = program
  .command("auth")
  .description(
    "Manage online authentication: log in, out, and check status",
  )
  .option("--clear", "Delete all per-task encrypted auth state files")
  .option("--list", "List stored auth state files and their age")
  .option("--json", "With no subcommand: emit status as JSON")
  .action(
    toolAction(
      "auth",
      async (
        handle,
        opts: { clear?: boolean; list?: boolean; json?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "auth" });
        await flushTelemetry();

        const projectDir = resolve(".");
        handle.target = { projectDir, mode: "local" };

    if (opts.clear) {
      const deleted = clearAuthState(projectDir);
      if (deleted === 0) {
        console.log(
          chalk.dim("  No auth state files found. Nothing to clear."),
        );
      } else {
        console.log(chalk.green(`  ✓ Cleared ${deleted} auth state file(s)`));
      }
      return;
    }

    if (opts.list) {
      const files = listAuthStateFiles(projectDir);
      if (files.length === 0) {
        console.log(chalk.dim("  No auth state files found."));
        return;
      }
      console.log(chalk.bold(`  Auth state files (${files.length}):`));
      for (const f of files) {
        console.log(
          chalk.dim(`    ${f.taskId}  age: ${f.age}  path: ${f.path}`),
        );
      }
      return;
    }

    // Default: bare `vibeflow auth` shows the login status (same as
    // `vibeflow auth status`). The legacy --clear/--list cookie flags above
    // keep working unchanged.
    await showAuthStatus({ json: opts.json });
    return { projectDir, mode: "local" as const, json: opts.json };
      },
    ),
  );

auth
  .command("login")
  .description("Log in with your online account (device flow)")
  .option("--project <dir>", "Project to link (defaults to the current directory)")
  .action(
    toolAction(
      "auth.login",
      async (handle, opts: { project?: string }) => {
        capture("command_run", { surface: "cli", command: "auth login" });
        await flushTelemetry();
        await login(opts.project);
        const projectDir = resolve(opts.project ?? ".");
        handle.target = { projectDir, mode: "local" };
        return { projectDir, mode: "local" as const };
      },
    ),
  );

auth
  .command("logout")
  .description("Log out: remove this project's credential and return to local mode")
  .option("--project <dir>", "Project to unlink (defaults to the current directory)")
  .option("--unlink", "Also remove the project's board pointer")
  .action(
    toolAction(
      "auth.logout",
      async (handle, opts: { project?: string; unlink?: boolean }) => {
        capture("command_run", { surface: "cli", command: "auth logout" });
        await flushTelemetry();
        await logout(opts.project, { unlink: opts.unlink });
        const projectDir = resolve(opts.project ?? ".");
        handle.target = { projectDir, mode: "local" };
        return { projectDir, mode: "local" as const };
      },
    ),
  );

auth
  .command("status")
  .description("Show online status and the logged-in account (never secrets)")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "auth.status",
      async (handle, opts: { json?: boolean }) => {
        capture("command_run", { surface: "cli", command: "auth status" });
        await flushTelemetry();
        await showAuthStatus(opts);
        const projectDir = resolve(".");
        handle.target = { projectDir, mode: "local" };
        return { projectDir, mode: "local" as const, json: opts.json };
      },
    ),
  );

program
  .command("verify")
  .description(
    "Verify a task against its baseline snapshot. Before hand-parsing evidence JSON, explore the STATIC captured evidence with: verify style_query | style_diff | element_info | html_diff <task-id>",
  )
  .argument(
    "[args...]",
    "task-id, or a tool: style_query | style_diff | element_info | html_diff",
  )
  .option("--json", "Output machine-readable JSON")
  .option(
    "--no-verify",
    "Skip the pre-hook gate for this invocation (local CLI scope only) — prints HOOK_BYPASSED and writes a local append-only audit record; after-hooks still run",
  )
  .option("--url <url>", "Override target URL (same-origin port changes only)")
  .option(
    "--filter <pattern>",
    "Filter style properties by substring (style_diff only)",
  )
  .option(
    "--timeout <ms>",
    `Bound this verification run in whole milliseconds (${VERIFY_TIMEOUT_MIN_MS}-${VERIFY_TIMEOUT_MAX_MS}; default ${VERIFY_TIMEOUT_DEFAULT_MS})`,
  )
  .option(
    "--pixels",
    "Capture the task selector region as baseline/after PNG evidence and diff it (PIXEL_DELTA line + pixelDelta JSON)",
  )
  .option(
    "--min-pixel-delta <n>",
    "Demand at least n/255 of visible pixel change (0-255, default 0 = report only, never fails on its own)",
  )
  .action(
    toolAction(
      "verify",
      async (
        handle,
        args: string[],
        opts: {
          json?: boolean;
          url?: string;
          filter?: string;
          timeout?: string;
          verify?: boolean;
          pixels?: boolean;
          minPixelDelta?: string;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "verify" });
        handle.target = { projectDir: resolve("."), mode: "local" };
      // Refused up front, before the task id is even looked at: a bad bound is
      // a usage error, not a verification failure.
      const timeoutMs = parseVerifyTimeout(opts.timeout, opts.json);
      if (timeoutMs === undefined) {
        await flushTelemetry();
        return;
      }
      // Refused up front like --timeout: a demand that is not a number in
      // 0-255 is a usage error, not a verification failure.
      const minPixelDelta = parseMinPixelDelta(opts.minPixelDelta, opts.json);
      if (minPixelDelta === undefined) {
        await flushTelemetry();
        return;
      }
      const [head, ...rest] = args;
      if (head && VERIFY_TOOLS.has(head)) {
        await runVerifyTool(".", head, rest, opts);
        await flushTelemetry();
        return;
      }
      if (!head) {
        if (opts.json) {
          outputEnvelope({
            ok: false,
            code: "E_USAGE",
            message: "Task ID required.",
            suggestion:
              "Usage: vibeflow verify <task-id> — Tools: vibeflow verify <tool> <task-id> [...]",
            json: opts.json,
          });
        } else {
          process.stderr.write(chalk.red("✗ Task ID required.\n"));
          process.stderr.write(
            chalk.dim("  Usage: vibeflow verify <task-id>\n"),
          );
          process.stderr.write(
            chalk.dim("  Tools: vibeflow verify <tool> <task-id> [...]\n"),
          );
        }
        process.exitCode = 1;
        return;
      }
      // The wall-clock bound lives in ONE place: the shared `verifyTaskOp`
      // operation installs the single timer from `timeoutMs` and hands the
      // engine the abort signal. This handler installs nothing of its own —
      // a second AbortController here would be a double timer racing the
      // operation's (P7 verify delta (a)): same bound, single owner.
      await runVerify(".", head, {
        ...opts,
        timeoutMs,
        minPixelDelta,
        ...(isHookBypass(opts) ? { hookBypass: true as const } : {}),
        hookScope: handle.scope,
      });
      await flushTelemetry();
      return { projectDir: resolve("."), mode: "local" as const, json: opts.json };
      },
    ),
  );

/**
 * The `--follow` loop (ticket ae96cee7): re-read the feed from the last
 * `nextTs` and emit what is new until Ctrl-C. The read is HELD by the board
 * for up to {@link NOTIFICATIONS_WAIT_MS} so an append wakes the follower;
 * when the board does not hold it (an older board, or a page it had ready) the
 * loop sleeps {@link NOTIFICATIONS_POLL_INTERVAL_MS} and polls — the transport
 * decides, never the clock.
 *
 * `since` is INCLUSIVE, so every poll legitimately repeats the boundary event;
 * emitted ids are remembered and skipped, which is the whole at-least-once
 * contract in one Set. `--exec` starts ONE child and keeps it alive — one
 * process per event would lose all state between events — and writes each
 * event's JSON to its stdin as one line. SIGINT ends the child's stdin and
 * exits 0 with no stack trace.
 *
 * It is also a SUBSCRIBER (ticket cgor65lmpv31cib1ef9zce5m): once the backend
 * is resolved, the follower registers with the board's subscriber registry,
 * heartbeats every {@link SUBSCRIBER_HEARTBEAT_MS}, and unregisters on the way
 * out (SIGHUP, SIGINT/SIGTERM, a dead parent, a broken stdout pipe, and a
 * failed feed read) so the "Watching" badge never shows a ghost — including
 * the case that actually bit the owner: closing the harness left the follower
 * orphaned and heartbeating forever (ticket lf6ekg9l). Registration is a SIDE call: its diagnostics go to stderr,
 * which keeps `--json` stdout pure, and a failure never stops the feed.
 *
 * Each NEWLY emitted event also becomes the follower's activity (ticket
 * ifhh7q2), carried on the next register/heartbeat: the badge can then name
 * what this follower last read instead of only counting it.
 *
 * What is EMITTED is not quite what was read (ticket cgvk6mir): a burst of
 * `task.update` events for one task is held for a short window and printed as
 * one line, while a comment/delete/claim flushes that task's burst and is
 * delivered at once. The rule lives in `core/notifications-coalesce.ts`, next
 * to the classifier seam it will be replaced by; the exit paths flush, so a
 * buffer never dies with the process.
 *
 * The refusals are returned, not thrown: the caller owns the envelope and the
 * exit code, exactly like the one-shot read.
 */
/**
 * How often the follower asks whether it still has a parent (ticket lf6ekg9l).
 * Short enough that a closed harness clears the badge in seconds rather than
 * after the 90 s subscriber TTL, long enough to be invisible in a process list.
 */
const ORPHAN_CHECK_MS = 2_000;

async function followNotifications(
  projectDir: string,
  opts: {
    target?: NotificationTarget;
    since?: string;
    limit?: number;
    json?: boolean;
    exec?: string;
    /** Server-side subscription for every read (ticket za93ov003x6rbqv2xy9detoo). */
    filter?: NotificationFilter;
    /** Where each dimension came from — the preview hides the shipped default. */
    filterSources?: LoadedNotificationsFilter["sources"];
  },
): Promise<
  { ok: true; target: NotificationTarget } | { ok: false; code: string; message: string }
> {
  const child =
    opts.exec === undefined
      ? null
      : spawn(opts.exec, { shell: true, stdio: ["pipe", "inherit", "inherit"] });

  const subscriber = createSubscriberIdentity();
  let registeredTarget: NotificationTarget | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let subscriberFailureReported = false;

  const reportSubscriberFailure = (result: SubscriberCallResult): void => {
    if (result.ok) {
      subscriberFailureReported = false;
      return;
    }
    // A local board that is not running is a normal state, not a crash: one
    // dim line, no repeat every heartbeat, and the feed keeps going.
    if (subscriberFailureReported) return;
    subscriberFailureReported = true;
    console.error(chalk.dim(`! watching: ${result.message}`));
  };

  const stopHeartbeat = (): void => {
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    clearInterval(orphanWatch);
  };

  /**
   * ONE coalescing buffer for this follower (ticket cgvk6mir). Events land
   * here AFTER the own-write filter — a suppressed event is not part of a
   * burst a reader should be told about — and the flush is the ONLY place a
   * delivered event becomes a line (stdout, `--json`, `--exec`, activity).
   * The window/ceiling/ordering rules live in the module, with the classifier
   * seam it exposes; this file only says where a line goes.
   */
  const coalescer = createNotificationCoalescer((event) => {
    // The last event this follower actually DELIVERED — the only activity the
    // follower can honestly report (it reads, it does not write). With a
    // coalesced burst that is the flush, not the arrival.
    subscriber.activity = activityFromEvent(event);
    const line = JSON.stringify(event);
    // The child always receives the raw event JSON; the terminal renderer
    // follows --json (NDJSON) or the human line.
    child?.stdin?.write(line + "\n");
    if (opts.json === true) process.stdout.write(line + "\n");
    else if (child === null) console.log(renderNotificationLine(event));
  });

  let stopping = false;
  // The last register/heartbeat in flight. `stop()` awaits it BEFORE the
  // unregister, so a heartbeat that raced the signal cannot land after the
  // delete and leave a ghost for a whole TTL.
  let pendingRegistration: Promise<SubscriberCallResult> | null = null;
  const stop = async (code: number): Promise<void> => {
    if (stopping) return;
    stopping = true;
    stopHeartbeat();
    // Before the child's stdin closes and before the unregister: a bucket
    // still holding a burst is the follower's last unfinished business, and
    // losing the line the user was told about is worse than a late one.
    coalescer.flushAll();
    try {
      child?.stdin?.end();
    } catch {
      /* the child is already gone — nothing to flush into */
    }
    if (pendingRegistration !== null) {
      await pendingRegistration;
    }
    if (registeredTarget !== null) {
      // Bounded: the user asked to stop; a dead board must not hold Ctrl-C.
      await unregisterNotificationSubscriber(
        projectDir,
        registeredTarget,
        subscriber.subscriberId,
      );
    }
    process.exit(code);
  };

  const onSignal = (): void => {
    void stop(0);
  };

  if (child) {
    child.on("error", (err: Error) => {
      console.error(chalk.red(`✗ --exec failed to start: ${err.message}`));
      process.exit(ExitCode.GENERAL);
    });
  }
  // SIGHUP is how a follower usually dies in practice: closing the terminal
  // that runs it, or the harness that spawned it going away. Node's default
  // for it is immediate exit WITHOUT running any handler — so the unregister
  // never happened and the "Watching" badge kept a ghost (ticket lf6ekg9l).
  process.once("SIGHUP", onSignal);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  // Being ORPHANED is the other silent death: when pi (or the shell) exits
  // without stopping its children — a hard kill, a closed window — the
  // follower is reparented and keeps heartbeating forever, so an agent that
  // closed its harness stays on the watching list for good, not just for the
  // TTL. A follower belongs to the session that watches; when that session is
  // gone, it goes. (A watcher that must outlive its parent belongs under a
  // supervisor, where the parent pid is a real supervisor.)
  const parentPid = process.ppid;
  const orphanWatch = setInterval(() => {
    if (stopping) return;
    if (process.ppid !== parentPid) onSignal();
  }, ORPHAN_CHECK_MS);
  orphanWatch.unref?.();

  // A dead reader on our stdout (the harness closed its pipe) must stop us
  // gracefully too: without this the write throws EPIPE as an uncaught error
  // and the process dies with a stack trace and no unregister.
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") onSignal();
  });

  const sendRegistration = (nextTarget: NotificationTarget): void => {
    // A signal may already be unwinding; never start a new registration into
    // the delete that is about to run.
    if (stopping) return;
    const call = registerNotificationSubscriber(
      projectDir,
      nextTarget,
      subscriber,
    );
    pendingRegistration = call;
    void call.then(reportSubscriberFailure);
  };

  const startWatching = (nextTarget: NotificationTarget): void => {
    if (stopping) return;
    registeredTarget = nextTarget;
    sendRegistration(nextTarget);
    if (heartbeat === null) {
      heartbeat = setInterval(() => {
        if (registeredTarget === null) return;
        sendRegistration(registeredTarget);
      }, SUBSCRIBER_HEARTBEAT_MS);
      // The poll loop already keeps the process alive; the heartbeat must
      // never be the reason a stopped follower cannot exit.
      heartbeat.unref?.();
    }
  };

  const emitted = new Set<unknown>();
  /**
   * This follower's own agent id, read ONCE: the delivery filter keys on it.
   * `$VIBEFLOW_ACTOR` is explicit operator configuration, never a default —
   * an unidentified follower (undefined) delivers everything, including its
   * own writes (documented residual: silence must never come from an
   * unknown identity, or every unset agent would stop seeing its peers).
   */
  // Ticket b7dvqr7z: $VIBEFLOW_ACTOR when set, else the pi session this
  // follower descends from (pi-<pid>). Without it every agent write echoed
  // back at its author; with a shared "agent" default instead we would hide
  // a peer's write. No identity at all = suppress nothing.
  const selfAgent = resolveAgentIdentity().id;
  /**
   * Remember a delivered id, keeping only the newest window. The feed is
   * at-least-once (inclusive `since`), so a memory is required; an unbounded
   * one is a leak in a process meant to run for days (ticket liolbrdi).
   */
  const rememberEmitted = (key: unknown): void => {
    emitted.add(key);
    while (emitted.size > NOTIFICATIONS_DEDUPE_WINDOW) {
      const oldest = emitted.values().next();
      if (oldest.done === true) break;
      emitted.delete(oldest.value);
    }
  };

  /**
   * Sleep between attempts. Deliberately REFERENCED: an unref'd timer is not
   * enough to keep the process alive, so a follower in backoff would exit
   * silently — the exact failure this loop exists to prevent. Ctrl-C still
   * works, because `stop()` ends the process instead of waiting for the timer.
   */
  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

  // `tearDown` used to END the follower on a terminal failure. It is gone with
  // that behaviour (ticket jnvy30lo180ttvxklp0m9vai): `stop()` above is the one
  // way out, and flushing/unregistering on a failure would undo the fix.

  let cursor = opts.since;
  let target: NotificationTarget | undefined = opts.target;
  // The subscription this follower asked for, and the last preview line it
  // printed. A board that REFUSES the filter (400) drops it ONCE here — warn,
  // retry unfiltered, continue unfiltered — so an old board degrades to a
  // wider feed instead of a dead follower (ticket za93ov003x6rbqv2xy9detoo).
  let filter = opts.filter;
  let lastFilterPreview: string | null = null;
  // Consecutive retryable failures; drives the backoff step.
  let failures = 0;
  // Set after the first successful read: only that answer carries the
  // watching registration, so it must never be held (see `waitMs` below).
  let firstReadDone = false;
  // One line when the feed goes down, one when it comes back — never one per
  // attempt, or the log becomes the reason nobody reads it.
  let failureReported = false;

  for (;;) {
    let result: Awaited<ReturnType<typeof fetchNotifications>>;
    try {
      result = await fetchNotifications(projectDir, {
        ...(target !== undefined ? { target } : {}),
        ...(cursor !== undefined ? { since: cursor } : {}),
        ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
        ...(filter !== undefined ? { filter } : {}),
        // Ask for a HELD read (ticket olkwa34zghp22owchuhzaaba): the board
        // wakes us on the next append instead of being asked every 2 s. An
        // older board ignores the parameter and sends no `wait` back, which is
        // exactly how the fallback below knows to poll.
        //
        // NOT on the first read: the watching registration (and so the
        // follower's presence in the badge) rides on this answer, and a
        // fresh follower must appear AT ONCE rather than after the first
        // bound expires.
        ...(firstReadDone ? { waitMs: NOTIFICATIONS_WAIT_MS } : {}),
      });
    } catch (err) {
      // An unexpected throw must never end a process whose whole job is to keep
      // reading: treat it as one more retryable failure.
      result = {
        ok: false,
        code: "NOTIFICATIONS_FETCH_FAILED",
        message: `Notification feed read threw: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    if (!result.ok) {
      // Old-board tolerance FIRST, before any backoff bookkeeping: a 400 with
      // a filter attached means this board does not know our dimensions.
      // Warn once, drop the filter, retry at once — the retry is the one
      // unfiltered read, and every later read is unfiltered too (the flag is
      // already cleared), so this can never spin.
      if (filter !== undefined && result.status === 400) {
        filter = undefined;
        console.error(
          chalk.yellow(
            "! filter: this board refused the filter (HTTP 400) — continuing WITHOUT it",
          ),
        );
        continue;
      }
      if (isCursorExpired(result)) {
        // Typed recovery, not a retry: this cursor can never work again. Drop
        // the client state and resume from the newest events, and SAY that
        // some may have been missed — silence here would be a lie.
        cursor = undefined;
        emitted.clear();
        failures = 0;
        failureReported = false;
        console.error(
          chalk.yellow(
            "! feed: the cursor expired — resuming from the newest events (events in between may be missed)",
          ),
        );
        await sleep(NOTIFICATIONS_POLL_INTERVAL_MS);
        continue;
      }
      if (isTerminalNotificationFailure(result)) {
        // A FOLLOWER MUST NOT DIE (ticket jnvy30lo180ttvxklp0m9vai). The pi
        // extension restarts a follower that exits, so a terminal board failure
        // — 403 from a wrong project, an expired credential — became a restart
        // storm in the owner's footer instead of one readable sentence. Say it
        // once, then keep the process alive on a slow retry: the moment the
        // cause is fixed the same process recovers, with no restart at all.
        if (!failureReported) {
          failureReported = true;
          console.error(
            chalk.yellow(
              "! feed: " +
                result.message +
                " — the follower stays up and retries every " +
                NOTIFICATIONS_TERMINAL_RETRY_MS / 1000 +
                " s (fix the cause and it resumes by itself)",
            ),
          );
        }
        await sleep(NOTIFICATIONS_TERMINAL_RETRY_MS);
        continue;
      }
      failures += 1;
      if (!failureReported) {
        failureReported = true;
        // The watcher registration stays alive on purpose: a feed path can be
        // flaky while the board itself is fine, and a follower that unregisters
        // on every blip disappears from the badge for a whole TTL.
        console.error(
          chalk.dim(`! feed: ${result.message} — retrying (the follower stays up)`),
        );
      }
      await sleep(retryDelayMs(result, failures));
      continue;
    }

    const recovered = failureReported;
    if (recovered) {
      console.error(
        chalk.dim(`✓ feed: reconnected after ${failures} failed attempt(s)`),
      );
      failureReported = false;
    }
    failures = 0;

    if (target !== undefined && result.target !== target) {
      // A different feed: the old cursor and dedupe window describe events the
      // new one never had.
      cursor = undefined;
      emitted.clear();
    }
    firstReadDone = true;
    target = result.target;
    if (registeredTarget !== target) startWatching(target);
    else if (recovered) {
      // The TTL may have lapsed during the outage; re-announce immediately
      // instead of waiting for the next heartbeat beat.
      sendRegistration(target);
    }
    // The honest preview (ticket za93ov003x6rbqv2xy9detoo): startup line on
    // the first successful read, reprinted whenever it CHANGES — the numbers
    // come from the server's own filteredCount, never from a client tally
    // (the follower never filters after the server dropped events). stderr,
    // so --json/--exec stdout stays pure.
    if (filter !== undefined) {
      const preview = renderNotificationsFilterPreview(
        filter,
        result,
        opts.filterSources,
      );
      if (preview !== lastFilterPreview) {
        lastFilterPreview = preview;
        console.error(chalk.dim(preview));
      }
    }
    for (const event of result.notifications) {
      const id = (event as { id?: unknown }).id;
      const key = id ?? JSON.stringify(event);
      if (emitted.has(key)) continue;
      rememberEmitted(key);
      // The "working on" claim (ticket qxvptxkta) is read BEFORE the
      // self-suppression filter, and that is not an oversight: self-
      // suppression hides this agent's OWN writes from the terminal, while a
      // claim is exactly about what this agent is doing — filtering it would
      // leave the field permanently empty. A peer's claim never matches
      // (`claimUpdateFromEvent` keys on the event's `agent`).
      const claimUpdate = claimUpdateFromEvent(event, subscriber.agent);
      if (claimUpdate !== null) {
        if ("current" in claimUpdate) subscriber.current = claimUpdate.current;
        else delete subscriber.current;
        // Push the change on the EXISTING registration path instead of
        // waiting up to a heartbeat: a claim that lands 30 s late is already
        // a third of its TTL old. No new timer — the same POST, once.
        if (registeredTarget !== null) sendRegistration(registeredTarget);
      }
      // Self-suppression (ticket kzxaq0fd) lives HERE, in the delivery path
      // only: the cursor above still advances over the event, and a one-shot
      // `--json` read stays complete (a consumer may apply its own rule from
      // the event's `agent`). A peer's or a human's write never matches.
      if (isOwnNotification(event, selfAgent)) continue;
      coalescer.push(event);
    }
    if (result.gap) {
      console.error(
        chalk.yellow(
          "! gap: events were evicted before --since — some notifications were never seen",
        ),
      );
    }
    cursor = result.nextTs ?? cursor;
    // The wait replaces the sleep only when the board actually HELD the
    // request (`event`/`timeout`). No `longPoll` = an old board, and `ready` =
    // it answered at once (fresh cursor, backlog, or a gap) — both keep the
    // 2 s poll, which is also what makes a persistent `gap` unable to spin
    // this loop at full speed.
    const held =
      result.longPoll !== undefined && result.longPoll.released !== "ready";
    if (!held) {
      await new Promise((r) => setTimeout(r, NOTIFICATIONS_POLL_INTERVAL_MS));
    }
  }
}

/**
 * One notification event as a human line: `HH:MM:SS  <type>  <taskId>  <changed>  <text>`.
 * The time is the event's own ISO timestamp slice, so the line never depends on
 * the reader's locale or clock.
 *
 * The trailing segment is the comment preview (`to.text`, ticket azcr6q8) —
 * already hard-capped at COMMENT_NOTIFICATION_PREVIEW_CHARS by BOTH backends,
 * so this renderer prints it WHOLE: the human line must deliver exactly what
 * `--json`, `--exec` (the pi harness's stdin) and `get_notifications` already
 * carry raw. Newlines collapse to spaces so one event stays one line; an
 * event without a preview (every other type) renders unchanged.
 */
function renderNotificationLine(event: unknown): string {
  const e = event as Partial<NotificationEvent>;
  const time = typeof e.ts === "string" ? e.ts.slice(11, 19) : "";
  const changed = Array.isArray(e.changed) ? e.changed.join(",") : "";
  const raw = e.to?.["text"];
  const text =
    typeof raw === "string" && raw !== "" ? raw.replace(/\s+/g, " ").trim() : "";
  return [time, e.type ?? "", e.taskId ?? "", changed, text]
    .filter((part) => part !== "")
    .join("  ")
    .trimEnd();
}

/**
 * Collect a REPEATED `--filter-<dim>` value into an array (ticket
 * za93ov003x6rbqv2xy9detoo): commander otherwise keeps only the LAST
 * occurrence, silently turning OR into one arbitrary value. Shared by the
 * five dimension flags.
 */
const collectFilterValue = (
  value: string,
  previous: string[] | undefined,
): string[] => (previous === undefined ? [value] : [...previous, value]);

/** A `--follow` / `--exec` refusal: usage envelope, exit 2, nothing started. */
function refuseNotificationsUsage(
  message: string,
  suggestion: string,
  json: boolean | undefined,
): void {
  outputEnvelope({ ok: false, code: "E_USAGE", message, suggestion, json });
  process.exitCode = ExitCode.USAGE;
}

const notificationsCommand = program
  .command("notifications")
  .description(
    "List task notifications (create/update/claim/comment/verify) newer than a timestamp — the agent-facing feed of what changed",
  )
  .option(
    "--since <iso>",
    "Only events at or after this ISO timestamp — pass the previous answer's nextTs (inclusive: the boundary event may repeat, so dedupe on id)",
  )
  .option(
    "--limit <n>",
    "How many events to return — the NEWEST n win (default 50, max 200)",
  )
  .option("--json", "Emit the feed as JSON on stdout (one object per line with --follow)")
  .option(
    "--local",
    "Read .vibeflow/notifications.jsonl directly (works whether or not a board is running)",
  )
  .option(
    "--online",
    "Read the feed of the board this project is linked to",
  )
  .option(
    "--follow",
    `Wait for new events and print them as they arrive — the board holds each read for up to ${NOTIFICATIONS_WAIT_MS / 1000} s, falling back to a ${NOTIFICATIONS_POLL_INTERVAL_MS / 1000} s poll on an older board (Ctrl-C exits 0)`,
  )
  .option(
    "--exec <cmd>",
    "With --follow: start <cmd> once and write each new event's JSON to its stdin",
  )
  .option(
    "--filter-taskId <value>",
    "Filter the feed on taskId — repeatable (repeats are OR within the dimension); a value starting with `!` EXCLUDES instead. Flags override the filter files per dimension",
    collectFilterValue,
  )
  .option(
    "--filter-type <value>",
    "Filter the feed on type (e.g. task.comment) — repeatable, repeats are OR",
    collectFilterValue,
  )
  .option(
    "--filter-actor <value>",
    "Filter the feed on actor — repeatable, repeats are OR",
    collectFilterValue,
  )
  .option(
    "--filter-mention <value>",
    "Filter the feed on who a comment NAMED (`@handle`) — repeatable, repeats are OR",
    collectFilterValue,
  )
  .option(
    "--filter-status <value>",
    "Filter the feed on status — repeatable, repeats are OR",
    collectFilterValue,
  )
  .option(
    "--filter-taskType <value>",
    "Filter the feed on the task's type (e.g. Research) — repeatable, repeats are OR",
    collectFilterValue,
  )
  .option(
    "--no-filter",
    "Ignore EVERY filter layer for this run — both files (the project's .vibeflow/notifications-filter.json and the user-level ~/.vibeflow one) AND the board's own setting for this agent; the repeatable filter dimension flags still apply",
  )
  .option(
    "--filter-reset",
    "Same as --no-filter: bypass the filter files AND the board's setting for this run",
  )
  .action(
    toolAction(
      "notifications",
      async (
        _handle,
        opts: {
          since?: string;
          limit?: string;
          json?: boolean;
          local?: boolean;
          online?: boolean;
          follow?: boolean;
          exec?: string;
          filterTaskId?: string[];
          filterType?: string[];
          filterActor?: string[];
          filterMention?: string[];
          filterStatus?: string[];
          filterTaskType?: string[];
          /** commander's `--no-filter` (default true; false when passed). */
          filter?: boolean;
          filterReset?: boolean;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "notifications" });
        await flushTelemetry();
        const projectDir = resolve(".");
        if (opts.exec !== undefined && opts.follow !== true) {
          refuseNotificationsUsage(
            "--exec needs --follow.",
            "--exec pipes each new event to a child that stays alive, so it only makes sense while following: vibeflow notifications --follow --exec 'jq .type'",
            opts.json,
          );
          return;
        }
        if (opts.local === true && opts.online === true) {
          refuseNotificationsUsage(
            "Pass either --local or --online, not both.",
            "Omit both to let the project's own connection decide: vibeflow notifications --json",
            opts.json,
          );
          return;
        }
        const limit = opts.limit === undefined ? undefined : Number(opts.limit);
        if (
          limit !== undefined &&
          (!Number.isInteger(limit) || limit < 1)
        ) {
          refuseNotificationsUsage(
            `Invalid --limit: "${opts.limit}"`,
            "--limit is a positive whole number (example: vibeflow notifications --limit 20)",
            opts.json,
          );
          return;
        }
        const target: NotificationTarget | undefined =
          opts.local === true
            ? "local"
            : opts.online === true
              ? "online"
              : undefined;
        // The subscription for this run (ticket za93ov003x6rbqv2xy9detoo):
        // `.vibeflow/notifications-filter.json` (unless --no-filter or
        // --filter-reset bypasses it) with the repeatable --filter-* flags
        // merged over it — flags win PER DIMENSION. Warnings print once, to
        // stderr, before anything is read; a broken file means follow
        // unfiltered, never a silent empty feed.
        const flagsFilter: NotificationsFilterMap = {};
        if (opts.filterTaskId !== undefined) flagsFilter.taskId = opts.filterTaskId;
        if (opts.filterType !== undefined) flagsFilter.type = opts.filterType;
        if (opts.filterActor !== undefined) flagsFilter.actor = opts.filterActor;
        if (opts.filterMention !== undefined) flagsFilter.mention = opts.filterMention;
        if (opts.filterStatus !== undefined) flagsFilter.status = opts.filterStatus;
        if (opts.filterTaskType !== undefined) flagsFilter.taskType = opts.filterTaskType;
        const bypassFilter =
          opts.filter === false || opts.filterReset === true;
        // THE BOARD RUNG (plan §P3-2, ticket o9mauj2m0wi5u9q2ib6uicgn): what the
        // board says for THIS agent, read at the same identity the feed read
        // sends as `X-Vibeflow-Agent`. Skipped when the run bypasses every layer
        // (`--no-filter`), because then no rung below the flags is consulted.
        // ONE read per run, not per poll: a follower's subscription is what it
        // started with, and a changed board value takes effect on the next run.
        const boardFilter: BoardNotificationFilterAnswer = bypassFilter
          ? { filter: null, source: "none", agent: null, warnings: [] }
          : await resolveBoardNotificationFilter({
              projectDir,
              ...(target !== undefined ? { target } : {}),
            });
        for (const warning of boardFilter.warnings) {
          console.error(chalk.yellow(`! filter: ${warning}`));
        }
        const loadedFilter = loadNotificationsFilter(projectDir, {
          bypassFile: bypassFilter,
          flags: flagsFilter,
          board: boardFilter.filter,
        });
        for (const warning of loadedFilter.warnings) {
          console.error(chalk.yellow(`! filter: ${warning}`));
        }
        const filter: NotificationFilter | undefined =
          Object.keys(loadedFilter.filter).length > 0
            ? loadedFilter.filter
            : undefined;
        const modeOf = (t: NotificationTarget) =>
          t === "online" ? ("saas" as const) : ("local" as const);

        if (opts.follow === true) {
          const followed = await followNotifications(projectDir, {
            ...(target !== undefined ? { target } : {}),
            ...(opts.since !== undefined ? { since: opts.since } : {}),
            ...(limit !== undefined ? { limit } : {}),
            ...(opts.json === true ? { json: true } : {}),
            ...(opts.exec !== undefined ? { exec: opts.exec } : {}),
            ...(filter !== undefined ? { filter } : {}),
            ...(filter !== undefined ? { filterSources: loadedFilter.sources } : {}),
          });
          if (!followed.ok) {
            outputEnvelope({
              ok: false,
              code: followed.code,
              message: followed.message,
              json: opts.json,
            });
            process.exitCode =
              followed.code === "INVALID_SINCE"
                ? ExitCode.USAGE
                : ExitCode.GENERAL;
            return;
          }
          return { projectDir, mode: modeOf(followed.target), json: opts.json };
        }

        let result = await fetchNotifications(projectDir, {
          ...(target !== undefined ? { target } : {}),
          ...(opts.since !== undefined ? { since: opts.since } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(filter !== undefined ? { filter } : {}),
        });
        // Old-board tolerance (ticket za93ov003x6rbqv2xy9detoo): a 400 with a
        // filter attached gets ONE retry without it — a board that refuses
        // our dimensions degrades to a wider feed with a warning, never a dead
        // read (a filter that matches nothing is fine; a 400 is the board
        // saying it does not know the dimension).
        let filterRefused = false;
        if (!result.ok && filter !== undefined && result.status === 400) {
          filterRefused = true;
          console.error(
            chalk.yellow(
              "! filter: this board refused the filter (HTTP 400) — retrying once WITHOUT it",
            ),
          );
          result = await fetchNotifications(projectDir, {
            ...(target !== undefined ? { target } : {}),
            ...(opts.since !== undefined ? { since: opts.since } : {}),
            ...(limit !== undefined ? { limit } : {}),
          });
        }
        if (!result.ok) {
          outputEnvelope({
            ok: false,
            code: result.code,
            message: result.message,
            json: opts.json,
          });
          process.exitCode =
            result.code === "INVALID_SINCE" ? ExitCode.USAGE : ExitCode.GENERAL;
          return;
        }
        if (opts.json === true) {
          // Exactly the fetch result on stdout — hints/diagnostics stay on
          // stderr (see the gap notice below). `filteredCount` belongs here
          // (ticket l5npqfrpczft7bnzv5a4o6cl): a one-shot consumer that only
          // sees `count` cannot tell a filtered read from an empty feed, so
          // the honest drop count travels with the page on EVERY surface.
          outputEnvelope({
            ok: true,
            json: true,
            payload: {
              target: result.target,
              notifications: result.notifications,
              nextTs: result.nextTs,
              earliestTs: result.earliestTs,
              gap: result.gap,
              truncated: result.truncated,
              count: result.count,
              filteredCount: result.filteredCount,
            },
          });
        } else if (result.count === 0) {
          console.log("no notifications");
        } else {
          for (const event of result.notifications) {
            console.log(renderNotificationLine(event));
          }
        }
        // The cursor is printed in human mode too: it is what the agent passes
        // back as --since, and reopening the feed with it is the whole contract.
        if (opts.json !== true) {
          console.log(`nextTs: ${result.nextTs ?? "null"}`);
        }
        // The honest preview in ONE-SHOT mode too (ticket
        // l5npqfrpczft7bnzv5a4o6cl): `--follow` prints this line, and a
        // one-shot read needs it MORE — `no notifications` from a filtered read
        // is a different fact from an empty feed, and a JSON consumer cannot
        // see the drop count unless it is told. stderr, so --json/--exec stdout
        // stays pure.
        // A refused filter degrades to an UNFILTERED read, so the preview is
        // suppressed there — printing "filters: …" over a page the board
        // produced without consulting them would be a lie (the warning above
        // already says what happened).
        if (filter !== undefined && !filterRefused) {
          console.error(
            chalk.dim(
              renderNotificationsFilterPreview(filter, result, loadedFilter.sources),
            ),
          );
        }
        if (result.gap) {
          console.error(
            chalk.yellow(
              "! gap: events were evicted before --since — re-read the newest events instead of paging",
            ),
          );
        }
        return { projectDir, mode: modeOf(result.target), json: opts.json };
      },
    ),
  );

// `notifications filter` (ticket tivwxtc4o741ui8vz0q1igw5): the WRITE side of
// the follower filter. Commander 12 runs a subcommand on a command that also
// has an action, so bare `notifications` still reads the feed.
notificationsCommand
  .command("filter")
  .description(
    "Show, set or clear this follower's filter — the same precedence the follower runs: --filter-* flags > project file (the machine override) > user file > the board's setting for this agent > shipped default",
  )
  .option("--show", "Print the effective filter and where each dimension came from (the default)")
  .option(
    "--set <dim=values>",
    "Replace one dimension (comma-separated values; `dim=` clears it) — repeatable",
    collectFilterValue,
  )
  .option(
    "--add <dim=value>",
    "Append one value to a dimension, deduped — repeatable",
    collectFilterValue,
  )
  .option("--unset <dim>", "Remove one dimension — repeatable", collectFilterValue)
  .option("--clear", "Remove every dimension (unknown keys in the file survive)")
  .option("--check", "Validate the filter files and exit 2 on a problem; writes nothing")
  .option("--global", "Act on the user-level file (~/.vibeflow) instead of the project's")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "notifications.filter",
      async (
        _handle,
        opts: {
          show?: boolean;
          set?: string[];
          add?: string[];
          unset?: string[];
          clear?: boolean;
          check?: boolean;
          global?: boolean;
          json?: boolean;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "notifications filter" });
        await flushTelemetry();
        const projectDir = resolve(".");
        const scope = opts.global === true ? ("user" as const) : ("project" as const);
        const target = resolveFilterFileTarget(projectDir, scope);
        const refuse = (message: string, suggestion: string): void => {
          outputEnvelope({ ok: false, code: "E_USAGE", message, suggestion, json: opts.json });
          process.exitCode = ExitCode.USAGE;
        };

        // Parse `dim=value(s)` / `dim` operands, naming an unknown dimension with
        // the loader's own vocabulary so the two can never drift.
        const parseAssignment = (
          raw: string,
          flag: string,
        ): { dimension: NotificationFilterConfigDimension; values: string[] } | null => {
          const eq = raw.indexOf("=");
          const dimension = (eq === -1 ? raw : raw.slice(0, eq)).trim();
          if (!isFilterDimension(dimension)) {
            refuse(
              `Unknown filter dimension: "${dimension}"`,
              `${flag} takes one of: ${NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS.join(", ")}`,
              );
            return null;
          }
          const rest = eq === -1 ? "" : raw.slice(eq + 1);
          // `dim=` (no value) clears; commas separate OR values.
          const values = rest === "" ? [] : rest.split(",").map((v) => v.trim()).filter((v) => v !== "");
          return { dimension, values };
        };

        const writes: FilterWrites = { set: {}, add: {}, unset: [], clear: opts.clear === true };
        for (const raw of opts.set ?? []) {
          const parsed = parseAssignment(raw, "--set");
          if (parsed === null) return;
          writes.set[parsed.dimension] = parsed.values;
        }
        for (const raw of opts.add ?? []) {
          const parsed = parseAssignment(raw, "--add");
          if (parsed === null) return;
          writes.add[parsed.dimension] = [
            ...(writes.add[parsed.dimension] ?? []),
            ...parsed.values,
          ];
        }
        for (const raw of opts.unset ?? []) {
          const dimension = raw.trim();
          if (!isFilterDimension(dimension)) {
            refuse(
              `Unknown filter dimension: "${dimension}"`,
              `--unset takes one of: ${NOTIFICATIONS_FILTER_CONFIG_DIMENSIONS.join(", ")}`,
            );
            return;
          }
          writes.unset.push(dimension);
        }

        const mutating =
          opts.clear === true ||
          Object.keys(writes.set).length > 0 ||
          Object.keys(writes.add).length > 0 ||
          writes.unset.length > 0;

        // `--show` ALSO reads the rung that is not a file: what the board says
        // for this agent (plan §P3-2). Without it the command claims to print
        // "the same precedence the follower runs" while hiding a layer that can
        // win. `--check` stays file-only (it validates the FILES), and `--global`
        // acts on the user file alone, so neither asks the board.
        const boardAnswer: BoardNotificationFilterAnswer =
          !mutating && opts.check !== true && target.scope === "project"
            ? await resolveBoardNotificationFilter({ projectDir })
            : { filter: null, source: "none", agent: null, warnings: [] };
        // `--check` (and the default `--show`) read the files through the SAME
        // loader the follower uses, so the report can never disagree with it.
        const loaded = loadNotificationsFilter(projectDir, {
          board: boardAnswer.filter,
        });
        if (opts.check === true) {
          const doc = readFilterFileDocument(target.path, target.label);
          const problems = [...loaded.warnings, ...doc.problems];
          if (opts.json === true) {
            // `ok:false` needs a code/message pair, `ok:true` a payload — the
            // envelope is a union, so branch instead of half-filling it.
            outputEnvelope(
              problems.length === 0
                ? {
                    ok: true,
                    json: true,
                    payload: { path: target.path, problems, filter: loaded.filter },
                  }
                : {
                    ok: false,
                    json: true,
                    code: "INVALID_FILTER_FILE",
                    message: problems.join("; "),
                  },
            );
          } else if (problems.length === 0) {
            console.log(`✓ ${target.label} is valid`);
            console.log(formatFilterShow(loaded.filter, loaded.sources));
          } else {
            for (const problem of problems) console.error(chalk.red(`✗ ${problem}`));
          }
          if (problems.length > 0 && opts.json !== true) {
            // Human mode already printed every problem; the json envelope was
            // emitted above. One refusal, one exit code.
            outputEnvelope({
              ok: false,
              json: false,
              code: "INVALID_FILTER_FILE",
              message: problems.join("; "),
            });
            process.exitCode = ExitCode.USAGE;
          }
          return { projectDir, mode: "local", json: opts.json };
        }

        if (!mutating) {
          // --show is the default: the effective filter + the source layer.
          if (opts.json === true) {
            outputEnvelope({
              ok: true,
              json: true,
              payload: {
                path: target.path,
                filter: loaded.filter,
                sources: loaded.sources,
                board: {
                  agent: boardAnswer.agent,
                  source: boardAnswer.source,
                  filter: boardAnswer.filter,
                },
              },
            });
          } else {
            // The layer that is NOT a file, printed even when it LOSES: a
            // precedence claim is only checkable when the losing value is on
            // screen beside the winner's source.
            if (boardAnswer.agent !== null) {
              console.log(
                chalk.dim(
                  `board (${boardAnswer.source}) for "${boardAnswer.agent}": ${
                    boardAnswer.filter === null
                      ? "no filter — the board said nothing"
                      : describeNotificationFilter(boardAnswer.filter)
                  }`,
                ),
              );
            }
            console.log(formatFilterShow(loaded.filter, loaded.sources));
          }
          for (const warning of loaded.warnings) console.error(chalk.yellow(`! filter: ${warning}`));
          for (const warning of boardAnswer.warnings) console.error(chalk.yellow(`! filter: ${warning}`));
          return { projectDir, mode: "local", json: opts.json };
        }

        const doc = readFilterFileDocument(target.path, target.label);
        if (doc.problems.length > 0) {
          for (const problem of doc.problems) console.error(chalk.red(`✗ ${problem}`));
          console.error(chalk.dim("Nothing was written — fix the file, or delete it to start clean."));
          // The recurrence guard requires every non-zero exit to consult the
          // json surface: a --json caller gets the refusal, not just stderr.
          outputEnvelope({
            ok: false,
            json: opts.json === true,
            code: "INVALID_FILTER_FILE",
            message: doc.problems.join("; "),
            suggestion: "Fix the file, or delete it to start clean.",
          });
          process.exitCode = ExitCode.GENERAL;
          return { projectDir, mode: "local", json: opts.json };
        }
        const applied = applyFilterWrites(doc, writes);
        if (applied.refusal !== null) {
          refuse(applied.refusal, "Values are 1–128 chars, no control chars; a leading `!` excludes and needs a value.");
          return;
        }
        writeFilterFile(target, applied.doc);
        if (opts.json === true) {
          outputEnvelope({
            ok: true,
            json: true,
            payload: { path: target.path, changes: applied.changes, filter: applied.doc.known },
          });
        } else {
          for (const change of applied.changes) console.log(`✓ ${change}`);
          console.log(chalk.dim(`wrote ${target.label}`));
          const justWritten: Record<string, string> = {};
          for (const dimension of Object.keys(applied.doc.known)) {
            justWritten[dimension] = target.scope;
          }
          console.log(formatFilterShow(applied.doc.known, justWritten));
        }
        return { projectDir, mode: "local", json: opts.json };
      },
    ),
  );

const agentsCommand = program
  .command("agents")
  // This opened with "Agent-facing helpers for the board's Watching roster",
  // which described the pre-ADR-0008 surface: `agents` is now the board's agent
  // REGISTRY (the rows the Team panel manages) plus the helpers an agent's own
  // session runs. The badge is one view of that roster, not what the command is
  // for (ticket g0m65q4f79wpmvoj9dbooyte).
  .description(
    "The board's agent registry — the rows the Team panel lists (add, model, remove, promote) — plus agent-side helpers",
  );

// ── The local agent registry (ADR-0008; tickets w02s7o5d, kotpo37lb, bbhdhsx2,
// kd7tccvr) ──────────────────────────────────────────────────────────────
// Four commands, because the registry has four acts: look, add, move the front
// door, remove. Nothing here talks to a server — a local board's agents live in
// `.vibeflow/agents.json`, and the hosted twin is driven from the Team panel.
/**
 * A registry refusal, in the surface the caller asked for (ticket kotpo37lb).
 *
 * `--json` is a contract: a script that asked for machine output must get a
 * machine refusal, not a stderr line and an exit code it has to guess at. Same
 * envelope and same exit code the rest of the CLI uses for a usage refusal.
 */
function refuseAgentUsage(
  message: string,
  suggestion: string,
  json: boolean | undefined,
): void {
  outputEnvelope({ ok: false, code: "E_USAGE", message, suggestion, json });
  process.exitCode = ExitCode.USAGE;
}

// The hint under an agent refusal is chosen by the refusal CODE, from the ONE
// map both surfaces read: `core/agents/refusal-hint.ts` (tickets
// nxh5kls4v7fecaji2wehp7sm, c7ajkzjswqkt3j0oxbc0ju6z). It used to live here as a
// private map while `agents run` carried its own if/else — two answers to
// "which hint", one of them defaulting to the duplicate-name sentence.

agentsCommand
  .command("list")
  .description("List this board's registered agents, who is live, and the front door")
  .option(
    "--board <id|dir>",
    "Which board to read: a board id ASSERTING this project's link, or a project directory to read instead (a project pointer, never a global selector)",
  )
  .option("--json", "Emit machine-readable JSON instead of the human table")
  .action(
    toolAction("agents.list", async (_handle, opts: { board?: string; json?: boolean }) => {
      capture("command_run", { surface: "cli", command: "agents list" });
      // P4-2: the board comes FROM THE PROJECT. `--board` can confirm that link
      // or re-root the command onto another project; it can never redirect this
      // read onto a board this directory is not linked to (a silent cross-board
      // act is exactly what the flag must not be able to do).
      const target = resolveBoardPointer({ flag: opts.board, cwd: resolve(".") });
      if (!target.ok) {
        outputEnvelope({
          ok: false,
          code: target.code,
          message: target.message,
          suggestion: target.suggestion,
          json: opts.json,
        });
        process.exitCode = ExitCode.USAGE;
        return;
      }
      const projectDir = target.projectDir;
      // THE BOARD'S ROSTER, WHEN THE PROJECT IS ONLINE (ticket
      // at96t1kc0pqoakmuh0qn8zg1): a hosted board's registry lives on the
      // board, not in this checkout — `.vibeflow/agents/` is empty and the
      // local listing below would answer "No agents registered on this board"
      // for a board that has a team. Read it through the ONE roster helper the
      // MCP `list_agents` tool uses (same rows, same board scope), then print
      // it with the same table. A local project keeps the file listing
      // untouched.
      const roster = await resolveAgentRoster({ projectDir });
      if (!roster.ok) {
        outputEnvelope({
          ok: false,
          code: roster.error.code,
          message: roster.error.message,
          suggestion: roster.error.suggestion,
          json: opts.json,
        });
        process.exitCode = ExitCode.GENERAL;
        return;
      }
      if (roster.roster.source === "online") {
        const onlineRows = roster.roster.agents;
        const onlineFront = roster.roster.frontDoor;
        if (opts.json) {
          const onlineBackend = onlineBackendFields({
            id: target.boardId,
            apiUrl: getApiUrl(),
          });
          console.log(
            JSON.stringify(
              {
                agents: onlineRows,
                orchestrator: roster.roster.orchestrator,
                frontDoor: onlineFront,
                source: "online",
                ...onlineBackend,
                // The shared fields (id, apiUrl) plus which pointer answered.
                board: {
                  ...onlineBackend.board,
                  projectDir: target.projectDir,
                  source: target.source,
                },
              },
              null,
              2,
            ),
          );
          return;
        }
        console.log(`Board: ${target.line}`);
        console.log(`  ${onlineModeTag({ id: target.boardId })}`);
        if (onlineRows.length === 0) {
          console.log(
            "No agents registered on this board.\n" +
              "  Add one:  vibeflow agents add --name <name> [--role orchestrator]",
          );
          return;
        }
        const onlineLocalHarness = onlineRows.some(
          (r) => harnessVersionLabel(r.harnessVersion) !== UNKNOWN_HARNESS_VERSION,
        )
          ? resolveHarnessVersion()
          : null;
        for (const row of onlineRows) {
          const dot = row.live ? "●" : "○";
          const role = row.role === "orchestrator" ? "  (orchestrator)" : "";
          const notify = row.notify ? "" : "  · notifications off";
          const harness = `  · ${row.harness} ${harnessVersionLabel(row.harnessVersion)}`;
          const model = agentModelFromSettings(row.settings);
          const modelPart = model === null ? "" : `  · model ${model}`;
          const drift =
            harnessVersionDrift(row.harnessVersion, onlineLocalHarness) === "drift"
              ? `  · drift: this machine runs ${row.harness} ${harnessVersionLabel(onlineLocalHarness)}`
              : "";
          console.log(`  ${dot} ${row.name}${role}${harness}${modelPart}${drift}${notify}`);
        }
        console.log(
          onlineFront
            ? `\nFront door: ${onlineFront.name}`
            : "\nFront door: none — the header shows no agent chip until one is chosen (the roster is the board's Team panel).",
        );
        return;
      }
      const rows = listAgents(projectDir);
      // Presence is asked of whoever actually knows (ticket ys2l3vqv): the board
      // process answers first-hand, a CLI process asks the board. This is a READ,
      // so an unreachable board degrades to "nobody live" — the listing still
      // lists. The destructive path (`agents remove`) refuses on unknown instead.
      const presence = await resolveLivePresence(projectDir);
      const live = presence.ok ? presence.live : new Set<string>();
      const statusOf = (name: string): import("@vibeflow-tools/shared").StreamAgentStatus =>
        presence.ok
          ? (presence.statuses.get(name) ??
            (presence.live.has(name) ? "available" : "unavailable"))
          : "unavailable";
      const orchestrator = getOrchestrator(projectDir);
      const front = resolveFrontDoor({
        orchestrator: orchestrator
          ? { id: orchestrator.id, name: orchestrator.name }
          : null,
        frontAgent: readConfig(projectDir).frontAgent ?? null,
        live,
      });
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              // Shape, order and `notificationFilter` from the ONE shared
              // builder — the same rows the local v0 route answers, so a script
              // reading `agents list --json` and one reading the route cannot
              // see different fields (ticket broce76v).
              agents: rows.map((r) => {
                const status = statusOf(r.name);
                return serializeAgentRow(r, status !== "unavailable", status);
              }),
              orchestrator: orchestrator?.name ?? null,
              frontDoor: front,
              // WHICH board this listing came from, and why — the answer a
              // caller must never have to infer (P4-2).
              board: {
                id: target.boardId,
                projectDir: target.projectDir,
                source: target.source,
              },
            },
            null,
            2,
          ),
        );
        return;
      }
      // The resolved board is PRINTED, always: a listing whose board a human has
      // to guess is how a wrong-board act goes unnoticed.
      console.log(`Board: ${target.line}`);
      if (rows.length === 0) {
        console.log(
          "No agents registered on this board.\n" +
            "  Add one:  vibeflow agents add --name <name> [--role orchestrator]",
        );
        return;
      }
      // ONE probe per listing, and only when some row already carries a version
      // (nothing to compare otherwise). A probe that cannot run leaves the
      // comparison `unknown` — never "up to date", never a fabricated number.
      const localHarnessVersion = rows.some(
        (r) => harnessVersionLabel(r.harnessVersion) !== UNKNOWN_HARNESS_VERSION,
      )
        ? resolveHarnessVersion()
        : null;
      for (const row of rows) {
        const dot = live.has(row.name) ? "●" : "○";
        const role = row.role === "orchestrator" ? "  (orchestrator)" : "";
        const notify = row.notify ? "" : "  · notifications off";
        // P4-3: the harness VERSION is the fact that makes drift visible —
        // "Ada, pi 1.5.0" is actionable, "Ada" is not. It is a ROW fact (never
        // presence), and an unmeasured row prints `unknown`, never a number.
        const harness = `  · ${row.harness} ${harnessVersionLabel(row.harnessVersion)}`;
        // Absent model prints NOTHING in the table — the JSON `model: null`
        // states "harness default"; a table cell saying "default" for every
        // unconfigured agent would be noise, not a value.
        const model = agentModelFromSettings(row.settings);
        const modelPart = model === null ? "" : `  · model ${model}`;
        const drift =
          harnessVersionDrift(row.harnessVersion, localHarnessVersion) === "drift"
            ? `  · drift: this machine runs ${row.harness} ${harnessVersionLabel(localHarnessVersion)}`
            : "";
        console.log(`  ${dot} ${row.name}${role}${harness}${modelPart}${drift}${notify}`);
      }
      console.log(
        front
          ? `\nFront door: ${front.name}`
          : "\nFront door: none — the header shows no agent chip until one is chosen (the roster is the board's Team panel).",
      );
    }),
  );

agentsCommand
  .command("delegate")
  .description("Hand a ticket to a named agent — the handoff is the ticket write")
  .argument("<taskId>", "Task to hand over (full id or unique prefix)")
  .requiredOption("--to <agent>", "The agent's name (must be registered on this board)")
  .option("--brief <text>", "What the worker must do — written into the ticket's ## Brief section")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.delegate",
      async (
        handle,
        taskId: string,
        opts: { to: string; brief?: string; json?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "agents delegate" });
        const projectDir = resolve(".");
        // One access resolution per invocation (ADR-0005): the delegation
        // writes the project's OWN board — the hosted board when linked, the
        // local files otherwise — and a linked-but-unauthenticated project
        // refuses instead of silently delegating against local files.
        const access = await resolveCommandAccess(projectDir);
        if (!access.ok) {
          outputEnvelope({
            ok: false,
            code: access.code,
            message: access.message,
            suggestion: access.suggestion,
            json: opts.json,
          });
          process.exitCode = ExitCode.AUTH;
          return;
        }
        handle.target = { projectDir: access.projectDir, mode: access.mode };
        const result = await delegateTask(
          {
            projectDir: access.projectDir,
            mode: access.mode,
            hookScope: handle.scope,
          } as Parameters<typeof delegateTask>[0],
          {
            taskId,
            agent: opts.to,
            ...(opts.brief !== undefined ? { brief: opts.brief } : {}),
          } as Parameters<typeof delegateTask>[1],
        );
        if (!result.ok) {
          refuseAgentUsage(
            result.error.message,
            result.error.suggestion ?? "vibeflow agents list",
            opts.json,
          );
          return;
        }
        const data = result.data;
        if (!data) {
          refuseAgentUsage("Delegation wrote nothing.", "vibeflow agents delegate <id> --to <name>", opts.json);
          return;
        }
        if (opts.json) {
          console.log(JSON.stringify(data, null, 2));
          return;
        }
        console.log(
          `${data.taskId} is ${opts.to}'s` +
            (data.briefWritten ? " — brief written into the ticket." : "."),
        );
        console.log(
          "  Status unchanged: claiming is the assignee's act (vibeflow agents list shows who is live).",
        );
      },
    ),
  );

agentsCommand
  .command("add")
  .description("Register an agent on this board (worker unless --role orchestrator)")
  .requiredOption(
    "--name <name>",
    "The agent's name — it is the identifier chat and delegate_task use",
  )
  .option("--role <role>", "orchestrator | worker (default worker)")
  .option(
    "--notify <on|off>",
    // The default is BY ROLE (ticket d4ma9souslh44k6c7dy6wqh8): advertising a
    // flat "(default on)" told a user adding a worker the opposite of what
    // happens, which is how the two surfaces drifted apart unnoticed.
    "Whether the board wakes this agent (default: off for a worker, on for an orchestrator)",
  )
  .option(
    "--model <model>",
    "Model spec this agent's harness spawns with (`--model <model>`; absent = the harness default)",
  )
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.add",
      async (
        _handle,
        opts: { name: string; role?: string; notify?: string; model?: string; json?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "agents add" });
        const projectDir = resolve(".");
        const role = opts.role?.trim();
        if (role !== undefined && role !== "worker" && role !== "orchestrator") {
          refuseAgentUsage(
            `--role must be orchestrator or worker, not "${role}".`,
            "vibeflow agents add --name Ana --role orchestrator",
            opts.json,
          );
          return;
        }
        const notify =
          opts.notify === undefined ? undefined : opts.notify.trim() !== "off";
        try {
          const row = addAgent(projectDir, {
            name: opts.name,
            ...(role ? { role: role as "worker" | "orchestrator" } : {}),
            ...(notify === undefined ? {} : { notify }),
            ...(opts.model === undefined ? {} : { model: opts.model }),
          });
          if (opts.json) {
            // The wire shape, not the stored row: `agents add --json` and
            // `POST /api/v0/agents` must not disagree about which fields exist
            // (ticket broce76v — the route was the one that drifted, and a
            // third spread here would let it come back).
            console.log(JSON.stringify(serializeAgentRow(row, false), null, 2));
          } else {
            console.log(
              `Registered ${row.name} as ${row.role}.\n` +
                `  Front door: ${
                  getOrchestrator(projectDir)?.name ??
                  readConfig(projectDir).frontAgent ??
                  "none"
                }`,
            );
          }
        } catch (err) {
          const code = agentRefusalCode(err);
          refuseAgentUsage(
            (err as Error).message,
            agentRefusalHint(code),
            opts.json,
          );
        }
      },
    ),
  );

agentsCommand
  .command("promote")
  .description(
    "Make an agent the board's front door — demotes the current orchestrator in the same write",
  )
  .argument("<name>", "The agent to promote (name or id)")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.promote",
      async (_handle, name: string, opts: { json?: boolean }) => {
        capture("command_run", { surface: "cli", command: "agents promote" });
        const projectDir = resolve(".");
        const target =
          findAgentById(projectDir, name) ?? findAgentByName(projectDir, name);
        if (!target) {
          refuseAgentUsage(
            `No agent "${name}" on this board.`,
            "vibeflow agents list",
            opts.json,
          );
          return;
        }
        const row = promoteAgent(projectDir, target.id);
        if (opts.json) {
          console.log(JSON.stringify({ ...row, live: false }, null, 2));
        } else {
          console.log(`${row.name} is now the board's orchestrator.`);
        }
      },
    ),
  );

agentsCommand
  .command("model")
  .description(
    "Set (or --clear) an agent's model — the harness spawns with `--model <model>`; cleared means the harness default",
  )
  .argument("<name>", "The agent to configure (name or id)")
  .argument(
    "[model]",
    "Model spec passed to the harness as `--model` (provider/id or id, optionally :<thinking>)",
  )
  .option("--clear", "Remove the model — this agent goes back to the harness default")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.model",
      async (
        _handle,
        name: string,
        model: string | undefined,
        opts: { clear?: boolean; json?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "agents model" });
        const projectDir = resolve(".");
        if (opts.clear === true && model !== undefined) {
          refuseAgentUsage(
            "Pass either a model or --clear, not both.",
            "vibeflow agents model Ada opencode-go/mimo-v2.6-flash",
            opts.json,
          );
          return;
        }
        if (opts.clear !== true && (model === undefined || model.trim() === "")) {
          refuseAgentUsage(
            "agents model needs a model, or --clear to go back to the harness default.",
            "vibeflow agents model Ada opencode-go/mimo-v2.6-flash",
            opts.json,
          );
          return;
        }
        const target = findAgentById(projectDir, name) ?? findAgentByName(projectDir, name);
        if (!target) {
          refuseAgentUsage(
            `No agent "${name}" on this board.`,
            "vibeflow agents list",
            opts.json,
          );
          return;
        }
        try {
          const row = updateAgent(projectDir, target.id, {
            model: opts.clear === true ? null : model!,
          });
          const current = agentModelFromSettings(row.settings);
          if (opts.json) {
            console.log(JSON.stringify(serializeAgentRow(row, false), null, 2));
          } else if (opts.clear === true) {
            console.log(`Cleared ${row.name}'s model — it uses the harness default again.`);
          } else {
            console.log(`${row.name}'s model: ${current ?? "harness default"}`);
          }
        } catch (err) {
          refuseAgentUsage(
            (err as Error).message,
            agentRefusalHint(agentRefusalCode(err)),
            opts.json,
          );
        }
      },
    ),
  );

agentsCommand
  .command("remove")
  .description(
    "Remove an agent and release its tickets back to the pool (manual, inactive agents only)",
  )
  .argument("<name>", "The agent to remove (name or id)")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .option(
    "--force",
    "Remove even though this command could not ask the board whether the agent is streaming (it can then delete a LIVE agent)",
  )
  .action(
    toolAction(
      "agents.remove",
      async (_handle, name: string, opts: { json?: boolean; force?: boolean }) => {
        capture("command_run", { surface: "cli", command: "agents remove" });
        const projectDir = resolve(".");
        const target =
          findAgentById(projectDir, name) ?? findAgentByName(projectDir, name);
        if (!target) {
          refuseAgentUsage(
            `No agent "${name}" on this board.`,
            "vibeflow agents list",
            opts.json,
          );
          return;
        }
        // IS IT STREAMING? Ask whoever knows (ticket ys2l3vqv). This used to read
        // `getStreamStore()`, which only the BOARD process ever populates — so in
        // a CLI process the live set was always empty, the refusal below was
        // unreachable, and a streaming agent was deleted with no word while its
        // harness kept writing to a row that no longer existed.
        //
        // The rule that must survive any refactor: "I cannot tell" is NOT "not
        // streaming". An unreachable board refuses the act and names both ways
        // out (start the board, or --force) instead of guessing in the direction
        // that destroys something.
        const presence = await resolveLivePresence(projectDir);
        if (!presence.ok && opts.force !== true) {
          refuseAgentUsage(
            `Refused: ${presence.message} Without that answer this command cannot tell a live agent from an idle one — and removing a live one leaves its harness streaming into a row that no longer exists. Nothing was removed.`,
            presence.suggestion,
            opts.json,
          );
          return;
        }
        if (presence.ok && presence.live.has(target.name)) {
          refuseAgentUsage(
            `"${target.name}" is streaming right now — stop it first, then remove it.`,
            "Stop the agent (Ctrl-C in its terminal), then remove it.",
            opts.json,
          );
          return;
        }
        const unassigned = unassignAgentTickets(projectDir, target.name);
        removeAgent(projectDir, target.id);
        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                removed: target.name,
                unassigned,
                // A forced removal that could not check says so in its own
                // output — a script must not read "removed" as "it was idle".
                ...(presence.ok ? {} : { forcedWithoutPresence: true }),
              },
              null,
              2,
            ),
          );
        } else {
          console.log(
            `Removed ${target.name}.` +
              (unassigned > 0
                ? ` ${unassigned} ticket${unassigned === 1 ? "" : "s"} returned to the pool.`
                : "") +
              (presence.ok
                ? ""
                : " (forced — the board was not asked whether it was streaming.)"),
          );
        }
      },
    ),
  );

agentsCommand
  .command("front")
  .description(
    "Show or set the board's front door before any agent exists (the seed the registry later replaces)",
  )
  .argument(
    "[name]",
    "Agent name to set as the front door; omit to show the current one",
  )
  .option("--clear", "Forget the seed — the header shows no agent chip (the roster is the Team panel)")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.front",
      async (
        _handle,
        name: string | undefined,
        opts: { clear?: boolean; json?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "agents front" });
        const projectDir = resolve(".");
        const config = readConfig(projectDir);
        if (name === undefined && opts.clear !== true) {
          const orchestrator = getOrchestrator(projectDir);
          const front = resolveFrontDoor({
            orchestrator: orchestrator
              ? { id: orchestrator.id, name: orchestrator.name }
              : null,
            frontAgent: config.frontAgent ?? null,
          });
          if (opts.json) {
            console.log(
              JSON.stringify(
                {
                  frontAgent: config.frontAgent ?? null,
                  orchestrator: orchestrator?.name ?? null,
                  frontDoor: front,
                },
                null,
                2,
              ),
            );
          } else if (front) {
            console.log(
              `Front door: ${front.name}` +
                (orchestrator ? " (from the registry)" : " (from config.json)"),
            );
          } else {
            console.log(
              "Front door: none — the header shows no agent chip (the roster is the Team panel).",
            );
          }
          return;
        }
        if (opts.clear === true) {
          delete config.frontAgent;
          writeConfig(projectDir, config);
          if (opts.json) console.log(JSON.stringify({ frontAgent: null }));
          else console.log("Cleared the front-door seed.");
          return;
        }
        config.frontAgent = (name ?? "").trim();
        writeConfig(projectDir, config);
        if (opts.json) {
          console.log(JSON.stringify({ frontAgent: config.frontAgent }));
        } else {
          console.log(`Front-door seed set to ${config.frontAgent}.`);
          console.log(
            "  The seed is a bootstrap: once this board has an orchestrator row, that row wins.",
          );
        }
      },
    ),
  );

agentsCommand
  .command("brief")
  .description(
    "Show, set or clear this board's BRIEF — the standing instructions injected once at session start (an authored artifact on the board, never a message)",
  )
  .option("--set <text>", "Store these instructions as the board's brief")
  .option(
    "--file <path>",
    "Read the brief from a markdown or text file instead of inline --set",
  )
  .option("--clear", "Remove the board's brief — a new session then starts with nothing injected")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.brief",
      async (
        _handle,
        opts: { set?: string; file?: string; clear?: boolean; json?: boolean },
      ) => {
        capture("command_run", { surface: "cli", command: "agents brief" });
        const projectDir = resolve(".");
        // One act per invocation: setting and clearing in the same call is an
        // ambiguity, not a convenience — the user cannot mean both.
        const modes = [
          opts.set !== undefined ? "--set" : null,
          opts.file !== undefined ? "--file" : null,
          opts.clear === true ? "--clear" : null,
        ].filter((m): m is string => m !== null);
        if (modes.length > 1) {
          refuseAgentUsage(
            `Pass one of --set, --file or --clear, not ${modes.join(" + ")}.`,
            "vibeflow agents brief --set \"<instructions>\"",
            opts.json,
          );
          return;
        }
        /** A refused write: loud, coded, and in the surface the caller asked for. */
        const refuse = (code: string, message: string, suggestion: string): void => {
          outputEnvelope({ ok: false, code, message, suggestion, json: opts.json });
          process.exitCode = ExitCode.GENERAL;
        };
        try {
          if (opts.clear === true) {
            const cleared = clearBoardBrief(projectDir);
            if (opts.json) {
              console.log(JSON.stringify({ brief: null, cleared }, null, 2));
            } else {
              console.log(
                cleared
                  ? "Cleared the board's brief — new sessions start with nothing injected."
                  : "This board has no brief to clear.",
              );
            }
            return;
          }
          if (opts.set !== undefined || opts.file !== undefined) {
            let text = opts.set ?? "";
            if (opts.file !== undefined) {
              try {
                text = readFileSync(opts.file, "utf8");
              } catch (err) {
                refuse(
                  "E_USAGE",
                  `Could not read ${opts.file}: ${(err as Error).message}`,
                  "Pass the instructions inline with --set, or a file this project can read.",
                );
                return;
              }
            }
            const brief = setBoardBrief(projectDir, text);
            if (opts.json) {
              console.log(JSON.stringify({ brief }, null, 2));
              return;
            }
            console.log(
              `Board brief set (${brief.text.length} chars, ${brief.text.split("\n").length} lines).`,
            );
            // The hint states the ONE fact a user must know: an agent only sees
            // it when it STARTS, because the brief is read, not sent.
            console.log(
              "  Injected once at session start: `vibeflow agents run --name <name>` prints it before the state line.",
            );
            return;
          }
          // No flag: SHOW. A board with no brief says so plainly — this is a
          // human asking, not a session start, so an answer is required here.
          const brief = readBoardBrief(projectDir);
          if (opts.json) {
            console.log(JSON.stringify({ brief }, null, 2));
            return;
          }
          if (brief === null) {
            console.log("No board brief on this board — new sessions inject nothing.");
            console.log(
              "  Author one:  vibeflow agents brief --set \"<what this board is, who the front door is, the conventions>\"",
            );
            return;
          }
          console.log(
            `Board brief (updated ${brief.updatedAt || "unknown"}, ${brief.text.split("\n").length} lines):`,
          );
          console.log("");
          console.log(brief.text);
        } catch (err) {
          if (err instanceof BoardBriefError && err.code === "BRIEF_EMPTY") {
            refuseAgentUsage(
              err.message,
              "vibeflow agents brief --clear   (or --set with the instructions to store)",
              opts.json,
            );
            return;
          }
          refuse(
            "AGENT_REGISTRY_UNREADABLE",
            err instanceof Error ? err.message : String(err),
            "Fix or remove the file — the registry is never silently replaced, because that would delete agents a human created.",
          );
        }
      },
    ),
  );

agentsCommand
  .command("chat")
  .description(
    "Attach this terminal to the board as a streaming agent: the board opens chat when a human clicks this agent, and each chat is a FRESH session (nothing runs until then, nothing is kept after)",
  )
  .option(
    "--stream",
    "Attach (this is the DEFAULT — the flag exists to re-enable after an opt-out, and to make the choice explicit in scripts)",
  )
  .option(
    "--no-stream",
    "Opt out: stop attaching this project's agent chat (persisted in .vibeflow/config.json; --stream re-enables)",
  )
  .option("--input <mode>", "on|off — 'off' declares a view-only agent that refuses typed input", "on")
  .option("--force", "attach even when a pi session already streams this project")
  .option("--local", "Talk to the local board (default when the project is local)")
  .option("--online", "Talk to the linked online board")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.chat",
      async (
        _handle,
        opts: {
          stream?: boolean;
          input?: string;
          local?: boolean;
          online?: boolean;
          force?: boolean;
          json?: boolean;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "agents chat" });
        // Same root resolution every other board-talking command uses; a
        // refusal here is the project-root refusal, verbatim.
        const root = resolveProjectRoot(undefined, { mode: "http" });
        if (!root.ok) {
          outputEnvelope({
            ok: false,
            code: root.code,
            message: root.message,
            suggestion: root.suggestion,
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }
        const projectDir = root.projectDir;
        // ON BY DEFAULT, opted out per project (owner decision 2026-12-07).
        const storedConfig = readConfig(projectDir);
        const enabled = resolveStreamEnabled({
          stored: storedConfig.stream,
          flag: opts.stream,
        });
        // Persist the choice whenever the flag was given, so "opt out" survives
        // the next run instead of needing the flag every time.
        const toPersist = nextStoredStream(opts.stream);
        // Compare against the RESOLVED value, not the raw field: the stored
        // shape may be `{ extension, input }`, and a boolean compare there is
        // always "different" (which rewrote the file on every run — and dropped
        // the `input` permission with it).
        if (toPersist !== undefined && toPersist !== enabled) {
          writeConfig(projectDir, {
            ...storedConfig,
            stream: persistStream(storedConfig.stream, toPersist),
          });
        }
        // ONE ATTACH PER PROJECT (decision D2): a pi session that streams itself
        // already serves this human's session; a second agent would point at a
        // session nobody is looking at. `--force` exists for the deliberate
        // case (a second terminal whose pi runs elsewhere).
        const extensionLock = opts.force === true ? null : readExtensionLock(projectDir);
        if (extensionLock !== null) {
          outputEnvelope({
            ok: false,
            code: "STREAM_EXTENSION_ATTACHED",
            message:
              `A pi session in this project is already streaming as ${extensionLock.agent || `pid ${extensionLock.pid}`}. ` +
              "Open its chat from the board's Team panel instead of attaching a second agent.",
            suggestion: "Use the Team panel's chat row, or pass --force to attach anyway.",
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        if (!enabled) {
          outputEnvelope({
            ok: false,
            code: "STREAM_OPTED_OUT",
            message: "Agent chat streaming is opted out for this project.",
            suggestion: "Run `vibeflow agents chat --stream` to attach again.",
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        const inputMode = opts.input === "off" ? "off" : "on";
        if (inputMode !== opts.input && opts.input !== undefined) {
          refuseNotificationsUsage(
            "--input takes 'on' or 'off'.",
            "vibeflow agents chat --stream --input off",
            opts.json,
          );
          return;
        }
        // BOTH BACKENDS share one contract; only the URL and the credential
        // differ (design decision of the streaming-chat feature, v0):
        //   local  ws://localhost:<port>/api/stream/agent        (localhost rule)
        //   hosted wss://<api>/api/v0/stream/agent               (PAT in hello)
        let url: string;
        let token: string;
        if (opts.online === true) {
          const access = await resolveOnlineAccess(projectDir);
          if (access === null) {
            outputEnvelope({
              ok: false,
              code: "STREAM_ONLINE_NOT_LINKED",
              message: "This project is not linked to an online board.",
              suggestion: "Run `vibeflow login` in this project, or use --local.",
              json: opts.json,
            });
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          url = `${getApiUrl().replace(/^http/, "ws")}/api/v0/stream/agent`;
          token = access.token;
        } else {
          url = `ws://localhost:${readConfig(projectDir).port}/api/stream/agent`;
          token = randomUUID();
        }
        // The agent's own name, so the row a human clicks matches the identity
        // this machine already reports elsewhere (never a fresh alias).
        // The agent identity's `id` is what the rest of the CLI stamps on
        // writes, so the row a human clicks carries the same name; a machine
        // with no identity reports a pid-derived one instead of inventing a
        // stable alias that would collide across projects.
        //
        // A NAME REGISTERS, AN ALIAS DOES NOT (ticket x03nmltjryq2sl5jlntv8mei).
        // `VIBEFLOW_ACTOR=ada` is a NAME a human chose, so attaching registers it
        // and the board lists it — that is the manual step this removes. The
        // DERIVED identity (`pi-1479`) names THIS PROCESS, not an agent: it dies
        // with the session and the next one is `pi-1500`, so a row for it would be
        // a row per session that nobody can ever chat to again. Attaching still
        // presents it (presence is a socket); it registers nothing.
        let agent = `cli-${String(process.pid)}`;
        let registerAs: string | null = null;
        try {
          const identity = resolveAgentIdentity();
          if (typeof identity.id === "string" && identity.id !== "") {
            agent = identity.id;
            registerAs = attachRegistrationName(identity);
          }
        } catch {
          /* keep the pid-derived name */
        }
        // WHAT HAPPENED TO THE REGISTRY, from the ONE shared rule, said once. The
        // attach FAILS when the board refused the row (rule 8): attaching anyway
        // would put a live agent on a board that does not list it.
        let registrationLine: string | null = null;
        if (registerAs !== null) {
          const registration = await registerAttach({
            projectDir,
            target: opts.online === true ? "online" : "local",
            name: registerAs,
            harnessVersion: resolveHarnessVersion(),
            log: (line) => process.stderr.write(`  ${line}\n`),
          });
          if (!registration.ok) {
            outputEnvelope({
              ok: false,
              code: registration.code,
              message: registration.message,
              suggestion: registration.suggestion,
              json: opts.json,
            });
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          agent = registration.registration.name;
          registrationLine = registration.registration.line;
        }
        // The per-agent model rides settings.model; absent means no `--model`
        // flag (the harness default), exactly the behaviour before this field.
        const chatRow = findAgentById(projectDir, agent) ?? findAgentByName(projectDir, agent);
        const chatModel = agentModelFromSettings(chatRow?.settings);
        const adapter = createStreamAdapter({
          url,
          token,
          agent,
          ...(chatModel !== null ? { model: chatModel } : {}),
          pid: process.pid,
          ...(inputMode === "off" ? { input: "off" as const } : {}),
          cwd: projectDir,
          // One command: attaching also holds the roster row, so a clickable
          // agent exists without a second `notifications --follow` process.
          follower: {
            projectDir,
            target: opts.online === true ? ("online" as const) : ("local" as const),
          },
          log: (line) => process.stderr.write(`  ${line}\n`),
          onFinished: (reason) => {
            process.stderr.write(`  stream closed (${reason})\n`);
            process.exit(0);
          },
        });

        try {
          await adapter.start();
        } catch (err) {
          outputEnvelope({
            ok: false,
            code: "STREAM_ATTACH_FAILED",
            message: err instanceof Error ? err.message : String(err),
            suggestion:
              "Is the board running? Start it with `vibeflow serve`, then re-run this command.",
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }

        outputEnvelope({
          ok: true,
          json: opts.json,
          payload: { agent, url, input: inputMode },
        });
        // The registration sentence LEADS and says ONE thing: `registered ada
        // (worker) — the board lists it now` or `attached as ada`. A session that
        // only presents an alias says that too (`attached as pi-1479`) — silence
        // there would read as "the board already knows me".
        process.stdout.write(
          `${registrationLine ?? `attached as ${agent}`} · waiting for a chat. Nothing runs until a human opens one.\n`,
        );
        // One honest line about attachability, per the ticket: a user must never
        // be surprised that the board can type into their agent.
        if (inputMode === "on") {
          process.stderr.write(
            "  board members can type into this session while a chat is open (--input off to disable)\n",
          );
        }
        const shutdown = () => {
          adapter.stop();
          process.exit(0);
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      },
    ),
  );

agentsCommand
  .command("run")
  .description(
    "Start this terminal as a board agent and forget it: present the agent, hold the chat attach, print ONE line, and exit cleanly on Ctrl-C or SIGTERM",
  )
  .option(
    "--name <name>",
    "The agent to present — registers the row on this board when the name is new",
  )
  .option(
    "--role <role>",
    "orchestrator | worker — used only when --name registers a NEW row (default worker)",
  )
  .option(
    "--input <mode>",
    "on|off — typed input from the board into this session (default: this project's stream.input, which is off)",
  )
  .option("--force", "Attach even when this project is already attached")
  .option(
    "--board <id|dir>",
    "Which board to present on: a board id ASSERTING this project's link, or a project directory to run against instead (a project pointer, never a global selector)",
  )
  .option("--local", "Talk to the local board (default when the project is local)")
  .option("--online", "Talk to the linked online board")
  .option(
    "--worktree",
    "Give this agent its OWN git worktree before attaching: `.vibeflow/worktrees/<agent>` on branch `agent/<agent>` (workflow §12.1 stage 6). Requires --name. Idempotent — a returning agent finds its tree and its uncommitted work intact — and it refuses by name when that path belongs to ANOTHER agent rather than letting two agents share one tree. The path is printed so the worker can `cd` into it",
  )
  .option(
    "--worktree-clean",
    "Remove this agent's worktree (requires --name) and stop there: no attach. Refuses a tree with uncommitted changes and names --force as the deliberate override; the BRANCH is always left behind for review. Never silently deletes work",
  )
  .option("--quiet", "Print nothing on stdout — the attach still happens")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.run",
      async (
        _handle,
        opts: {
          name?: string;
          role?: string;
          input?: string;
          force?: boolean;
          board?: string;
          local?: boolean;
          online?: boolean;
          worktree?: boolean;
          worktreeClean?: boolean;
          quiet?: boolean;
          json?: boolean;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "agents run" });
        // Same root resolution every other board-talking command uses; a
        // refusal here is the project-root refusal, verbatim.
        const root = resolveProjectRoot(undefined, { mode: "http" });
        if (!root.ok) {
          outputEnvelope({
            ok: false,
            code: root.code,
            message: root.message,
            suggestion: root.suggestion,
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }
        const projectDir = root.projectDir;
        // P4-2: `--board` is a PROJECT POINTER. With no flag this reads the
        // pointer of the root we just validated (the behaviour P4-1 shipped);
        // with a flag it either CONFIRMS that link or re-roots the whole command
        // onto another project. It never adopts a foreign board id, because a
        // command that silently walks into another board is the bug.
        const target = resolveBoardPointer({ flag: opts.board, cwd: projectDir });
        if (!target.ok) {
          outputEnvelope({
            ok: false,
            code: target.code,
            message: target.message,
            suggestion: target.suggestion,
            json: opts.json,
          });
          process.exitCode = ExitCode.USAGE;
          return;
        }
        const boardProjectDir = target.projectDir;
        if (target.source === "flag-path") {
          // Say WHICH project (and board) the attach moved to — the statement
          // that makes a re-root explicit instead of a surprise.
          process.stderr.write(`  board: ${target.line}\n`);
        }
        if (opts.local === true && opts.online === true) {
          refuseAgentUsage(
            "Pass either --local or --online, not both.",
            "vibeflow agents run --name Ana",
            opts.json,
          );
          return;
        }
        const role = opts.role?.trim();
        if (role !== undefined && role !== "worker" && role !== "orchestrator") {
          refuseAgentUsage(
            `--role must be orchestrator or worker, not "${role}".`,
            "vibeflow agents run --name Ana --role orchestrator",
            opts.json,
          );
          return;
        }
        const inputFlag = opts.input?.trim();
        if (inputFlag !== undefined && inputFlag !== "on" && inputFlag !== "off") {
          refuseAgentUsage(
            "--input takes 'on' or 'off'.",
            "vibeflow agents run --name Ana --input off",
            opts.json,
          );
          return;
        }
        // ── --worktree / --worktree-clean (workflow §12.1 stage 6) ──────
        // Two agents in one checkout overwrite each other's files — the
        // documented failure §12.2 names. A worktree per agent is the cheap
        // prevention, and it is named after the agent, so it needs a name: a
        // worktree per `cli-<pid>` would be a directory per process, which is
        // litter, not isolation.
        if ((opts.worktree === true || opts.worktreeClean === true) && !opts.name?.trim()) {
          refuseAgentUsage(
            "--worktree needs --name: the worktree and its branch are named after the agent.",
            "vibeflow agents run --name Ana --worktree",
            opts.json,
          );
          return;
        }
        if (opts.worktree === true && opts.worktreeClean === true) {
          refuseAgentUsage(
            "Pass either --worktree or --worktree-clean, not both.",
            "vibeflow agents run --name Ana --worktree",
            opts.json,
          );
          return;
        }
        if (opts.worktreeClean === true) {
          // A standalone act: no board is read, no socket is opened, nothing is
          // attached. The removal is what was asked for.
          const cleaned = removeAgentWorktree(
            {},
            {
              projectDir: boardProjectDir,
              agent: opts.name!.trim(),
              ...(opts.force === true ? { force: true } : {}),
            },
          );
          if (!cleaned.ok) {
            outputEnvelope({
              ok: false,
              code: cleaned.code,
              message: cleaned.message,
              suggestion: cleaned.suggestion,
              json: opts.json,
            });
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          if (opts.json === true) {
            outputEnvelope({
              ok: true,
              json: true,
              payload: {
                agent: opts.name!.trim(),
                worktree: {
                  path: cleaned.path,
                  branch: cleaned.branch,
                  removed: true,
                  dirtyFiles: cleaned.dirtyFiles,
                },
              },
            });
          } else if (opts.quiet !== true) {
            process.stdout.write(
              `${cleaned.path} removed · branch ${cleaned.branch} kept for review\n`,
            );
          }
          return;
        }
        // The tree is created BEFORE the socket, and before the streaming
        // opt-out is even read: a worktree is about isolation, not about
        // attaching, so a board that is not listening (or a project that
        // streamed once and opted out) must not leave the agent treeless.
        let worktree: WorktreeReady | null = null;
        if (opts.worktree === true) {
          const ensured = ensureAgentWorktree(
            {},
            { projectDir: boardProjectDir, agent: opts.name!.trim() },
          );
          if (!ensured.ok) {
            outputEnvelope({
              ok: false,
              code: ensured.code,
              message: ensured.message,
              suggestion: ensured.suggestion,
              json: opts.json,
            });
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          worktree = ensured;
          if (opts.quiet !== true && opts.json !== true) {
            process.stdout.write(`${worktreeLine(ensured, boardProjectDir)}\n`);
          }
        }
        // Everything below that says "this project" means the project the
        // pointer RESOLVED (same directory unless --board named one), so the
        // config, the credential and the registry all come from one place.
        const config = readConfig(boardProjectDir);
        // The project's opt-out is the SAME switch `agents chat` obeys — one
        // setting, one meaning. `run` has no --no-stream of its own: opting out
        // is a project decision, not a per-invocation accident.
        if (!resolveStreamEnabled({ stored: config.stream, flag: undefined })) {
          outputEnvelope({
            ok: false,
            code: "STREAM_OPTED_OUT",
            message: "Agent chat streaming is opted out for this project.",
            suggestion:
              "Run `vibeflow agents chat --stream` once to attach again, then `vibeflow agents run`.",
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        // BOTH BACKENDS share one contract; only the URL and the credential
        // differ (v0):
        //   local  ws://localhost:<port>/api/stream/agent        (localhost rule)
        //   hosted wss://<api>/api/v0/stream/agent               (PAT in hello)
        let url: string;
        let token: string;
        if (opts.online === true) {
          const access = await resolveOnlineAccess(boardProjectDir);
          if (access === null) {
            outputEnvelope({
              ok: false,
              code: "STREAM_ONLINE_NOT_LINKED",
              message: "This project is not linked to an online board.",
              suggestion: "Run `vibeflow login` in this project, or use --local.",
              json: opts.json,
            });
            process.exitCode = ExitCode.GENERAL;
            return;
          }
          url = `${getApiUrl().replace(/^http/, "ws")}/api/v0/stream/agent`;
          token = access.token;
        } else {
          url = `ws://localhost:${config.port}/api/stream/agent`;
          token = randomUUID();
        }
        // The name to present: `--name` registers/presents a registry row; with
        // no name, the machine's own identity (never an invented stable alias).
        let identityName = `cli-${String(process.pid)}`;
        try {
          const identity = resolveAgentIdentity();
          if (typeof identity.id === "string" && identity.id !== "") {
            identityName = identity.id;
          }
        } catch {
          /* keep the pid-derived name */
        }
        const started = await startAgentRun({
          projectDir: boardProjectDir,
          ...(opts.name !== undefined ? { name: opts.name } : {}),
          ...(role !== undefined ? { role: role as "worker" | "orchestrator" } : {}),
          // P4-3: measure the harness ONCE per run and hand it to the row. The
          // probe degrades to null (row reads `unknown`), never to a guess and
          // never to a refusal — an attach must not depend on `pi --version`.
          harnessVersion: resolveHarnessVersion(),
          url,
          token,
          target: opts.online === true ? "online" : "local",
          input: resolveRunInputMode({
            ...(inputFlag !== undefined ? { flag: inputFlag as "on" | "off" } : {}),
            stored: config.stream,
          }),
          ...(opts.force === true ? { force: true } : {}),
          // `--json` carries the line in the payload instead of printing it, so
          // stdout stays ONE document; `--quiet` prints nothing at all.
          announce: opts.quiet !== true && opts.json !== true,
          identityName,
          log: (line) => process.stderr.write(`  ${line}\n`),
          onFinished: (reason) => {
            process.stderr.write(`  stream closed (${reason})\n`);
            process.exit(0);
          },
        });
        if (!started.ok) {
          outputEnvelope({
            ok: false,
            code: started.code,
            message: started.message,
            suggestion: started.suggestion,
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        if (opts.json === true) {
          outputEnvelope({
            ok: true,
            json: true,
            payload: {
              agent: started.agent,
              registered: started.registered,
              role: started.role,
              harnessVersion: started.harnessVersion,
              board: { id: target.boardId, projectDir: target.projectDir, source: target.source },
              input: started.input,
              target: started.target,
              line: started.line,
              ...(worktree === null
                ? {}
                : {
                    worktree: {
                      path: worktree.path,
                      branch: worktree.branch,
                      created: worktree.created,
                      dirtyFiles: worktree.dirtyFiles,
                    },
                  }),
            },
          });
        }
        // CLEAN EXIT — the whole point of the command. Both signals run ONE
        // idempotent teardown (socket closed, our lock released) and exit 0, so
        // a forgotten agent never leaves an orphaned socket or a stale lock for
        // the next start to refuse.
        const shutdown = (): void => {
          started.stop();
          process.exit(0);
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      },
    ),
  );

agentsCommand
  .command("status")
  .description(
    "Set (or --clear) the free-text status published for this agent's live follower on the subscribers roster — in-memory only, never persisted, dies with the follower's heartbeat TTL. No board view renders it since the header's Watching popover was removed (ticket g0m65q4f79wpmvoj9dbooyte)",
  )
  .argument("[text]", "the status text (trimmed; truncated to 140 chars)")
  .option("--clear", "Remove the status this agent set earlier")
  .option("--local", "Talk to the local board")
  .option("--online", "Talk to the linked online board")
  .option("--json", "Emit machine-readable JSON instead of the human summary")
  .action(
    toolAction(
      "agents.status",
      async (
        _handle,
        text: string | undefined,
        opts: {
          clear?: boolean;
          local?: boolean;
          online?: boolean;
          json?: boolean;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "agents status" });
        await flushTelemetry();
        const projectDir = resolve(".");
        if (opts.local === true && opts.online === true) {
          refuseNotificationsUsage(
            "Pass either --local or --online, not both.",
            "Omit both to let the project's own connection decide: vibeflow agents status \"fixing the port resolver\"",
            opts.json,
          );
          return;
        }
        const trimmed = text?.trim();
        const newText: string | null =
          opts.clear === true ? null : (trimmed ?? null);
        if (newText === null && opts.clear !== true) {
          refuseNotificationsUsage(
            "agents status needs <text> or --clear.",
            "vibeflow agents status \"reproduced the port bug, writing the fix now\"  ·  vibeflow agents status --clear",
            opts.json,
          );
          return;
        }
        if (opts.clear === true && text !== undefined) {
          refuseNotificationsUsage(
            "Pass either <text> or --clear, not both.",
            "--clear removes the status; without it the text sets a new one.",
            opts.json,
          );
          return;
        }
        const requested: NotificationTarget | undefined =
          opts.local === true
            ? "local"
            : opts.online === true
              ? "online"
              : undefined;
        const target: NotificationTarget =
          requested ??
          ((await resolveOnlineAccess(projectDir)) === null
            ? "local"
            : "online");
        const mode = target === "online" ? ("saas" as const) : ("local" as const);
        // The follower's row is keyed by the SAME identity derivation the
        // follower used (createSubscriberIdentity), so this command finds its
        // own agent's row without any shared state file.
        const subscriberId = createSubscriberIdentity().subscriberId;

        // E_USAGE pre-check: no live row for THIS follower ⇒ refuse before any
        // POST (exit 2, nothing posted). The server's 409 NO_LIVE_AGENT below
        // stays the authority if the row dies between check and write
        // (ticket w7knq2anvb14axzpea5k7qwv).
        const roster = await fetchNotificationSubscribers(projectDir, target);
        if (!roster.ok) {
          outputEnvelope({
            ok: false,
            code: "NOTIFICATIONS_FETCH_FAILED",
            message: roster.message,
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        if (
          !roster.subscribers.some((row) => row.subscriberId === subscriberId)
        ) {
          refuseNotificationsUsage(
            "No live follower for this agent — nothing was posted.",
            "Start one first — vibeflow notifications --follow holds the row with its heartbeat — then re-run agents status.",
            opts.json,
          );
          return;
        }

        const status: SubscriberStatus | null =
          newText === null ? null : { text: newText, at: Date.now() };
        const result = await postSubscriberStatus(
          projectDir,
          target,
          subscriberId,
          status,
        );
        if (!result.ok) {
          outputEnvelope({
            ok: false,
            code: result.code ?? "SUBSCRIBER_STATUS_FAILED",
            message: result.message,
            ...(result.code === "NO_LIVE_AGENT"
              ? {
                  suggestion:
                    "The follower's heartbeat TTL expired — check that vibeflow notifications --follow is still running.",
                }
              : {}),
            json: opts.json,
          });
          process.exitCode = ExitCode.GENERAL;
          return;
        }
        if (opts.json === true) {
          outputEnvelope({
            ok: true,
            json: true,
            payload: { subscriberId, status },
          });
        } else if (status === null) {
          console.log(chalk.green("✓ status cleared"));
        } else {
          console.log(chalk.green(`✓ status set: “${status.text}”`));
        }
        return { projectDir, mode, json: opts.json };
      },
    ),
  );

/**
 * `vibeflow setup` usage refusal: stdout stays clean for machines (the
 * `{ok:false,error:{…}}` envelope goes to stderr) and the exit code is USAGE,
 * exactly like the other pre-flight refusals in this file.
 */
function refuseSetupUsage(
  message: string,
  suggestion: string,
  json: boolean | undefined,
): void {
  outputEnvelope({ ok: false, code: "E_USAGE", message, suggestion, json });
  process.exitCode = ExitCode.USAGE;
}

/**
 * Agent integration setup (ticket 6b437690, parent 4e4feca1). Every fact about
 * a target — where it installs, how it is detected, whether it is stale — comes
 * from `core/setup/targets.ts`; this renderer only picks the surface.
 *
 * `--check` is a QUERY, not a refusal: its answer rides the same document with
 * `ok` mirroring the exit code (1 = not installed or drifted), so a script can
 * read the verdict and the evidence from one JSON object on stdout.
 */
program
  .command("setup")
  .description(
    "Install this CLI's integration for an agent (pi is ready; claude and codex are planned)",
  )
  .argument("[target]", "Agent to set up: pi | claude | codex (omit to list them)")
  .option(
    "--project",
    "Install into this project's .pi/extensions instead of the global home directory",
  )
  .option("--force", "Overwrite an existing extension file")
  .option(
    "--check",
    "Report whether the installed integration matches this CLI version (exit 1 when it does not)",
  )
  .option("--dry-run", "Report what would be written and write nothing")
  .option("--uninstall", "Remove the installed integration for this target")
  .option("--json", "Emit the result as JSON on stdout")
  .action(
    toolAction(
      "setup",
      async (
        handle,
        targetId: string | undefined,
        opts: {
          project?: boolean;
          force?: boolean;
          check?: boolean;
          dryRun?: boolean;
          uninstall?: boolean;
          json?: boolean;
        },
      ) => {
        capture("command_run", { surface: "cli", command: "setup" });
        await flushTelemetry();
        const projectDir = resolve(".");
        handle.target = { projectDir, mode: "local" };
        const outcome = {
          projectDir,
          mode: "local" as const,
          ...(opts.dryRun === true ? { dryRun: true } : {}),
          json: opts.json,
        };
        const home = homedir();
        const scope = {
          home,
          projectDir,
          // The follower must read the BOARD, not the directory the install
          // happened to run in: from a package folder the hosted feed answers
          // 403 and the extension restarts forever (jnvy30lo180ttvxklp0m9vai).
          boardProject: findProjectDir(process.cwd()),
          project: opts.project === true,
        };
        const targets = getTargets();

        // Bare `setup`: the inventory. Nothing is written, so nothing is
        // installed or refreshed by looking.
        if (targetId === undefined) {
          const rows = targets.map((target) => {
            const detected = target.detect(home);
            const state = target.status(scope);
            return {
              target: target.id,
              title: target.title,
              support: target.support,
              detected,
              installed: state.installed,
              version: state.version ?? null,
              drift: state.drift === true,
              path: state.path ?? null,
            };
          });
          if (opts.json === true) {
            process.stdout.write(
              JSON.stringify({ ok: true, targets: rows }, null, 2) + "\n",
            );
          } else {
            console.log();
            console.log(
              chalk.bold(
                `  ${"id".padEnd(8)}${"detected".padEnd(10)}${"installed".padEnd(11)}${"version".padEnd(10)}support`,
              ),
            );
            for (const row of rows) {
              const stale = row.drift ? " (drift)" : "";
              console.log(
                `  ${row.target.padEnd(8)}${(row.detected.present ? "yes" : "no").padEnd(10)}` +
                  `${(row.installed ? "yes" : "no").padEnd(11)}` +
                  `${(row.version ?? "-").padEnd(10)}${row.support}${chalk.yellow(stale)}`,
              );
            }
            console.log();
            console.log(
              chalk.dim("  Install: ") +
                chalk.cyan(`vibeflow setup pi`) +
                chalk.dim(
                  "   ·   scope: --project   ·   refresh: --force   ·   verify: --check",
                ),
            );
            console.log();
          }
          return outcome;
        }

        const target = findTarget(targetId);
        if (target === undefined) {
          refuseSetupUsage(
            `Unknown setup target: "${targetId}"`,
            `Pick one of: ${targets.map((t) => t.id).join(", ")} — run \`vibeflow setup\` to list them`,
            opts.json,
          );
          return outcome;
        }
        const detected = target.detect(home);

        // Uninstall: the only way to stop an agent integration was deleting a
        // file from a dot-directory nobody remembers. Idempotent, and it says
        // what it did (a missing file is not an error).
        if (opts.uninstall === true) {
          const state = target.status(scope);
          if (state.installed !== true || state.path === undefined) {
            if (opts.json === true) {
              process.stdout.write(
                JSON.stringify(
                  { ok: true, target: target.id, removed: false, path: null },
                  null,
                  2,
                ) + "\n",
              );
            } else {
              console.log(
                chalk.dim(`  ${target.id}: nothing installed — nothing to remove`),
              );
            }
            return outcome;
          }
          const removals = [state.path, ...(state.extraPaths ?? [])].filter(
            (p): p is string => typeof p === "string",
          );
          if (opts.dryRun !== true) {
            // `extraPaths` now includes the role-skills DIRECTORY, so the
            // removal must be recursive — a flat rmSync throws on a directory
            // and would leave the skills behind after "uninstall".
            for (const p of removals) rmSync(p, { force: true, recursive: true });
          }
          if (opts.json === true) {
            process.stdout.write(
              JSON.stringify(
                {
                  ok: true,
                  target: target.id,
                  removed: opts.dryRun !== true,
                  path: state.path,
                  paths: removals,
                  ...(opts.dryRun === true ? { dryRun: true } : {}),
                },
                null,
                2,
              ) + "\n",
            );
          } else {
            console.log(
              chalk.green(
                `\u2713 ${target.id} integration ${opts.dryRun === true ? "would be" : ""} removed`,
              ) + chalk.dim(` (${removals.join(", ")})`),
            );
          }
          return outcome;
        }

        if (opts.check === true) {
          if (target.support === "planned") {
            const doc = {
              ok: true,
              target: target.id,
              detected,
              support: target.support,
              installed: false,
              version: null,
              drift: false,
              path: null,
              actions: [] as string[],
            };
            if (opts.json === true) {
              process.stdout.write(JSON.stringify(doc, null, 2) + "\n");
            } else {
              console.log(chalk.dim("●") + `  ${plannedMessage(target.title)}`);
            }
            return outcome;
          }
          const state = target.status(scope);
          const upToDate = state.installed && state.drift !== true;
          const doc = {
            ok: upToDate,
            target: target.id,
            detected,
            support: target.support,
            installed: state.installed,
            version: state.version ?? null,
            drift: state.drift === true,
            ...(state.driftReasons !== undefined ? { driftReasons: state.driftReasons } : {}),
            path: state.path ?? null,
            actions: [] as string[],
          };
          if (opts.json === true) {
            process.stdout.write(JSON.stringify(doc, null, 2) + "\n");
          } else if (!state.installed) {
            console.log(
              chalk.red(`✗ ${target.title} extension is not installed`) +
                chalk.dim(" — run ") +
                chalk.cyan(`vibeflow setup ${target.id}`),
            );
          } else if (state.drift === true) {
            // Name the cause. Printing the version twice ("is 0.29.0, this CLI is
            // 0.29.0 — run --force") told the reader nothing and was wrong
            // whenever a missing role skill, not a stale file, caused the drift.
            const reasons = state.driftReasons ?? [];
            console.log(
              chalk.red(`✗ ${target.title} integration needs attention`) +
                (reasons.length > 0 ? chalk.dim(` — ${reasons.join("; ")}`) : ""),
            );
            console.log(chalk.dim("  run ") + chalk.cyan(`vibeflow setup ${target.id} --force`));
          } else {
            console.log(
              chalk.green(`✓ ${target.title} extension ${state.version} is up to date`) +
                chalk.dim(` (${state.path})`),
            );
          }
          if (!upToDate) process.exitCode = ExitCode.GENERAL;
          return outcome;
        }

        const result = target.install({
          home,
          projectDir,
          project: scope.project,
          force: opts.force === true,
          dryRun: opts.dryRun === true,
          version: CLI_VERSION,
        });
        // The document reports what is on disk NOW: a dry run installs
        // nothing, so it can never claim the file is there.
        const after = target.status(scope);
        const actions =
          result.wrote && result.path !== undefined
            ? [`wrote ${result.path}`]
            : opts.dryRun === true && result.path !== undefined
              ? [`would write ${result.path}`]
              : [];
        const doc = {
          ok: result.ok,
          target: result.target,
          detected,
          support: target.support,
          installed: after.installed,
          version: after.version ?? null,
          drift: after.drift === true,
          path: result.path ?? after.path ?? null,
          actions,
          ...(result.wrote ? { restart: "run /reload in pi" } : {}),
        };
        if (opts.json === true) {
          process.stdout.write(JSON.stringify(doc, null, 2) + "\n");
        } else {
          const icon = result.ok
            ? result.wrote
              ? chalk.green("✓")
              : chalk.dim("●")
            : chalk.red("✗");
          console.log(`${icon}  ${result.message}`);
          if (detected.present) {
            console.log(chalk.dim(`  detected: ${detected.evidence}`));
          }
          if (doc.restart !== undefined) {
            console.log(chalk.dim("restart: ") + "run /reload in pi");
          }
        }
        if (!result.ok) process.exitCode = ExitCode.GENERAL;
        return outcome;
      },
    ),
  );

program
  .command("changelog")
  .description("Show the changelog — latest version by default")
  .option("--all", "Show the full changelog for every version")
  .action(
    toolAction("changelog", async (handle, opts: { all?: boolean }) => {
      capture("command_run", { surface: "cli", command: "changelog" });
      await flushTelemetry();
      handle.target = { projectDir: resolve("."), mode: "local" };
    // Content selection runs in the shared `getChangelog` operation
    // (core/operations/auxiliary.ts); this renderer only prints.
    const changelogOpCtx: OperationContext = {
      projectDir: resolve("."),
      mode: "local",
      hookScope: handle.scope,
    };
    const changelogResult = await operations.getChangelog(changelogOpCtx, {
      ...(opts.all === true ? { all: true as const } : {}),
    });
    const { text, empty, all } = changelogResult.data;
    if (empty) {
      console.log(chalk.dim("  No changelog found for this installation."));
      return { projectDir: resolve("."), mode: "local" as const };
    }
    console.log();
    console.log(text);
    console.log();
    if (!all) {
      console.log(
        chalk.dim("  Run ") +
          chalk.cyan("vibeflow changelog --all") +
          chalk.dim(" to see every release."),
      );
      console.log();
    }
    return { projectDir: resolve("."), mode: "local" as const };
    }),
  );

program
  .command("openapi")
  .description("Print the bundled OpenAPI spec to stdout (no server needed)")
  .option("--yaml", "Emit the YAML form instead of JSON")
  .action(
    toolAction("openapi", async (handle, opts: { yaml?: boolean }) => {
      capture("command_run", { surface: "cli", command: "openapi" });
      await flushTelemetry();
      handle.target = { projectDir: resolve("."), mode: "local" };
    // Spec selection runs in the shared `getOpenApiDocument` operation
    // (core/operations/auxiliary.ts); the EPIPE-quiet stdout write below is
    // transport plumbing that stays in the renderer.
    const openapiOpCtx: OperationContext = {
      projectDir: resolve("."),
      mode: "local",
      hookScope: handle.scope,
    };
    const openapiResult = await operations.getOpenApiDocument(openapiOpCtx, {
      ...(opts.yaml === true ? { yaml: true as const } : {}),
    });
    process.stdout.write(openapiResult.data.content, (err) => {
      if (err === undefined || err === null) return;
      if ((err as NodeJS.ErrnoException).code === "EPIPE") process.exit(0);
      else throw err;
    });
    return { projectDir: resolve("."), mode: "local" as const };
    }),
  );

  return program;
}

// `programArgv` is process.argv with the `tasks --commit` pathspec removed (see
// splitCommitPathspec): commander cannot receive it, so it arrives via the
// module-level `commitPathspec` instead.
//
// Entry guard: importing this module for introspection must not execute the
// CLI. Tests set VIBEFLOW_CLI_SKIP_PARSE=1 / VIBEFLOW_CLI_SKIP_REFRESH=1, then
// dynamically import, to obtain the commander tree without running a command
// or touching the network.
if (process.env.VIBEFLOW_CLI_SKIP_PARSE !== "1") {
  createProgram().parse(programArgv);
}
