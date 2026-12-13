/**
 * Portable record operations (ticket 3d613068).
 *
 * The local MCP task operations, migrated onto the async `TaskStore` ports:
 * every store access is an awaited port call resolved through the operation
 * context (`resolveOperationPorts`), never a direct `core/tasks.js` import.
 * The underlying storage functions stay synchronous — the local adapter
 * wraps them — so this migration changes HOW the operations wait, not what
 * the store does.
 *
 * Wire behaviour is unchanged: identical CLI output, identical MCP tool
 * responses, identical error codes. `core/operations.ts` re-exports this
 * module's functions unchanged, so the P0 registry callable bindings hold.
 */
import type {
  Task,
  TaskComment,
  TaskLink,
} from "../types.js";
import type { TaskStatus } from "../types.js";
import type { TaskListResult } from "../task-listing.js";
import type {
  OperationContext,
  OperationResult,
} from "../operations.js";
import { isDryRun } from "../operations.js";
import { resolveTaskOrRefusal } from "./resolution.js";
import { attentionClaimAlert } from "../attention.js";
import {
  IDENTITY_NOTICE_CODE,
  resolveBoardActor,
  type BoardActor,
} from "../agent-identity.js";
import { agentNameKey } from "@vibeflow-tools/shared";
import { localTaskStore } from "../task-store.js";
import { isRemoteReadError } from "../remote-task-store.js";
import {
  createHookScope,
  emitAfterHook,
  emitBeforeHook,
  beforeGateRefusal,
  emitReadHook,
} from "../hooks/emit.js";
import { defaultToolForActivity } from "../hooks/tools.js";
import {
  resolveClaimPorts,
  resolveReadPorts,
  resolveWritePorts,
} from "../operation-context.js";

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Field selection for single-task results (parity with list_tasks/get_task
 * and the CLI --fields flag): keep only the named top-level fields so a
 * status flip need not cost a full ticket dump. Empty/absent returns the
 * task unchanged.
 */
export function pickTaskFields(task: Task, fields: string[] | undefined): Task {
  if (!fields || fields.length === 0) return task;
  const fieldSet = new Set(fields);
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(task)) {
    if (fieldSet.has(key)) {
      // SAFETY: Task is a plain JSON object; runtime keys match the type's properties
      picked[key] = (task as unknown as Record<string, unknown>)[key];
    }
  }
  // SAFETY: picked contains a subset of Task's keys; partial Task is still structurally valid for JSON serialization
  return picked as unknown as Task;
}

// Re-exported input schemas live in core/operations.ts (the canonical home
// is `@vibeflow-tools/api-core`); this module imports the types from there.
import type {
  ClaimNextTaskInputType,
  CreateTaskInputType,
  GetTaskInputType,
  ListTasksInputType,
  UpdateTaskInputType,
} from "@vibeflow-tools/api-core";
import type { TaskStore } from "../task-store.js";

/**
 * CLI-only internal report input (ticket efcd6992, P4 step 5). NOT part of
 * the MCP schema: MCP attaches its .md via attach_file first and never
 * sends this. The CLI translates --report-file into it AFTER its own
 * read-only file validation (exists, .md) — the bytes travel with the call
 * so the operation validates content-free metadata only and never re-reads
 * the source. The source file is consumed (deleted) solely here, and only
 * after the submission effects below are confirmed.
 */
export interface UpdateTaskReport {
  /** Original filename: satisfies gate 5 and names the attachment. */
  filename: string;
  /** Raw bytes, validated read-only before any gate runs. */
  bytes: Uint8Array;
  /** Absolute source path, deleted only after confirmed submission. */
  sourcePath: string;
}

/**
 * The update operation's internal input: the MCP schema plus the CLI-only
 * report. The manifest keeps passing bare schema output — the extension is
 * optional, so no MCP call site changes.
 */
export type UpdateTaskOperationInput = UpdateTaskInputType & {
  report?: UpdateTaskReport;
};

/**
 * Report attachment behind the update operation (ticket efcd6992, P4 step
 * 5). Local mode writes through the write store's file capability; remote
 * mode POSTs the client's multipart route directly. The standalone file
 * capability stays local-only (P5) — this helper is the report lifecycle's
 * own path, reachable solely through the internal `report` input above,
 * never through `attachFile`. One request, awaited, never retried.
 */
async function attachReportFile(
  ctx: OperationContext,
  store: TaskStore,
  taskId: string,
  filename: string,
  bytes: Uint8Array,
): Promise<void> {
  if (ctx.mode === "saas" && !ctx.store) {
    const { uploadSaasFile } = await import("../../saas/client.js");
    const { toRemoteWriteRefusal } = await import(
      "../remote-task-store.js"
    );
    const uploaded = await uploadSaasFile(
      taskId,
      filename,
      bytes,
      ctx.projectDir,
      ctx.boardId,
    );
    if (!uploaded.ok) {
      throw toRemoteWriteRefusal(
        uploaded.error,
        "The report was NOT attached — fix what the message names and resend the edit with --report-file.",
      );
    }
    return;
  }
  await store.saveFile(
    ctx.projectDir,
    taskId,
    filename,
    Buffer.from(bytes),
  );
}

/**
 * The report partial: the attachment persisted but the transition write
 * after it did not confirm. The task update is unconfirmed (it may or may
 * not have applied — never claim either), the report IS attached, and the
 * source file was kept, so the remedy resends the edit WITHOUT
 * --report-file (gate 5 is already satisfied by the attached report).
 * Non-retryable: resending the whole update blindly could re-apply a
 * transition that already landed.
 */
function partialReportRefusal(
  report: UpdateTaskReport,
  taskId: string,
  err: unknown,
): { ok: false; error: { code: string; message: string; suggestion: string; retryable: false } } {
  return {
    ok: false,
    error: {
      code: "E_REPORT_PARTIAL",
      message: `Report "${report.filename}" was attached, but the task update did not confirm: ${err instanceof Error ? err.message : "write failed"}.`,
      suggestion: `Re-read the task with get_task: if the status moved, only a follow-up is missing (record it with add_comment); if not, resend the edit WITHOUT --report-file for task ${taskId} — the report is already attached. The source file was kept.`,
      retryable: false,
    },
  };
}

// ── Operations ─────────────────────────────────────────────────────────────


/**
 * Attach the null-activity read narration to a read result (ADR-0007
 * §5.2): the READ record (get/show) rides `task`, listings ride
 * `activityObject: {count}`. Instructions surface through the existing
 * result plumbing (`--json` envelope / MCP `successPayload` / dim
 * stderr) with no renderer changes.
 */
async function withReadInstructions<T>(
  result: import("../operations.js").OperationResult<T>,
  ctx: import("../operations.js").OperationContext,
  extra: { task?: import("../hooks/envelope.js").HookTaskSnapshot; activityObject?: unknown },
): Promise<import("../operations.js").OperationResult<T>> {
  if (!result.ok) return result;
  const readInstructions = await emitReadHook(ctx, ctx.hookScope, "tasks", extra);
  if (readInstructions.length === 0) return result;
  return { ...result, instructions: [...(result.instructions ?? []), ...readInstructions] };
}

/**
 * Resolve the `assignee` / `mine` pair into ONE assignee filter — or a refusal.
 *
 * WHAT/WHY (ticket yvoyu610qga983be03cc7uoy):
 * - `mine` is SUGAR, never a second filter: it resolves to the caller's BOARD
 *   identity — `$VIBEFLOW_ACTOR`, or this project's LIVE ATTACH when that is
 *   unset (`resolveBoardActor`, ticket prrdscuqf4cr1rgwao81lc6b) — the same
 *   identity `claim_next_task` claims with. It is deliberately NOT the echo
 *   identity `pi-<pid>`: that names no ticket on any board, so `mine` would
 *   always answer "nothing", which reads as "you have no work" rather than
 *   "you asked the wrong question".
 * - With NO identity at all it REFUSES (MINE_REQUIRES_ACTOR). Falling
 *   through to "no filter" is the tempting alternative and it is the wrong
 *   one: `mine` would then return the WHOLE BOARD, and a caller that asked
 *   "what is mine" cannot tell that answer from the truth.
 * - `mine` + a DIFFERENT `assignee` is refused (MINE_ASSIGNEE_CONFLICT)
 *   rather than silently letting one win: they are two names for the same
 *   field, and "which one did it use" is exactly the confusion that makes an
 *   empty result untrustworthy. The same name in two spellings (`Bo` / `bo`)
 *   agrees, because the registry's own key (`agentNameKey`) says it is one
 *   agent.
 * - A blank `assignee` is no filter, the rule `user` already follows.
 */
export function resolveAssigneeFilter(
  input: {
    assignee?: string;
    mine?: boolean;
  },
  opts: { projectDir?: string } = {},
):
  | { ok: true; assignee: string | undefined; actor?: BoardActor }
  | { ok: false; error: { code: string; message: string; suggestion: string } } {
  const explicit =
    input.assignee !== undefined && input.assignee.trim() !== ""
      ? input.assignee.trim()
      : undefined;
  if (input.mine !== true) return { ok: true, assignee: explicit };
  const actor = resolveBoardActor(process.env, opts);
  const me = actor?.name;
  if (me === undefined) {
    return {
      ok: false,
      error: {
        code: "MINE_REQUIRES_ACTOR",
        message:
          "Cannot list \"mine\": VIBEFLOW_ACTOR is not set, so this process has no board identity.",
        suggestion:
          "Export VIBEFLOW_ACTOR=<your agent name> (the name the board knows you by — the same one claim_next_task uses), or pass an explicit assignee. Without it `mine` would answer with the whole board instead of your tickets, so it is refused.",
      },
    };
  }
  if (explicit !== undefined && agentNameKey(explicit) !== agentNameKey(me)) {
    return {
      ok: false,
      error: {
        code: "MINE_ASSIGNEE_CONFLICT",
        message: `Cannot list "mine" as both ${explicit} and ${me} — mine is assignee:${me} (VIBEFLOW_ACTOR).`,
        suggestion:
          "Pass only one of them: `mine` (your own identity) OR `assignee <name>` (someone else's tickets). Drop the one you did not mean.",
      },
    };
  }
  return { ok: true, assignee: me, actor };
}

export async function listTasks(
  ctx: OperationContext,
  input: ListTasksInputType,
): Promise<OperationResult<TaskListResult>> {
  try {
    // `mine`/`assignee` resolve BEFORE any read: a residue-free refusal (no
    // network, no file read) beats fetching a board to answer a question the
    // environment already decided. See resolveAssigneeFilter.
    const assigneeFilter = resolveAssigneeFilter(input, {
      projectDir: ctx.projectDir,
    });
    if (!assigneeFilter.ok) return assigneeFilter;
    const assignee = assigneeFilter.assignee;
    // P2 (ticket d7b9dc13): the READ runs against the authoritative store
    // for this mode — remote when saas, local otherwise — resolved through
    // the ONE shared decision in `core/operation-context.ts`. A remote
    // failure refuses below; it never falls back to local files.
    const { store } = resolveReadPorts(ctx);
    // Dynamic imports: the pure listing model and the read-notice helper
    // are not storage — they operate on the snapshot the port returned.
    const { queryTaskList } = await import("../task-listing.js");
    const { taskReadNotices } = await import("../task-record-read.js");
    // Parity contract 83159002: filter/scope/sort/limit/counts come from the
    // ONE shared listing model (core/task-listing.ts), the same one the CLI
    // `tasks` listing renders — including the filtered-query rule (a filter
    // is an explicit search, so children are included, exactly like the CLI).
    const reads: import("../task-record-read.js").TaskReadFinding[] = [];
    // LANE Q step 2: offer the status as a transport narrowing hint. The
    // adapter applies it ONLY when predicate-equal to client filtering
    // (remote pushes pushable statuses to `?status=`); every adapter the
    // hint does not apply to returns the whole board. queryTaskList below
    // still applies the FULL query, so either path converges to the same
    // answer — the hint only decides how many pages the fetch costs.
    //
    // Ticket 05076246: additionally offer `sort: "kanban"` + `limit` as a
    // top-K hint (`?sort=kanban&limit=K` in ONE request) ONLY where the
    // server's scope matches the client's. Each fallback below names its
    // reason so a reader can see why that listing fell back to the full
    // scan — a listing that cannot use server ordering says so here:
    // - type/user/tag filters → FULL SCAN (v0 has no server param for them;
    //   a narrowed fetch could miss a row the client-side filter keeps);
    // - `--status done` (or an unknown status) → FULL SCAN for the top-K
    //   hint (the `?status=` narrowing itself is already predicate-unequal
    //   there: the server would drop storage-cancelled rows the client maps
    //   to done). The plain status hint below is still offered — the remote
    //   adapter ignores it for these statuses and reads the whole board;
    // - root-only scope (no `--children` and no status/type/user/tag filter
    //   — the DEFAULT unfiltered listing) → offer `scope: "roots"` +
    //   `sort: "kanban"` + `limit` (ONE `?scope=roots&sort=kanban&limit=K`
    //   request, LANE Z): ROOTS_ONLY_COND is the server image of the
    //   client's root-only filter, page + COUNT share the predicate so the
    //   total is a root count — today's row in one request;
    // - an unfiltered listing that does NOT request the kanban sort (no
    //   positive limit to page with, e.g. `--all` or a bad explicit limit
    //   the model resolves with a notice) → FULL SCAN, historical cost;
    // - otherwise (unfiltered `--children`, or a pushable-status filtered
    //   search which includes children by contract) → offer the peers top-K
    //   hint (sort + limit, NO scope — narrowing a child-including search to
    //   roots would silently drop matching children); the adapter
    //   re-validates the same conditions and falls back to the full scan if
    //   any of them fails there too.
    const hasServerIneligibleFilter =
      input.type !== undefined ||
      (input.user !== undefined && input.user.trim() !== "") ||
      // ASSIGNEE (ticket yvoyu610qga983be03cc7uoy): v0's list route has no
      // assignee param either, so an assignee query is a FULL SCAN for the
      // same reason as type/user/tag — a top-K kanban page would silently
      // drop a matching row that sorts below the cut.
      assignee !== undefined ||
      (input.tag !== undefined && input.tag.length > 0);
    const limitForTopK =
      typeof input.limit === "number" &&
      Number.isInteger(input.limit) &&
      input.limit >= 1 &&
      input.limit <= 500
        ? input.limit
        : null;
    const scopeIncludesChildren =
      input.children === true ||
      (input.status !== undefined && input.status !== "");
    const isUnfilteredRootOnly =
      !hasServerIneligibleFilter &&
      input.status === undefined &&
      input.children !== true;
    // Fuzzy search (ticket mq8azbxthl824162fnr4at49): a non-blank search
    // ranks by relevance (score, then id), never by the kanban order — so
    // a search NEVER takes the kanban top-K page even when the other
    // conditions hold: kanban-top-K of the matches is not a prefix of
    // relevance-top-K, and the page would silently lose rows. `q` below is
    // only ever a SET-narrowing hint (like `status`): the server prefilters
    // (bounded, indexed) and the client STILL applies the full query, so a
    // server that ignores `q` converges to the same answer via the full
    // scan. `--all --search` likewise pages to exhaust.
    const hasSearch =
      input.search !== undefined && input.search.trim() !== "";
    const offerRootsTopK =
      isUnfilteredRootOnly && limitForTopK !== null && !hasSearch;
    const offerPeersTopK =
      !offerRootsTopK &&
      !hasServerIneligibleFilter &&
      limitForTopK !== null &&
      scopeIncludesChildren &&
      !hasSearch;
    const offerTopK = offerRootsTopK || offerPeersTopK;
    const result = queryTaskList(
      await store.listTasks(
        ctx.projectDir,
        reads,
        input.status !== undefined || offerTopK || hasSearch
          ? {
              ...(input.status !== undefined ? { status: input.status } : {}),
              ...(hasSearch ? { q: input.search as string } : {}),
              ...(offerTopK
                ? {
                    sort: "kanban" as const,
                    limit: limitForTopK as number,
                    children: input.children,
                    ...(offerRootsTopK ? { scope: "roots" as const } : {}),
                  }
                : {}),
            }
          : undefined,
      ),
      {
        status: input.status,
        type: input.type,
        user: input.user,
        assignee,
        tag: input.tag,
        search: input.search,
        children: input.children,
        limit: input.limit,
      },
    );

    // Apply field selection (ticket b2e56212: projected rows ALWAYS carry
    // commentCount/fileCount — see attachOmissionCounts — so a projection
    // never silently hides that discussion or attachments exist).
    if (input.fields && input.fields.length > 0) {
      const { attachOmissionCounts } = await import("./files.js");
      const fieldSet = new Set(input.fields);
      const projected: Task[] = [];
      for (const t of result.tasks) {
        const filtered: Record<string, unknown> = {};
        for (const key of Object.keys(t)) {
          if (fieldSet.has(key)) {
            // SAFETY: Task is a plain JSON object; runtime keys match the type's properties
            filtered[key] = (t as unknown as Record<string, unknown>)[key];
          }
        }
        // SAFETY: filtered contains a subset of Task's keys; partial Task is still structurally valid for JSON serialization
        projected.push(
          (await attachOmissionCounts(
            ctx,
            filtered,
            t.id,
          )) as unknown as Task,
        );
      }
      result.tasks = projected;
    }

    const notices = taskReadNotices(reads);
    return withReadInstructions(
      {
        ok: true,
        data: result,
        ...(notices.length > 0 ? { steps: notices } : {}),
      },
      ctx,
      { activityObject: { count: result.returned } },
    );
  } catch (err) {
    return forwardListReadError(err);
  }
}

/**
 * CLI-only unbounded assembly (ticket d7b9dc13, plan step 5).
 *
 * `vibeflow tasks --all` fetches the whole matching set; the MCP surface
 * deliberately has no unbounded flag (KNOWN_DELTAS
 * cli-only-unbounded-listing), so this lives here as a typed internal —
 * same read ports, same shared listing model, plain (non-zod) input — and
 * is NOT registered in the manifest or the operation registry. Each page
 * is bounded (`pageSize`, DEFAULT_LIST_LIMIT unless given) via
 * `queryAllTasks`; unbounded overall, bounded per request.
 */
export interface ListAllTasksInput {
  status?: string;
  type?: string;
  user?: string;
  /** Same assignee filter as listTasks (`agentNameKey` normalised). */
  assignee?: string;
  /** Same `$VIBEFLOW_ACTOR` sugar as listTasks — refuses without an identity. */
  mine?: boolean;
  tag?: string[];
  /** Same shared fuzzy search as listTasks (ticket mq8azbxthl824162fnr4at49). */
  search?: string;
  children?: boolean;
  fields?: string[];
  pageSize?: number;
}

export async function listAllTasksForCli(
  ctx: OperationContext,
  input: ListAllTasksInput,
): Promise<OperationResult<TaskListResult>> {
  try {
    // Same mine/assignee resolution as listTasks — one implementation, so
    // `--all --mine` cannot answer with the whole board while `--mine`
    // refuses (the two paths must refuse identically).
    const assigneeFilter = resolveAssigneeFilter(input, {
      projectDir: ctx.projectDir,
    });
    if (!assigneeFilter.ok) return assigneeFilter;
    // Same authority as listTasks: the read ports for this mode — remote
    // when saas, local otherwise. A remote failure refuses; it never falls
    // back to local files.
    const { store } = resolveReadPorts(ctx);
    const { queryAllTasks } = await import("../task-listing.js");
    const { taskReadNotices } = await import("../task-record-read.js");
    const reads: import("../task-record-read.js").TaskReadFinding[] = [];
    // Same narrowing hint as listTasks (LANE Q step 2): `--all --status`
    // pages only over the matching set, still exhaustive via queryAllTasks.
    // Deliberately NO `sort: "kanban"` top-K hint here (ticket 05076246):
    // `--all` needs every matching row, not the first page — a row cap
    // would silently truncate the assembled set. Unbounded overall, bounded
    // per request via the paged full scan.
    const hasSearch =
      input.search !== undefined && input.search.trim() !== "";
    const result = queryAllTasks(
      await store.listTasks(
        ctx.projectDir,
        reads,
        input.status !== undefined || hasSearch
          ? {
              ...(input.status !== undefined ? { status: input.status } : {}),
              ...(hasSearch ? { q: input.search as string } : {}),
            }
          : undefined,
      ),
      {
        status: input.status,
        type: input.type,
        user: input.user,
        assignee: assigneeFilter.assignee,
        tag: input.tag,
        search: input.search,
        children: input.children,
        pageSize: input.pageSize,
      },
    );

    if (input.fields && input.fields.length > 0) {
      const { attachOmissionCounts } = await import("./files.js");
      const fieldSet = new Set(input.fields);
      const projected: Task[] = [];
      for (const t of result.tasks) {
        const filtered: Record<string, unknown> = {};
        for (const key of Object.keys(t)) {
          if (fieldSet.has(key)) {
            // SAFETY: Task is a plain JSON object; runtime keys match the type's properties
            filtered[key] = (t as unknown as Record<string, unknown>)[key];
          }
        }
        // SAFETY: filtered contains a subset of Task's keys; partial Task is still structurally valid for JSON serialization
        projected.push(
          (await attachOmissionCounts(
            ctx,
            filtered,
            t.id,
          )) as unknown as Task,
        );
      }
      result.tasks = projected;
    }

    const notices = taskReadNotices(reads);
    return withReadInstructions(
      {
        ok: true,
        data: result,
        ...(notices.length > 0 ? { steps: notices } : {}),
      },
      ctx,
      { activityObject: { count: result.returned } },
    );
  } catch (err) {
    return forwardListReadError(err);
  }
}

/**
 * The ONE list-read error mapping: a remote refusal already names the
 * actual failure and travels verbatim; anything else is a local store
 * problem. Shared by listTasks and listAllTasksForCli so the two cannot
 * disagree on what a dead backend looks like.
 */
function forwardListReadError(
  err: unknown,
): OperationResult<TaskListResult> {
  if (isRemoteReadError(err)) {
    return {
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.suggestion ? { suggestion: err.suggestion } : {}),
        ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
      },
    };
  }
  return {
    ok: false,
    error: {
      code: "LIST_TASKS_ERROR",
      message: err instanceof Error ? err.message : "Failed to list tasks",
      suggestion:
        "Check that <project> is a vibeflow store and readable (is there a .vibeflow/tasks directory?), then call list_tasks again",
    },
  };
}

export async function getTask(
  ctx: OperationContext,
  input: GetTaskInputType,
): Promise<OperationResult<Task>> {
  try {
    // Existence check FIRST, from the one shared resolver — see
    // resolveTaskOrRefusal. get_task used to inline this, and add_comment /
    // attach_file had no equivalent, which is how a ghost task got written.
    const resolved = await resolveTaskOrRefusal(ctx, input.id);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const { task } = resolved;
    const { store } = resolveReadPorts(ctx);

    // Derive relations (parent/children/other) for ergonomic MCP access.
    // P2: the scope comes from the store — a remote detail already names
    // its relations, so deriving them must NOT cost a board enumeration.
    const { taskRelations } = await import("../task-links.js");
    const scope =
      typeof store.relationScope === "function"
        ? await store.relationScope(ctx.projectDir, task.id)
        : await store.listTasks(ctx.projectDir);
    const relations = taskRelations(scope, task.id);
    const data: Record<string, unknown> = { ...task, ...relations };

    // Apply field selection (ticket b2e56212: a projection ALWAYS carries
    // commentCount/fileCount — see attachOmissionCounts — so reading one
    // field never silently hides that discussion or attachments exist).
    if (input.fields && input.fields.length > 0) {
      const { attachOmissionCounts } = await import("./files.js");
      const fieldSet = new Set(input.fields);
      const filtered: Record<string, unknown> = {};
      for (const key of Object.keys(data)) {
        if (fieldSet.has(key)) {
          filtered[key] = data[key];
        }
      }
      // SAFETY: filtered contains a subset of keys; partial Task is still structurally valid for JSON serialization
      const withCounts = await attachOmissionCounts(
        ctx,
        filtered,
        task.id,
      );
      // SAFETY: withCounts is the projected subset plus numeric count keys; structurally valid for JSON serialization as a partial Task
      return withReadInstructions(
        { ok: true, data: withCounts as unknown as Task },
        ctx,
        { task: withCounts as unknown as Task },
      );
    }

    // SAFETY: data is a Task with added derived relation fields; structurally compatible for JSON serialization
    return withReadInstructions(
      { ok: true, data: data as unknown as Task },
      ctx,
      { task: data as unknown as Task },
    );
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "GET_TASK_ERROR",
        message: err instanceof Error ? err.message : "Failed to get task",
        suggestion:
          "Re-read the task with get_task; if the store is unreadable, check the task file under .vibeflow/tasks parses as JSON",
      },
    };
  }
}

export async function createTask(
  ctx: OperationContext,
  input: CreateTaskInputType,
): Promise<OperationResult<Task>> {
  try {
    // P4 (ticket efcd6992): the WRITE runs against the write ports —
    // remote POST in saas mode, local files otherwise — so the MCP and
    // CLI create share one authoritative path instead of the saas-mode
    // write landing locally while the existence check read remotely.
    const { store } = resolveWritePorts(ctx);
    // Links on create are MERGE, identical to `update_task`'s `links` /
    // `addLinks` union: `parent` (when given) and `links` are folded into
    // one set, a pair named twice is a no-op, and every pair is validated
    // through `validateLinkAddition` — the same function the update path
    // reaches via `buildAddLinks` — so the two surfaces cannot diverge.
    // A brand-new task has no id/links/descendants yet, so self-link and
    // cycle are structurally impossible; a dangling target is the only
    // rejection, plus the duplicate-parent rule when two parents are named.
    // `links: []` is refused (E_USAGE), exactly as on update: under merge an
    // empty array names no links, and honouring it as a no-op would hide a
    // client that still assumes replace semantics.
    if (input.links !== undefined && input.links.length === 0) {
      return {
        ok: false,
        error: {
          code: "E_USAGE",
          message:
            "`links: []` is refused — `links` MERGES, so an empty array names no links and cannot mean \"no links\"",
          suggestion:
            "Omit `links` entirely for no links. To link the new task, name taskId+type pairs in `links` (and/or pass `parent` for the single-parent case).",
        },
      };
    }

    const { validateLinkAddition } = await import("../task-links.js");
    // One store snapshot: the port's own resolution rule answers every
    // target below, and the validation board is the snapshot already loaded.
    const allTasks = await store.listTasks(ctx.projectDir);

    // Resolve `parent` (full id or unique prefix) to a parent link, matching
    // the wording the --set-parent path emits. A dangling parent is a LINK
    // problem, so the code is INVALID_LINKS — the same code the CLI and the
    // hosted backend answer for the same mistake — while the RECOVERY text
    // stays surface-neutral so callers learn it once and apply it everywhere.
    let parentLink: TaskLink | undefined;
    if (input.parent) {
      const parentTask = await store.getTask(ctx.projectDir, input.parent);
      if (!parentTask) {
        return {
          ok: false,
          error: {
            code: "INVALID_LINKS",
            message: `Parent task not found: ${input.parent}`,
            suggestion: `The parent task does not exist — drop \`parent\` to create a root task, or pass an id from list_tasks (MCP) / 'vibeflow tasks' (CLI)`,
          },
        };
      }
      parentLink = { taskId: parentTask.id, type: "parent" };
    }

    // The union, deduped on taskId+type AFTER prefix resolution (so a parent
    // named both ways is one pair, not a duplicate-parent refusal) — the
    // same dedupe rule `buildAddLinks` applies, as a no-op not an error.
    const seen = new Set<string>();
    const incoming: TaskLink[] = [];
    for (const raw of [...(input.links ?? []), ...(parentLink ? [parentLink] : [])]) {
      const target = await store.getTask(ctx.projectDir, raw.taskId);
      if (!target) {
        const { TASK_NOT_FOUND_SUGGESTION } = await import("./resolution.js");
        return {
          ok: false,
          error: {
            code: "TASK_NOT_FOUND",
            message: `Task not found: ${raw.taskId}`,
            suggestion: TASK_NOT_FOUND_SUGGESTION,
          },
        };
      }
      const key = `${target.id} ${raw.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      incoming.push({ taskId: target.id, type: raw.type });
    }

    // Validate through the shared rule, folded over a synthetic new-task
    // stub the same way `buildAddLinks` folds over the stored task: each
    // candidate is checked against the post-merge state (accepted links
    // folded in first), so a second `parent` is refused with the
    // --set-parent wording and a dangling target can never be written.
    const NEW_TASK_STUB_ID = "__new_task__";
    let accepted: TaskLink[] = [];
    for (const link of incoming) {
      const validation = validateLinkAddition({
        allTasks: [
          ...allTasks,
          {
            id: NEW_TASK_STUB_ID,
            title: input.title,
            description: input.description ?? "",
            status: "todo",
            selector: "/",
            created: new Date(0).toISOString(),
            comments: [],
            files: [],
            links: accepted,
          } as Task,
        ],
        fromId: NEW_TASK_STUB_ID,
        toId: link.taskId,
        type: link.type,
      });
      if (!validation.ok) {
        const { TASK_NOT_FOUND_SUGGESTION } = await import("./resolution.js");
        return {
          ok: false,
          error: {
            code: validation.code,
            message: validation.reason,
            suggestion:
              validation.code === "TASK_NOT_FOUND"
                ? TASK_NOT_FOUND_SUGGESTION
                : "The link you asked to set on the new task was refused as invalid — fix what the message names and resend. Nothing was created.",
          },
        };
      }
      accepted = [...accepted, link];
    }
    const links: TaskLink[] | undefined =
      accepted.length > 0 ? accepted : undefined;

    if (isDryRun(ctx, input)) {
      return {
        ok: true,
        data: {
          id: "dry-run",
          title: input.title,
          description: input.description ?? "",
          status: input.status as TaskStatus,
          selector: input.selector,
          created: new Date().toISOString(),
          ...(links ? { links } : {}),
        } as Task,
        steps: [{ code: "DRY_RUN", message: "Task would be created" }],
      };
    }

    // Pre-gate (Stage 2, ADR-0006): INTENT payload, no generated ids;
    // task snapshot is the intent fields (immutable), instructions
    // replaceable. Deny/timeout/garbage/trust-fail BLOCKS (fail-closed).
    const createGate = await emitBeforeHook(
      ctx,
      ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity("task.create"), surface: "cli" }),
      "task.create",
      {
        payload: {
          title: input.title,
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
        },
        task: {
          title: input.title,
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.status !== undefined
            ? { status: input.status as import("../types.js").TaskStatus }
            : {}),
        },
        bypass: ctx.hookBypass === true,
        command: "tasks --add",
      },
    );
    if (!createGate.allowed) {
      const refusal = beforeGateRefusal(createGate);
      return {
        ok: false,
        error: {
          code: refusal.code,
          message: refusal.message,
          suggestion:
            "The pre-hook refused this create — fix what the message names (or re-run with --no-verify to bypass loudly). Nothing was created.",
        },
      };
    }

    const { getGitUser } = await import("../git-user.js");
    const created = await store.createTask(ctx.projectDir, {
      title: input.title,
      description: input.description ?? "",
      status: input.status as TaskStatus,
      type: input.type,
      priority: input.priority,
      tags: input.tags,
      url: input.url,
      selector: input.selector,
      cssSelector: input.cssSelector,
      sortKey: input.sortKey,
      ...(links ? { links } : {}),
      // Same identity source as the CLI and the board so agent-created tasks
      // match human-created ones.
      author: ctx.userId ?? getGitUser(ctx.projectDir).name,
    });

    // After-hook (Stage 1, ADR-0006): create confirmed. Dry-run returned
    // above, so reaching here is a durable effect — always emitted.
    // Generic contract (ticket 431ee1c0): the AFTER envelope carries the
    // CONFIRMED record as `task` (the legacy payload above is untouched).
    const createInstructions = await emitAfterHook(
      ctx,
      ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity("task.create"), surface: "cli" }),
      "task.create",
      {
        task: {
          id: created.id,
          title: created.title,
          status: created.status,
          ...(created.type ? { type: created.type } : {}),
        },
      },
      undefined,
      { task: created },
    );
    const createGateInstructions =
      createGate.allowed && createGate.instructions.length > 0
        ? createGate.instructions
        : [];
    const withCreateHooks = (
      r: OperationResult<Task>,
    ): OperationResult<Task> => {
      const merged = [...createGateInstructions, ...createInstructions];
      return merged.length > 0 ? { ...r, instructions: merged } : r;
    };
    // Field selection (parity with list_tasks/get_task and the CLI --fields).
    if (input.fields && input.fields.length > 0) {
      return withCreateHooks({
        ok: true,
        data: pickTaskFields(created, input.fields),
      });
    }
    return withCreateHooks({ ok: true, data: created });
  } catch (err) {
    // A remote refusal travels VERBATIM (same rule as the read ops): the
    // code names the actual failure (structured server refusal, auth,
    // scope, transport) — never relabelled to a catch-all that would hide
    // the recovery.
    if (isRemoteReadError(err)) {
      return {
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.suggestion ? { suggestion: err.suggestion } : {}),
          ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
        },
      };
    }
    return {
      ok: false,
      error: {
        code: "CREATE_TASK_ERROR",
        message: err instanceof Error ? err.message : "Failed to create task",
        suggestion:
          "Check the input against create_task's shape (title is required) and that the project directory is writable, then retry",
      },
    };
  }
}

export async function updateTask(
  ctx: OperationContext,
  input: UpdateTaskOperationInput,
): Promise<OperationResult<Task>> {
  try {
    // P4 (ticket efcd6992): the WRITE runs against the write ports —
    // remote PATCH in saas mode, local files otherwise — so the MCP and
    // CLI edit share one authoritative path. The existence check above
    // stays on the read ports (authoritative in both modes).
    const { store } = resolveWritePorts(ctx);
    // Existence check FIRST, from the one shared resolver. A task-scoped
    // mutation must never reach its write without this.
    const resolved = await resolveTaskOrRefusal(ctx, input.id);
    if (!resolved.ok) return { ok: false, error: resolved.error };
    const { id, task: existingTask } = resolved;

    // Attestation is resolved ONCE, before the review gate and before any
    // write, exactly as the CLI's --edit path does. The CLI consulted it
    // unconditionally; the MCP path skipped it entirely, so
    // `setVerify:"cannot"` with no reason and a bare `verifyReason` were both
    // accepted here and recorded nothing. The resolution is also the only
    // place a verdict becomes a stored value from here down.
    const { resolveVerifyAttestation } = await import(
      "../verify-attestation.js"
    );
    const attestation = resolveVerifyAttestation({
      setVerify: input.setVerify,
      verifyReason: input.verifyReason,
    });
    if (!attestation.ok) {
      return {
        ok: false,
        error: {
          code: attestation.code,
          message: attestation.message,
          suggestion: attestation.suggestion,
        },
      };
    }

    // Research report preconditions (ticket efcd6992, P4 step 5).
    // Read-only: only metadata is validated here, never the source bytes —
    // the CLI validated the file (exists, .md) before translating it into
    // the internal input. Runs before the gate (which it satisfies) and
    // before ANY write, so a refused report leaves no attachment, no
    // transition, and the source file untouched. Wording mirrors the CLI's
    // --report-file refusals byte-for-byte: the operation IS the CLI path
    // now, so the two cannot disagree.
    const report = input.report;
    if (report !== undefined) {
      if (input.status !== "review") {
        return {
          ok: false,
          error: {
            code: "E_USAGE",
            message: "--report-file requires --set-status review",
            suggestion: `Example: vibeflow tasks --edit ${id} --set-status review --report-file report.md`,
          },
        };
      }
      if ((existingTask.type ?? "").toLowerCase() !== "research") {
        return {
          ok: false,
          error: {
            code: "E_USAGE",
            message: `--report-file is only supported for Research tasks (this task has type: ${existingTask.type || "none"}).`,
          },
        };
      }
      if (!/\.md$/i.test(report.filename)) {
        return {
          ok: false,
          error: {
            code: "E_USAGE",
            message: "Report file must be a Markdown (.md) file",
            suggestion: "Rename the report to <name>.md and retry.",
          },
        };
      }
    }

    // Gate: review transition check (runs before any writes, including dry-run)
    if (input.status === "review") {
      const { loadSettings } = await import("../settings.js");
      const { decideReviewTransition } = await import(
        "../review-decision.js"
      );
      const settings = loadSettings(ctx.projectDir);
      // The pure decision over the ALREADY-RESOLVED task and the CURRENT
      // attachment names — the same matrix the CLI's local wrapper enforces,
      // without a second trip through the store's path layer.
      const attachmentNames = (
        await store.listFiles(ctx.projectDir, id)
      ).map((f) => f.name);
      const gate = decideReviewTransition({
        task: existingTask,
        attachmentNames,
        settings,
        opts: {
          comment: input.comment,
          commitMessage: input.commitMessage,
          // A report carried on THIS transition satisfies gate 5 — the
          // CLI pre-validated the source path above and the upload below
          // lands before the transition write, so a gate-passed run always
          // ends with the report attached. MCP never sends this.
          ...(report !== undefined ? { reportFile: report.filename } : {}),
          // Gate 3 (BRANCH_REQUIRED) reads the branch THIS transition carries.
          // It was never passed, so with createBranch ON a review transition
          // was refused even when the input supplied `branch` — a
          // requested-but-ignored input, the same bug class as the dryRun one.
          // The CLI has passed branch: opts.branch since before MCP existed
          // (index.ts).
          branch: input.branch,
          verifyVerdict: attestation.verdict,
          verifyReason: input.verifyReason,
        },
        taskId: id,
      });
      if (!gate.ok) {
        return {
          ok: false,
          error: {
            code: gate.code,
            message: gate.message,
            suggestion: gate.suggestion,
          },
        };
      }
    }

    // Needs-attention flag (ticket 0752d55c): setAttention:true flags the
    // task, clearAttention:true clears it. Setting carries the reason in the
    // call's own `comment`, so a set without one is refused — a bare flag
    // with no reason is the same loss as a dropped --comment. Sending both
    // is contradictory and refused. Absent means untouched.
    if (input.setAttention === true && input.clearAttention === true) {
      return {
        ok: false,
        error: {
          code: "E_USAGE",
          message:
            "setAttention and clearAttention contradict — send only one",
          suggestion:
            "Send setAttention:true (with `comment`) to flag, or clearAttention:true to clear.",
        },
      };
    }
    if (input.setAttention === true && !input.comment?.trim()) {
      return {
        ok: false,
        error: {
          code: "E_USAGE",
          message:
            "setAttention requires `comment` — the comment carries the reason",
          suggestion:
            'Resend with `comment` naming why the task needs attention, e.g. update_task { id, setAttention: true, comment: "<reason>" }.',
        },
      };
    }

    // Research tasks cannot carry a verification verdict — same rule as
    // the review gate, but applied to standalone setVerify too. (Single-
    // purpose type check, inlined: the canonical `isResearchType` lives in
    // core/tasks.js, which operation modules must not import — same reason
    // the review decision carries its own local mirror.)
    if (attestation.verdict) {
      const isResearch =
        (existingTask.type ?? "").toLowerCase() === "research";
      if (isResearch) {
        return {
          ok: false,
          error: {
            code: "RESEARCH_VERIFY_NOT_ALLOWED",
            message:
              "A Research task cannot carry a verification verdict \u2014 it has no annotated UI to verify",
            suggestion:
              "Drop the verdict \u2014 setVerify (MCP) or --set-verify (CLI) \u2014 and submit the Research task with its .md report attached via attach_file (MCP) or --report-file (CLI)",
          },
        };
      }
    }

    // Links: four ways to write them, applied in one fixed order.
    //
    // `clearLinks`  — drop the WHOLE set. The only way to clear.
    // `links`       — merge. Now the same thing the CLI's `--relates` /
    //                  `--blocks` do (and the same thing `addLinks` below
    //                  does), so the MCP surface matches the CLI.
    // `addLinks`    — merge. `links` and `addLinks` are folded into a union
    //                  and merged ONCE; sending both is not a double-apply.
    // `removeLinks` — subtract exactly the named taskId+type pairs.
    //
    // `links` used to REPLACE, which is why an agent sending a partial array
    // silently destroyed the parent and every other link it omitted. Merge is
    // the only safe default for a surface that is updated in pieces, so the
    // destructive case now has to be asked for by name (`clearLinks: true`).
    //
    // ORDER: clearLinks -> merge(links ∪ addLinks) -> removeLinks. Clear-then-
    // set in a single call is meaningful and deterministic ("start over with
    // exactly these, minus these"), and removeLinks-last means "except" can be
    // expressed even when the same call adds the link back.
    let linksUpdate: TaskLink[] | undefined;
    const linksProvided = input.links !== undefined;
    const addLinksProvided = input.addLinks !== undefined;
    const removeLinksProvided = input.removeLinks !== undefined;
    // `parent` (set/replace/clear the single parent link) is the fifth link
    // style — the MCP spelling of the CLI's --set-parent / --no-parent.
    const parentProvided = input.parent !== undefined;
    // Only `true` is an instruction. `clearLinks: false` (or absent) is a
    // no-op, so a client that always sends the flag cannot wipe links by
    // omission — the same "absent means untouched" rule as every other
    // optional field here.
    const clearLinksRequested = input.clearLinks === true;

    // `links: []` under merge means nothing was named, so honouring it as a
    // no-op would silently swallow a client that still believes replace
    // semantics apply — its links would survive a call it read as "clear
    // them". Refused, and the message names the field that DOES clear.
    if (linksProvided && input.links!.length === 0) {
      return {
        ok: false,
        error: {
          code: "E_USAGE",
          message:
            "`links: []` is refused \u2014 `links` now MERGES, so an empty array names no links and cannot mean \"clear\"",
          suggestion:
            "`links` and `addLinks` merge: listed pairs are added and everything else is kept. To remove EVERY link, send `clearLinks: true` (it applies before the merge, so it can be combined with `links`/`addLinks`/`removeLinks` in the same call). To remove specific links, use `removeLinks`. Omit the field entirely to leave links untouched.",
        },
      };
    }

    if (
      clearLinksRequested ||
      linksProvided ||
      addLinksProvided ||
      removeLinksProvided ||
      parentProvided
    ) {
      const { buildAddLinks, buildRemoveLinks, buildSetParentLinks } =
        await import("../task-links.js");
      const { TASK_NOT_FOUND_SUGGESTION } = await import("./resolution.js");
      let current = await store.listTasks(ctx.projectDir);
      // Each helper validates against the state it is handed, so every pass
      // folds what the previous pass decided back into the board it re-read.
      let next: TaskLink[] | undefined = existingTask.links ?? undefined;

      // 1. clearLinks: empty the base set BEFORE anything is folded in.
      if (clearLinksRequested) {
        next = undefined;
        current = current.map((t) =>
          t.id === existingTask.id ? { ...t, links: undefined } : t,
        );
      }

      // 2. merge `links` ∪ `addLinks` in a single buildAddLinks call — the
      // union is deduped there, so a pair named in both (or twice in one
      // array) is a no-op rather than a duplicate-parent refusal.
      const incoming = [...(input.links ?? []), ...(input.addLinks ?? [])];
      if (incoming.length > 0) {
        // Resolve every named target through the PORT's own rule (full id or
        // unique prefix) — the single implementation of "what id does this
        // mean", not a second copy of the predicate. An unreadable target
        // resolves as missing here, exactly as the list-snapshot lookup it
        // replaces did (the list skips unreadable records). A miss keeps the
        // exact refusal `buildAddLinks` used to produce for the same input
        // (`Task <id> not found`, via validateLinkAddition) — the message is
        // wire, not prose, so it is reproduced verbatim rather than renamed
        // to the resolver's `Task not found: <id>`.
        const resolvedIncoming: TaskLink[] = [];
        for (const raw of incoming) {
          const target = await store.getTask(ctx.projectDir, raw.taskId);
          if (!target) {
            return {
              ok: false,
              error: {
                code: "TASK_NOT_FOUND",
                message: `Task ${raw.taskId} not found`,
                suggestion: TASK_NOT_FOUND_SUGGESTION,
              },
            };
          }
          resolvedIncoming.push({ taskId: target.id, type: raw.type });
        }
        const added = buildAddLinks({
          allTasks: current,
          taskId: existingTask.id,
          incoming: resolvedIncoming,
        });
        if (!added.ok)
          return {
            ok: false,
            error: {
              code: added.code,
              message: added.reason,
              suggestion:
                added.code === "TASK_NOT_FOUND"
                  ? TASK_NOT_FOUND_SUGGESTION
                  : "The link you asked to add was refused as invalid \u2014 fix what the message names and resend `links`/`addLinks`. Existing links are untouched by a refused add; to drop links use `removeLinks` (or `clearLinks: true` for all of them).",
            },
          };
        next = added.links;
        current = current.map((t) =>
          t.id === existingTask.id ? { ...t, links: next ?? [] } : t,
        );
      }

      // 3. removeLinks: subtract exactly the named pairs, after the merge,
      // so "add X back except Y" is expressible.
      if (removeLinksProvided) {
        const removed = buildRemoveLinks({
          allTasks: current,
          taskId: existingTask.id,
          remove: input.removeLinks!,
        });
        if (!removed.ok)
          return {
            ok: false,
            error: {
              code: removed.code,
              message: removed.reason,
              suggestion: TASK_NOT_FOUND_SUGGESTION,
            },
          };
        next = removed.links;
        current = current.map((t) =>
          t.id === existingTask.id ? { ...t, links: next ?? [] } : t,
        );
      }

      // 4. parent LAST: set/replace (or clear on "") the single parent link
      // through buildSetParentLinks — the same helper the CLI --set-parent /
      // --no-parent path uses, validated against the board the passes above
      // left behind. Last-wins is deliberate: clearLinks:true + parent:X
      // means "start over with exactly this parent".
      if (parentProvided) {
        let parentId: string | null;
        if (input.parent === "") {
          parentId = null;
        } else {
          const target = await store.getTask(ctx.projectDir, input.parent!);
          if (!target) {
            return {
              ok: false,
              error: {
                // A dangling parent is a LINK problem: INVALID_LINKS on
                // every surface — never TASK_NOT_FOUND, which is reserved
                // for addressing a task that does not exist.
                code: "INVALID_LINKS",
                message: `Parent task not found: ${input.parent}`,
                suggestion: TASK_NOT_FOUND_SUGGESTION,
              },
            };
          }
          parentId = target.id;
        }
        const applied = buildSetParentLinks({
          allTasks: current,
          taskId: existingTask.id,
          parentId,
        });
        if (!applied.ok)
          return {
            ok: false,
            error: {
              code: applied.code,
              message: applied.reason,
              suggestion:
                applied.code === "TASK_NOT_FOUND" ||
                applied.code === "INVALID_LINKS"
                  ? TASK_NOT_FOUND_SUGGESTION
                  : "The parent link was refused as invalid — fix what the message names and resend. Existing links are untouched by a refused set.",
            },
          };
        next = applied.links;
      }
      linksUpdate = next;
    }

    // Dry-run: return preview (after gate check so would-be failures are reported)
    if (isDryRun(ctx, input)) {
      return {
        ok: true,
        data: existingTask,
        steps: [{ code: "DRY_RUN", message: "Task would be updated" }],
      };
    }

    const updates: Record<string, unknown> = {};
    if (input.status) updates.status = input.status;
    if (input.title) updates.title = input.title;
    if (input.description !== undefined)
      updates.description = input.description;
    if (input.branch) updates.branchName = input.branch;
    // Any of the four link styles that was provided. Guarding on
    // `linksProvided` alone would silently make clearLinks / addLinks /
    // removeLinks a no-op — the link set was computed above and must be
    // written whenever ANY style ran. `undefined` (no links left) still means
    // "clear": updateTask spreads the key over the stored task.
    if (
      clearLinksRequested ||
      linksProvided ||
      addLinksProvided ||
      removeLinksProvided ||
      parentProvided
    )
      updates.links = linksUpdate;

    // Verify reset on in-progress (parity with CLI edit path). Clear the flag
    // (omit the key) instead of writing `false`, so the tri-state survives:
    // true = verified correct, false = verified WRONG, absent = not assessed.
    if (input.status === "in-progress") {
      updates.verified = undefined;
    }

    // Verification verdict, applied after the reset-on-claim above (parity with
    // the CLI): the reset is the default for a claim without a verdict, an
    // explicit verdict in the same call is what gets recorded, and "cannot"
    // writes ABSENCE (no badge) — distinct from "fail", which stores false (the
    // completed verdict that the task is WRONG).
    if (attestation.verdict) {
      updates.verified = attestation.clear ? undefined : attestation.value;
    }

    // Needs-attention write (validated above): set writes true, clear
    // writes false and drops the reason link (absence = no link, so the
    // UI falls back to the proxy never an invented reason). The store
    // persists a plain boolean (no tri-state); the link rides a second
    // updateTask after the reason comment below, once its id exists.
    if (input.setAttention === true) updates.needsAttention = true;
    else if (input.clearAttention === true) {
      updates.needsAttention = false;
      updates.attentionReasonId = undefined;
    }

    // Author attribution on status changes (parity with the CLI --edit path):
    // claiming sets the current identity; other transitions backfill only.
    if (input.status) {
      const { getGitUser } = await import("../git-user.js");
      if (input.status === "in-progress" || !existingTask.author) {
        updates.author = ctx.userId ?? getGitUser(ctx.projectDir).name;
      }
    }

    // Research report upload (mutation — runs AFTER the gate).
    // The gate above is the run's validation, and the source metadata was
    // already proven (Research type, review transition, .md name) in the
    // preconditions before it — so reaching here means the run WILL
    // succeed. Upload FIRST, transition second: gate 5 forbids landing a
    // review transition with no report attached, so the attachment must
    // exist before the status write. An upload failure refuses with the
    // task untouched (no partial — nothing was written yet); a LATER
    // failure refuses partial, naming the attached-but-untransitioned
    // state. --dry-run already returned above: the source is never
    // consumed by a preview.
    let uploadedReport: UpdateTaskReport | undefined;
    if (report !== undefined) {
      try {
        await attachReportFile(
          ctx,
          store,
          id,
          report.filename,
          report.bytes,
        );
        uploadedReport = report;
      } catch (err) {
        return {
          ok: false,
          error: {
            code: "E_REPORT_SAVE",
            message: `Report "${report.filename}" was NOT attached: ${err instanceof Error ? err.message : "upload failed"}. The task is unchanged.`,
            suggestion: `Fix what the message names and resend the edit with --report-file for task ${id} (CLI) or attach the .md via attach_file first (MCP).`,
            retryable: false,
          },
        };
      }
    }

    // Pre-gate (Stage 2, ADR-0006): INTENT payload (changed keys, no
    // generated ids); task is the pre-write snapshot (immutable),
    // instructions replaceable. Runs after the review gate, before the
    // write — deny/timeout/garbage/trust-fail BLOCKS (fail-closed).
    const updateGate = await emitBeforeHook(
      ctx,
      ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity("task.update"), surface: "cli" }),
      "task.update",
      {
        payload: { taskId: id, changed: Object.keys(updates) },
        task: existingTask,
        activityObject: { changed: Object.keys(updates) },
        bypass: ctx.hookBypass === true,
        command: "tasks --edit",
      },
    );
    if (!updateGate.allowed) {
      const refusal = beforeGateRefusal(updateGate);
      return {
        ok: false,
        error: {
          code: refusal.code,
          message: refusal.message,
          suggestion:
            "The pre-hook refused this edit — fix what the message names (or re-run with --no-verify to bypass loudly). Nothing was written.",
        },
      };
    }

    let task: Task | null;
    try {
      task = await store.updateTask(ctx.projectDir, id, updates);
    } catch (err) {
      // The write threw AFTER the report landed: partial, not a clean
      // miss. The task update is unconfirmed (it may or may not have
      // applied) while the report IS attached — say both halves plainly
      // and keep the source, so the resend can skip --report-file.
      if (uploadedReport) return partialReportRefusal(uploadedReport, id, err);
      throw err;
    }
    if (!task) {
      if (uploadedReport) {
        return partialReportRefusal(
          uploadedReport,
          id,
          new Error(`Task not found: ${id}`),
        );
      }
      return {
        ok: false,
        error: {
          code: "TASK_NOT_FOUND",
          message: `Task not found: ${id}`,
          suggestion: (await import("./resolution.js")).TASK_NOT_FOUND_SUGGESTION,
        },
      };
    }

    // After-hook (Stage 1, ADR-0006): the task write is CONFIRMED here.
    // Every return below this point — final success AND the partial
    // UPDATE_COMMENT_FAILED refusals (update persisted, comment failed) —
    // carries the task.update instructions for the confirmed effect. The
    // comment event fires only when its own write confirms (never for the
    // `cannot` system note, which is excluded like all system comments).
    const updateHookScope = ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity("task.update"), surface: "cli" });
    // Generic contract (ticket 431ee1c0): the AFTER envelope carries the
    // CONFIRMED post-write record as `task` and the changed keys as
    // `activityObject` (the legacy payload is untouched).
    const updateHookInstructions = await emitAfterHook(
      ctx,
      updateHookScope,
      "task.update",
      { taskId: id, changed: Object.keys(updates) },
      undefined,
      { task, activityObject: { changed: Object.keys(updates) } },
    );
    const updateGateInstructions =
      updateGate.allowed && updateGate.instructions.length > 0
        ? updateGate.instructions
        : [];
    // Needs-attention notification (owner round 2 — see core/attention.ts):
    // moving a flagged task into progress surfaces the flag + reason, or
    // the agent starts work blind. Suppressed when this same call SET the
    // flag — the agent just wrote the reason itself, no echo needed. One
    // notice in the payload, one dynamic instruction line; the shipped
    // hook defaults stay untouched.
    const updateAttention =
      input.status === "in-progress" && input.setAttention !== true
        ? attentionClaimAlert(task, id)
        : null;
    const updateAttentionInstructions = updateAttention
      ? [updateAttention.instruction]
      : [];
    const withUpdateHooks = (
      r: OperationResult<Task>,
    ): OperationResult<Task> => {
      const merged = [
        ...updateGateInstructions,
        ...updateHookInstructions,
        ...updateAttentionInstructions,
      ];
      return merged.length > 0 ? { ...r, instructions: merged } : r;
    };

    // Comments are written only after all gates pass (same ordering as CLI)
    // — and AWAITED (ticket 3d613068): the un-awaited fire-and-forget these
    // calls used to be meant a comment write could fail (or still be in
    // flight) while the tool answered ok:true. A failure AFTER the task write
    // is a durable partial effect, so it refuses LOUDLY as non-retryable:
    // the edit already landed, and resending the whole update would
    // re-apply it. Record the comment with add_comment instead.
    let writtenCommentId: string | null = null;
    let writtenCommentRecord: TaskComment | null = null;
    if (input.comment) {
      try {
        const writtenComment = await store.addComment(
          ctx.projectDir,
          id,
          "agent",
          input.comment,
        );
        writtenCommentId = writtenComment.id;
        writtenCommentRecord = writtenComment;
      } catch (err) {
        return withUpdateHooks({
          ok: false,
          error: {
            code: "UPDATE_COMMENT_FAILED",
            message: `Task updated but the comment was not recorded: ${err instanceof Error ? err.message : "comment write failed"}`,
            suggestion:
              "The edit above WAS saved — do not resend update_task (it would re-apply the edit). Record the comment with add_comment for the same task id.",
            retryable: false,
          },
        });
      }
    }

    // Reason-comment link (ticket 0752d55c, reason-link fix): the flag set
    // above names no comment, so the feed tint cannot know which one is
    // the reason. Store the written comment's id on the task in a second
    // write — now that the id exists. Best-effort: the flag and the reason
    // text already landed (a link failure leaves the proxy fallback, never
    // a refusal for data that is already on disk).
    if (input.setAttention === true && writtenCommentId !== null) {
      const linked = await store.updateTask(ctx.projectDir, id, {
        attentionReasonId: writtenCommentId,
      });
      // Keep the returned snapshot truthful: the confirmed link rides the
      // same task the hooks and the response already carry.
      if (linked) task.attentionReasonId = writtenCommentId;
    }

    // A "cannot" verdict's reason is recorded in the task's activity (system
    // comment) so the detail panel shows why the task carries no verdict. Only
    // when the verdict and reason both survived the gate.
    if (attestation.verdict === "cannot" && attestation.reason) {
      try {
        await store.addComment(
          ctx.projectDir,
          id,
          "agent",
          `**Cannot verify:** ${attestation.reason}`,
          undefined,
          "system",
        );
      } catch (err) {
        return withUpdateHooks({
          ok: false,
          error: {
            code: "UPDATE_COMMENT_FAILED",
            message: `Task updated but the verify note was not recorded: ${err instanceof Error ? err.message : "comment write failed"}`,
              suggestion:
              "The edit and verdict above WERE saved — do not resend update_task (it would re-apply the edit). Record the note with add_comment for the same task id.",
            retryable: false,
          },
        });
      }
    }

    // Auto-commit after review transition (parity with CLI auto-commit path).
    // The codes are the CLI's own (`notices[].code`), so a consumer reading
    // either surface branches on the same string. The CLI emits no notice for
    // a commit that SUCCEEDED; the MCP tool always says which happened,
    // because here the notice is the only signal at all.
    const steps: import("../operations.js").OperationNotice[] = [];
    if (updateAttention) steps.push(updateAttention.notice);

    // Source consumption (ticket efcd6992, P4 step 5): the report source
    // file is deleted ONLY after the submission effects above are
    // confirmed — attachment uploaded, transition written, follow-up
    // comments recorded. Any failure before this point keeps the source
    // (the resend can skip --report-file for the attached part), which is
    // the explicit correction to the old consume-before-write order. A
    // vanishing source at this point is a TOCTOU corner, not a failed
    // submission: the task data is confirmed, so it rides a notice while
    // ok stays true.
    if (uploadedReport) {
      try {
        const { unlinkSync } = await import("node:fs");
        unlinkSync(uploadedReport.sourcePath);
      } catch (err) {
        steps.push({
          code: "REPORT_SOURCE_KEPT",
          message: `Report "${uploadedReport.filename}" is attached and the task updated, but the source file could not be removed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    if (input.status === "review" && input.commitMessage) {
      const { loadSettings } = await import("../settings.js");
      const { commitTaskChanges } = await import("../git.js");
      const settings = loadSettings(ctx.projectDir);
      // P4 (ticket efcd6992): the commit is a LOCAL git effect, so it runs
      // only when the task has a local record. A saas-mode write to an
      // online-only task has nothing local to commit — attempting it would
      // manufacture a GIT_COMMIT_FAILED for a write that is complete — so
      // the probe below skips silently, exactly like the CLI's
      // local-clone guard (`listTasks(autoDir).find(...)`) before it. The
      // probe reads through the concrete local adapter (never the write
      // store, which is remote in saas mode) with the same snapshot rule
      // the CLI guard used, so an unreadable record skips here too.
      const localRecord =
        settings.autoCommit && input.commitMessage.trim()
          ? await localTaskStore.getTask(ctx.projectDir, task.id)
          : undefined;
      if (settings.autoCommit && localRecord) {
        const commitResult = commitTaskChanges(
          ctx.projectDir,
          task.id,
          input.commitMessage,
        );
        if (commitResult.ok) {
          steps.push({
            code: "GIT_COMMITTED",
            message: commitResult.sha,
          });
        } else {
          steps.push({
            code: "GIT_COMMIT_FAILED",
            message: commitResult.error,
          });
        }
      }
    }

    // The user comment (when written) is a second confirmed durable effect
    // in the same action scope: one task.update + one task.comment, never
    // a merged or a dropped event.
    // Generic contract (ticket 431ee1c0): the task.comment AFTER envelope
    // carries the confirmed post-write task plus the written comment as
    // `activityObject` (the legacy payload is untouched).
    const commentHookInstructions =
      writtenCommentId !== null
        ? await emitAfterHook(
            ctx,
            updateHookScope,
            "task.comment",
            {
              taskId: id,
              commentId: writtenCommentId,
              // The body this update just wrote — the `to.text` preview.
              text: writtenCommentRecord?.text,
            },
            undefined,
            {
              task,
              ...(writtenCommentRecord !== null
                ? { activityObject: writtenCommentRecord }
                : {}),
            },
          )
        : [];
    const allUpdateInstructions = [
      ...updateHookInstructions,
      ...commentHookInstructions,
      ...updateAttentionInstructions,
    ];
    // Field selection (parity with list_tasks/get_task and the CLI --fields).
    return {
      ok: true,
      data: pickTaskFields(task, input.fields),
      steps: steps.length > 0 ? steps : undefined,
      ...(allUpdateInstructions.length > 0
        ? { instructions: allUpdateInstructions }
        : {}),
    };
  } catch (err) {
    // A remote refusal travels VERBATIM (same rule as the read ops and
    // create above): the code names the actual failure — never relabelled
    // to a catch-all. The comment-phase wrappers above stay wrapped: a
    // comment write that fails after the task write landed is a durable
    // partial effect however the board is reached, so it keeps its
    // non-retryable UPDATE_COMMENT_FAILED shape on both backends.
    if (isRemoteReadError(err)) {
      return {
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.suggestion ? { suggestion: err.suggestion } : {}),
          ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
        },
      };
    }
    return {
      ok: false,
      error: {
        code: "UPDATE_TASK_ERROR",
        message: err instanceof Error ? err.message : "Failed to update task",
        suggestion:
          "Re-read the task with get_task, then resend the edit; if it keeps failing, check the task file parses and the store is writable",
      },
    };
  }
}

export async function claimNextTask(
  ctx: OperationContext,
  input: ClaimNextTaskInputType,
): Promise<OperationResult<Task | null>> {
  try {
    // P3 (ticket 6452504d): the claim resolves through the CLAIM ports —
    // remote adapter under mode saas (one versioned agent-claim POST, the
    // server owns selection and the write), the file-backed atomic
    // primitive otherwise. A remote refusal travels verbatim below; it is
    // never worked around with a local fallback or a list-then-PATCH.
    const { store } = resolveClaimPorts(ctx);
    // WHO IS ASKING, and why it is the env var rather than the derived identity:
    // `resolveAgentIdentity()` answers "which pi session wrote this" for ECHO
    // SUPPRESSION (`pi-1479`), which is NOT a board name. Using it here would make
    // a worker unable to claim the ticket delegated to "Ana", because its echo id
    // is `pi-1479`. The board-facing identity is the agent's NAME, and the only
    // place it is stated explicitly is VIBEFLOW_ACTOR — `resolveBoardActor` is
    // that ONE rule, shared with `list_tasks {mine}` (ticket yvoyu610qga983be03cc7uoy).
    //
    // ONE resolver, TWO sources (ticket prrdscuqf4cr1gao81lc6b's rule): env
    // first, then this project's live attach. A worker that attached as Ada can
    // claim without the human also exporting the variable — and the claim SAYS
    // when the attach answered, so the identity is never silently inherited.
    const actor = resolveBoardActor(process.env, { projectDir: ctx.projectDir });
    const me = actor?.name;
    // An UNKNOWN identity still refuses other agents' tickets, and only takes
    // unassigned ones. "I don't know who I am" must not become "so I'll take
    // Ana's work" — that is the guarantee, and a missing env var is the likeliest
    // way to lose it. The refusal below tells the caller to name itself.
    const assigneeFilter = {
      assignee: me ?? "",
      ...(input.override === true ? { allowOtherAssignees: true } : {}),
    };
    if (isDryRun(ctx, input)) {
      // Read-only preview through the port's preview policy — the same
      // roots-first / live-children-fallback rule the live claim applies,
      // but nothing is written.
      const preview = await store.previewClaim(ctx.projectDir, {
        type: input.type,
        user: input.user,
        tag: input.tag,
        ...assigneeFilter,
      });
      if (!preview) {
        // A valid filter that matched nothing is the SAME situation as an
        // empty board, and the dry run must not disagree with the real path:
        // both answer "nothing was claimed" as a success with a null payload.
        return { ok: true, data: null };
      }
      const steps = [
        { code: "DRY_RUN", message: "Task would be claimed" },
      ];
      if (preview.childClaim) {
        steps.push({
          code: "CHILD_CLAIM",
          message: `No todo root was available — this would claim a todo child of ${preview.parentId ?? "(unknown parent)"}.`,
        });
      }
      return {
        ok: true,
        data: preview.task,
        steps,
      };
    }

    // Pre-gate (Stage 2, ADR-0006): INVOCATION-LEVEL over the claim
    // FILTERS — the atomic claim is preserved (no preview-then-update, no
    // reservation protocol). Deny/timeout/garbage/trust-fail BLOCKS.
    const claimGate = await emitBeforeHook(
      ctx,
      ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity("task.claim"), surface: "cli" }),
      "task.claim",
      {
        payload: {
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.user !== undefined ? { user: input.user } : {}),
          ...(input.tag !== undefined ? { tag: input.tag } : {}),
        },
        task: null,
        activityObject: {
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.user !== undefined ? { user: input.user } : {}),
          ...(input.tag !== undefined ? { tag: input.tag } : {}),
        },
        bypass: ctx.hookBypass === true,
        command: "tasks --next",
      },
    );
    if (!claimGate.allowed) {
      const refusal = beforeGateRefusal(claimGate);
      return {
        ok: false,
        error: {
          code: refusal.code,
          message: refusal.message,
          suggestion:
            "The pre-hook refused this claim — fix what the message names (or re-run with --no-verify to bypass loudly). Nothing was claimed.",
        },
      };
    }

    // Delegate to the atomic claim primitive for serialized, race-safe
    // claiming. Roots first, then the explicit child fallback — the SAME
    // revised rule the CLI's --next follows (ticket 4ab7104a), applied here
    // for MCP/CLI parity (ticket 2471abb345fa): only children of live work
    // are fallback-claimable. Never list+update here: that read-then-write
    // races, and the port-boundary race test proves it.
    const claimOpts = {
      type: input.type,
      user: input.user,
      tag: input.tag,
      author: ctx.userId,
      ...assigneeFilter,
    };
    let claimed = await store.claimNextTaskAtomic(ctx.projectDir, {
      ...claimOpts,
      rootsOnly: true,
    });
    let childClaim = false;
    if (!claimed) {
      claimed = await store.claimNextTaskAtomic(ctx.projectDir, claimOpts);
      childClaim = claimed !== null;
    }

    if (!claimed && input.override !== true) {
      // Nothing of MINE — but maybe there is work, held by someone else. Naming
      // them is the difference between "the board is empty" and "three tickets
      // are Ana's", and only one of those is true (ticket ponhyc85).
      const { collectOtherAssignedCandidates } = await import("../claim-eligibility.js");
      const held = collectOtherAssignedCandidates(
        await store.listTasks(ctx.projectDir),
        // Same identity the filter used: an empty string means "nobody", which
        // must still LIST the holders rather than reporting an empty board.
        { assignee: me ?? "", type: input.type, user: input.user, tag: input.tag },
      );
      if (held.length > 0) {
        const holders = [...new Set(held.map((h) => h.agent))];
        return {
          ok: false,
          error: {
            code: "ASSIGNED_TO_OTHER",
            message:
              (me === undefined
                ? "No unassigned work — and this run has no agent identity, so tickets held by someone else are refused."
                : "Nothing assigned to you.") +
              ` ${held.length} todo ticket${held.length === 1 ? " is" : "s are"} held by ` +
              `${holders.join(", ")}: ${held.slice(0, 5).map((h) => h.id).join(", ")}` +
              `${held.length > 5 ? ", …" : ""}.`,
            suggestion:
              (me === undefined
                ? "Set VIBEFLOW_ACTOR to your agent name so the board knows whose work is yours. "
                : "") +
              "Claiming your own work is correct; ask the orchestrator to delegate it to you if it should be yours. `override:true` takes it anyway (only when that agent is gone).",
          },
        };
      }
    }
    if (!claimed) {
      // OWNER DECISION: "no work available" is not an error, and this is the
      // same answer `vibeflow tasks --next --json` gives (ok:true, exit 0,
      // task:null). A `null` payload is the branch an agent reads: an object
      // means claimed, null means there was nothing to claim.
      // NO_TASKS_AVAILABLE is gone — a valid filter that matched nothing
      // lands here too, so it was never a separate situation to report.
      return { ok: true, data: null };
    }

    // After-hook (Stage 1, ADR-0006): a claimed task is a confirmed
    // durable effect. The null (nothing-to-claim) and dry-run paths
    // returned above — no after-emission without an effect.
    // Generic contract (ticket 431ee1c0): the AFTER envelope carries the
    // claimed record as `task` and the claim filters as `activityObject`
    // (same filter shape as the pre-gate input; payload untouched).
    const claimInstructions = await emitAfterHook(
      ctx,
      ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity("task.claim"), surface: "cli" }),
      "task.claim",
      { taskId: claimed.id, from: "todo", to: claimed.status },
      undefined,
      {
        task: claimed,
        activityObject: {
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.user !== undefined ? { user: input.user } : {}),
          ...(input.tag !== undefined ? { tag: input.tag } : {}),
        },
      },
    );
    const claimGateInstructions =
      claimGate.allowed && claimGate.instructions.length > 0
        ? claimGate.instructions
        : [];
    // Needs-attention notification (owner round 2 — see core/attention.ts):
    // a claim onto a flagged task surfaces the flag + reason comment, or
    // the agent starts work blind. One notice in the payload, one dynamic
    // instruction line — the shipped hook defaults stay untouched.
    const claimAttention = attentionClaimAlert(claimed, claimed.id);
    const claimAttentionSteps = claimAttention ? [claimAttention.notice] : [];
    // WHICH SOURCE ANSWERED (ticket prrdscuqf4cr1rgwao81lc6b): an identity read
    // from this project's attach is a NAME the process did not state itself, so
    // the claim says so. Env-sourced claims stay byte-identical to before —
    // there is nothing mysterious about the variable the caller exported.
    const claimIdentitySteps: { code: string; message: string }[] =
      actor?.source === "attach"
        ? [
            {
              code: IDENTITY_NOTICE_CODE,
              message:
                `identity: attach — claimed as ${actor.name}, the live attach in this project ` +
                "(VIBEFLOW_ACTOR is unset, so the attach named this process).",
            },
          ]
        : [];
    const claimAttentionInstructions = claimAttention
      ? [claimAttention.instruction]
      : [];
    const withClaimHooks = (
      r: OperationResult<Task | null>,
    ): OperationResult<Task | null> => {
      const merged = [
        ...claimGateInstructions,
        ...claimInstructions,
        ...claimAttentionInstructions,
      ];
      return merged.length > 0 ? { ...r, instructions: merged } : r;
    };
    if (!childClaim)
      return withClaimHooks({
        ok: true,
        data: claimed,
        ...(claimAttentionSteps.length > 0 || claimIdentitySteps.length > 0
          ? { steps: [...claimIdentitySteps, ...claimAttentionSteps] }
          : {}),
      });
    // Unambiguous on the wire (as `notices`): this run claimed a CHILD,
    // not a root — name the parent so the agent knows which unit it sliced
    // off, mirroring the CLI's CHILD CLAIM line. (Single-purpose parent
    // lookup, inlined: the canonical `getParentId` lives in core/tasks.js,
    // which operation modules must not import.)
    const parentId =
      (claimed.links ?? []).find((l) => l.type === "parent")?.taskId ??
      "(unknown parent)";
    return withClaimHooks({
      ok: true,
      data: claimed,
      steps: [
        {
          code: "CHILD_CLAIM",
          message: `No todo root was available — claimed a todo child of ${parentId}.`,
        },
        ...claimIdentitySteps,
        ...claimAttentionSteps,
      ],
    });
  } catch (err) {
    // A remote refusal travels VERBATIM (same rule as the read ops): the
    // code names the actual failure (REMOTE_CLAIM_UNSUPPORTED for an old
    // server, E_NOT_AUTHENTICATED, scope, transport) — never relabelled to
    // a catch-all that would hide the recovery.
    if (isRemoteReadError(err)) {
      return {
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.suggestion ? { suggestion: err.suggestion } : {}),
          ...(err.retryable !== undefined ? { retryable: err.retryable } : {}),
        },
      };
    }
    return {
      ok: false,
      error: {
        code: "CLAIM_TASK_ERROR",
        message: err instanceof Error ? err.message : "Failed to claim task",
        suggestion:
          "List the board (list_tasks) to see what is still todo, then claim_next_task again — an empty board is a success with a null payload, not this error",
      },
    };
  }
}
