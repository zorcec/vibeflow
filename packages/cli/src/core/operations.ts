/**
 * MCP Operations Layer
 *
 * Thin wrappers over core functions that MCP tools call.
 * These operations handle context resolution (projectDir, mode, userId)
 * and delegate to the existing core functions.
 * P1 shape (ticket 3d613068): the local record operations (list / get /
 * create / update / claim / comment / attach) live in `core/operations/`
 * and run against the async `TaskStore` ports; this file stays the
 * compatibility barrel and keeps the operations that a later phase extracts
 * (verify engine, sync, kanban lifecycle, guide).
 */
import { z } from "zod";
import { resolve } from "node:path";
import { getCurrentBranch, getProjectName } from "./config.js";
import { fetchNotifications, type FetchResult } from "./notifications-fetch.js";

// ── Context ────────────────────────────────────────────────────────────────

/**
 * P1 ports (ticket 3d613068): migrated operations resolve their storage
 * through `store`/`artifacts` (see `resolveOperationPorts` in
 * `core/task-store.ts`) instead of importing `core/tasks.js` /
 * `comments.js` / `files.js` directly. Both are optional: an absent port
 * resolves to the shared local adapter, so every existing context
 * construction site (MCP server, chat-MCP, tests) keeps working unchanged
 * and no wire behaviour moves with the wiring.
 */
import type {
  LocalArtifactStore,
  TaskStore,
} from "./task-store.js";
import type { HookScope } from "./hooks/emit.js";

export interface OperationContext {
  projectDir: string;
  mode: "local" | "saas";
  userId?: string;
  workspaceId?: string;
  dryRun?: boolean;
  /**
   * Stage 2 pre-hook bypass (ticket wla7ci2wzbgaj5dqsrvh1j4o, ADR-0006):
   * set by `--no-verify` (local CLI + local stdio MCP scope only).
   * Skips the pre-gate LOUDLY (HOOK_BYPASSED notice + append-only local
   * audit record); after-hooks still run.
   */
  hookBypass?: boolean;
  /**
   * Invocation-scoped hook identity (ADR-0007): set once per tool
   * invocation by the CLI `toolAction` wrapper / the MCP dispatch, read by
   * the owning operation for every emit in that invocation. Absent in
   * direct unit-test callers — operations fall back to
   * `ctx.hookScope ?? createHookScope({ tool: defaultToolForActivity(activity), surface: "cli" })`.
   */
  hookScope?: HookScope;
  /**
   * Per-call board scope (ticket cjdk7c1otcw1ugrhgnqwjttt): the optional
   * `boardId` an MCP tool input carried, copied onto a per-invocation
   * context by `invokeManifestTool` (never written onto the shared server
   * context, so concurrent calls cannot see each other's board). When set,
   * the remote ports resolve to the adapter bound to THIS board and every
   * request of this call carries `X-Vibeflow-Scope: <boardId>` instead of
   * the project pointer's board. Absent → today's behaviour byte-for-byte.
   */
  boardId?: string;
  store?: TaskStore;
  artifacts?: LocalArtifactStore;
  /**
   * Per-call MCP progress sender (ticket znk1bgzuuidb4156mrc3gzi0): set
   * by `invokeManifestTool` when the client sent a `_meta.progressToken`
   * (pi resets its per-request timeout on EVERY `notifications/progress`
   * message — that is what keeps a long `pull` export alive), read by
   * operations that run long enough to need it. Absent on direct callers,
   * the chat-MCP surface, and clients that do not ask — then nothing
   * sends and behaviour is unchanged.
   */
  onProgress?: (message: string, opts?: { force?: boolean }) => void;
}

// ── Result wrapper ─────────────────────────────────────────────────────────

/**
 * A note about work that is NOT a failure but the caller must know about: a
 * dry-run preview ("nothing was written"), a post-review auto-commit report,
 * "there was nothing to push".
 *
 * This is the same `{code, message}` shape the CLI puts on its `notices`
 * array, so one parser reads both surfaces. It is deliberately NOT the online
 * board's `warning` passthrough, which is a bare server-provided STRING.
 */
export interface OperationNotice {
  code: string;
  message: string;
}

/** The refusal half of `OperationResult`, named so a helper can return one. */
export interface OperationError {
  code: string;
  message: string;
  retryable?: boolean;
  suggestion?: string;
}

/**
 * P1 shape (ticket 3d613068): a DISCRIMINATED union — success carries data,
 * failure carries error, never both. The `data?: never` / `error?: never`
 * arms are what keep every existing reader compiling: `result.data` and
 * `result.error` stay accessible without narrowing, while `result.ok`
 * narrows the payload exactly. Wire-identical: the MCP envelope
 * (`successPayload` in src/mcp/server.ts) and the CLI renderers read the
 * same fields they always did.
 */
export type OperationResult<T> =
  | {
      ok: true;
      data?: T;
      error?: never;
      /**
       * Named `steps` INTERNALLY and on purpose: it is this layer's own vocabulary
       * and several call sites read it. The MCP wire key it serialises to is
       * `notices` (see `successPayload` in src/mcp/server.ts) — the rename is a
       * wire change only, so the two surfaces say `notices` to a consumer while
       * this file keeps the name it always had.
       */
      steps?: OperationNotice[];
      /**
       * After-hook instructions (Stage 1, ADR-0006): 0..n strings the
       * owning operation's after-hook returned. Carried here so the CLI
       * renderers (human stderr + `--json` payload) and the local MCP
       * serialization (`successPayload`) all read one field. Absent (not
       * empty) when no hook ran — one parser, no shape change.
       */
      instructions?: string[];
    }
  | {
      ok: false;
      data?: never;
      error: OperationError;
      steps?: OperationNotice[];
      instructions?: string[];
    };

// ── Task resolution (the one existence check) ─────────────────────────────

/**
 * P1 home for resolution (ticket 3d613068): the resolver, its result type
 * and the shared `TASK_NOT_FOUND` suggestion live in
 * `core/operations/resolution.ts` and are re-exported here so the manifest,
 * the drift tests and every existing importer keep reading them from this
 * module unchanged.
 */
export {
  TASK_NOT_FOUND_SUGGESTION,
  resolveTaskOrRefusal,
  type TaskResolution,
} from "./operations/resolution.js";

/**
 * The `suggestion` `verify_task` falls back to when the verify engine's own
 * `VerifyError` carries none. It is a fallback, not a per-code table: the
 * engine's codes are NOT renamed and its own text always wins. Without it the
 * passthrough in `verifyTaskOp` forwarded the absence, and the README's
 * "every tool-level refusal carries a `suggestion`" had a reachable exception
 * (`E_NO_SELECTOR`, `E_AUTH_EXPIRED`, `E_AUTH_CORRUPT`, `E_APP_NOT_RUNNING`,
 * `E_NAVIGATION_FAILED`, `E_CANCELLED`).
 */
export const VERIFY_ERROR_SUGGESTION =
  "The verify engine refused before it could check anything — read `message` for the input it is missing, supply it (re-annotate the task if that input is not one you can set here), then run verify_task again";


// ── Dry run ────────────────────────────────────────────────────────────────

/**
 * A dry run is requested by EITHER the operation context (HTTP/SDK callers)
 * or the per-call tool input. Reading only ctx.dryRun let the MCP tools
 * advertise a `dryRun` input that was silently ignored, so a preview
 * performed a real write. Both sources must be honoured.
 */
export function isDryRun(
  ctx: OperationContext,
  input: { dryRun?: boolean },
): boolean {
  return ctx.dryRun === true || input.dryRun === true;
}
// ── Input schemas ──────────────────────────────────────────────────────────
// Canonical home is `@vibeflow-tools/api-core` (P4a decision (B): both the
// local and the hosted surface consume the same schemas); imported for the
// run functions below and re-exported so the manifest, the CLI and the
// drift tests keep importing from this module unchanged.
import {
  AddCommentInput,
  type AddCommentInputType,
  AttachFileInput,
  type AttachFileInputType,
  ClaimNextTaskInput,
  type ClaimNextTaskInputType,
  CreateTaskInput,
  type CreateTaskInputType,
  GetFileInput,
  type GetFileInputType,
  GetIntegrationGuideInput,
  type GetIntegrationGuideInputType,
  GetNotificationsInput,
  type GetNotificationsInputType,
  GetProjectInput,
  type GetProjectInputType,
  GetTaskInput,
  type GetTaskInputType,
  DelegateTaskInput,
  type DelegateTaskInputType,
  ListAgentsInput,
  type ListAgentsInputType,
  ListBoardsInput,
  type ListBoardsInputType,
  ListTasksInput,
  type ListTasksInputType,
  PullInput,
  type PullInputType,
  StartKanbanInput,
  type StartKanbanInputType,
  SteerAgentInput,
  type SteerAgentInputType,
  UpdateTaskInput,
  type UpdateTaskInputType,
  VerifyTaskInput,
  type VerifyTaskInputType,
} from "@vibeflow-tools/api-core";
export {
  AddCommentInput,
  type AddCommentInputType,
  AttachFileInput,
  type AttachFileInputType,
  ClaimNextTaskInput,
  type ClaimNextTaskInputType,
  CreateTaskInput,
  type CreateTaskInputType,
  GetFileInput,
  type GetFileInputType,
  GetIntegrationGuideInput,
  type GetIntegrationGuideInputType,
  GetNotificationsInput,
  type GetNotificationsInputType,
  GetProjectInput,
  type GetProjectInputType,
  GetTaskInput,
  type GetTaskInputType,
  DelegateTaskInput,
  type DelegateTaskInputType,
  ListAgentsInput,
  type ListAgentsInputType,
  ListBoardsInput,
  type ListBoardsInputType,
  ListTasksInput,
  type ListTasksInputType,
  PullInput,
  type PullInputType,
  StartKanbanInput,
  type StartKanbanInputType,
  SteerAgentInput,
  type SteerAgentInputType,
  UpdateTaskInput,
  type UpdateTaskInputType,
  VerifyTaskInput,
  type VerifyTaskInputType,
};

// pickTaskFields moved to `core/operations/tasks.ts` (re-exported below).


// attachOmissionCounts moved to `core/operations/files.ts`.

// isAddrInUse moved to `core/operations/kanban.ts` with startKanban.

// ── Operations ─────────────────────────────────────────────────────────────

// listTasks moved to `core/operations/tasks.ts` (re-exported below).

// getTask moved to `core/operations/tasks.ts` (re-exported below).

/**
 * The project the server is attached to. `root` is always the startup-resolved
 * ctx.projectDir — accepting a root as input would break Model 1's invariant
 * that a tool can only *discover* the project, never retarget the server.
 */
export interface ProjectInfo {
  root: string;
  name: string;
  branch: string | null;
  mode: "local" | "saas";
}

export async function getProject(
  ctx: OperationContext,
  _input?: GetProjectInputType,
): Promise<OperationResult<ProjectInfo>> {
  // Mirror W2's `initialize` (mcp/server.ts): resolve once, then derive
  // name/branch from the same absolute path, so the handshake announcement
  // and this tool always report identical values.
  const abs = resolve(ctx.projectDir);
  const { emitReadHook } = await import("./hooks/emit.js");
  const readInstructions = await emitReadHook(ctx, ctx.hookScope, "get_project", {});
  return {
    ok: true,
    data: {
      root: abs,
      name: getProjectName(abs),
      branch: getCurrentBranch(abs),
      mode: ctx.mode,
    },
    ...(readInstructions.length > 0 ? { instructions: readInstructions } : {}),
  };
}

// createTask moved to `core/operations/tasks.ts` (re-exported below).

/**
 * The project's notification feed (`get_notifications`, ticket ae96cee7):
 * create/update/claim/delete/comment/verify events newer than `since`.
 *
 * Read-only and CLI-only (api-core's CLI_ONLY_MCP_TOOLS): the feed lives in
 * the caller's project — its own `.vibeflow/notifications.jsonl`, or the board
 * that project is linked to — so a hosted server has nothing to read. The
 * backend follows `ctx.mode`, which the MCP boundary refreshes per call from
 * the project's own credential. A refusal (an explicit online read on an
 * unlinked/invalid target, an unreachable or malformed answer) is returned
 * as-is, never downgraded to a different feed.
 */
export async function getNotifications(
  ctx: OperationContext,
  input: GetNotificationsInputType,
): Promise<OperationResult<Omit<FetchResult, "ok">>> {
  const result = await fetchNotifications(ctx.projectDir, {
    target: input.target ?? (ctx.mode === "saas" ? "online" : "local"),
    ...(input.since !== undefined ? { since: input.since } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  if (!result.ok) {
    return { ok: false, error: { code: result.code, message: result.message } };
  }
  // The envelope's own `ok` replaces the fetch union's discriminator, so the
  // payload is the feed alone — the same keys the CLI's --json prints.
  const { ok: _ok, ...data } = result;
  return { ok: true, data };
}

// updateTask moved to `core/operations/tasks.ts` (re-exported below).

// claimNextTask moved to `core/operations/tasks.ts` (re-exported below).

// addComment moved to `core/operations/comments.ts` (re-exported below).

// attachFile moved to `core/operations/files.ts` (re-exported below).
// REMOVED (ticket 53b622fc, BREAKING): exportPrompt — the whole-board
// prompt exporter — was deleted with its export_prompt tool. Its single-task
// read is covered by get_task and its human render by `vibeflow tasks --get`
// (both via renderTaskForAgent in core/tasks.ts, which stays: the CLI
// display paths still use it). Callers needing the old
// multi-task dump: loop get_task over the ids from list_tasks.

// verifyTaskOp / inspectVerificationEvidence live in
// `core/operations/verify.ts` (re-exported below, P7 verify increment).


export const PushTasksInput = z.object({
  workspace: z.string().optional(),
  keepLocalFiles: z.boolean().default(true),
  dryRun: z.boolean().default(false),
});
export type PushTasksInputType = z.infer<typeof PushTasksInput>;

/**
 * Pull the online board into the local task store (the MCP spelling of
 * `vibeflow pull`). Additive and never destructive: the merge adds missing
 * tasks, merges conflicting fields (local wins unless `preferRemote`,
 * except `status`, which follows the remote record unless `preferLocal`),
 * and deletes nothing. `out` redirects the write target to another project
 * root; omit it to pull into the server's own project.
 */
export async function pullFromBoard(
  ctx: OperationContext,
  input: PullInputType,
): Promise<OperationResult<unknown>> {
  if (isDryRun(ctx, input)) {
    // Preview WITHOUT touching the network or the store: the counts a real
    // pull would report cannot be known without fetching the archive, so the
    // preview names the board selection it would pull from instead of
    // inventing numbers. Anything that would write answers this way.
    return {
      ok: true,
      data: {
        dryRun: true,
        board: input.board ?? null,
        out: input.out ?? null,
        preferRemote: input.preferRemote === true,
        preferLocal: input.preferLocal === true,
      },
      steps: [{ code: "DRY_RUN", message: "Pull would run" }],
    };
  }
  try {
    const { pull } = await import("../commands/pull.js");
    // silent: stdout is the JSON-RPC channel over MCP stdio — the human
    // lines pull() prints would corrupt the protocol stream.
    const result = await pull(ctx.projectDir, {
      board: input.board,
      out: input.out,
      preferRemote: input.preferRemote,
      preferLocal: input.preferLocal,
      dryRun: false,
      json: true,
      silent: true,
      ...(ctx.hookBypass === true ? { hookBypass: true as const } : {}),
      // Batch boundaries + streamed bytes → progress notifications when
      // the client asked for them (ticket znk1bgzuuidb4156mrc3gzi0).
      ...(ctx.onProgress ? { onProgress: ctx.onProgress } : {}),
    });
    // pull() returns void on early exits (no login, no board selected).
    // Normalise to an object so the success envelope is always
    // serialisable — JSON.stringify(undefined) is undefined, which would
    // violate the MCP TextContent contract (text: string).
    return { ok: true, data: (result ?? {}) as Record<string, unknown> };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "PULL_ERROR",
        message: err instanceof Error ? err.message : "Failed to pull the board",
        suggestion:
          "Check the backend is reachable and you are logged in (vibeflow login); nothing was written, so retry",
      },
    };
  }
}

export async function pushTasks(
  ctx: OperationContext,
  input: PushTasksInputType,
): Promise<OperationResult<unknown>> {
  try {
    const { push } = await import("../commands/push.js");
    const result = await push(ctx.projectDir, {
      workspace: input.workspace,
      keepLocalFiles: input.keepLocalFiles,
      dryRun: input.dryRun,
      ...(ctx.hookBypass === true ? { hookBypass: true as const } : {}),
    });
    // push() is typed Promise<PushResult | void> and returns void on early
    // exits (nothing to push, local mode, missing login). Normalise to an
    // object so the success envelope is always serialisable —
    // JSON.stringify(undefined) is undefined, which would violate the MCP
    // TextContent contract (text: string).
    return { ok: true, data: result ?? {} };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "PUSH_TASKS_ERROR",
        message: err instanceof Error ? err.message : "Failed to push tasks",
        suggestion:
          "Check the backend is reachable and you are logged in (vibeflow login); nothing was pushed, so retry",
      },
    };
  }
}

// startKanban moved to `core/operations/kanban.ts` (re-exported below,
// P7 kanban increment): the `kanban` CLI and the `start_kanban` MCP tool
// share the one injectable implementation there.

/**
 * The overlay/bookmarklet integration instructions — the content of the
 * `/inject` page, as text.
 *
 * Works whether or not the server is running. When it is not, the guide is
 * still returned (built against the default port) but carries an explicit
 * `serverRunning: false` and a note telling the caller to run `start_kanban`
 * first, so a client never mistakes a hypothetical URL for a live one.
 */
export async function getIntegrationGuide(
  ctx: OperationContext,
  _input: GetIntegrationGuideInputType,
): Promise<OperationResult<unknown>> {
  try {
    const { getKanbanInstance, guideText, DEFAULT_KANBAN_PORT } = await import(
      "../server/kanban-server.js"
    );
    const { buildIntegrationGuide, resolveDisplayUrl } = await import(
      "../server/startup-guide.js"
    );
    const instance = getKanbanInstance();
    // Running -> the live instance's real URLs. Not running -> the default
    // port, flagged, so the caller knows to start the server first.
    const guide = instance
      ? instance.guide
      : buildIntegrationGuide(
          resolveDisplayUrl("localhost", DEFAULT_KANBAN_PORT),
        );
    const { emitReadHook } = await import("./hooks/emit.js");
    const readInstructions = await emitReadHook(ctx, ctx.hookScope, "get_integration_guide", {});
    return {
      ok: true,
      ...(readInstructions.length > 0 ? { instructions: readInstructions } : {}),
      data: {
        serverRunning: !!instance,
        url: guide.url,
        localUrl: guide.localUrl,
        kanbanUrl: guide.kanbanUrl,
        taskApiUrl: guide.taskApiUrl,
        overlayScriptUrl: guide.overlayScriptUrl,
        injectUrl: guide.injectUrl,
        guide,
        instructions: guideText(guide, !!instance),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "INTEGRATION_GUIDE_ERROR",
        message:
          err instanceof Error
            ? err.message
            : "Failed to build the integration guide",
        suggestion:
          "This is a read-only tool; retry it, and check the project directory if it keeps failing",
      },
    };
  }
}

// ── P1 re-exports ──────────────────────────────────────────────────────────
//
// The migrated local operations. `core/operations.ts` stays the
// compatibility barrel: the P0 registry callable bindings, the manifest
// and every existing importer keep resolving these symbols here.
export {
  listBoards,
} from "./operations/boards.js";
export {
  listTasks,
  listAllTasksForCli,
  getTask,
  createTask,
  updateTask,
  claimNextTask,
  pickTaskFields,
} from "./operations/tasks.js";
export type { ListAllTasksInput } from "./operations/tasks.js";
export { addComment } from "./operations/comments.js";
export {
  deleteTaskOperation,
  type DeletePlanRow,
  type DeletePreview,
  type DeleteTaskData,
  type DeleteTaskError,
  type DeleteTaskInput,
  type DeleteTaskResult,
} from "./operations/delete.js";
export {
  attachFile,
  attachStandalone,
  getFile,
  type AttachSourceInput,
  type AttachStandaloneInput,
  type AttachStandaloneData,
  type GetFileData,
} from "./operations/files.js";
export {
  commitTaskPathsOperation,
  tryAutoPush,
  type CommitTaskPathsInput,
  type CommitAutoPushReport,
  type CommitTaskPathsData,
  type CommitTaskPathsError,
  type CommitTaskPathsResult,
} from "./operations/git.js";
export {
  getChangelog,
  getOpenApiDocument,
  manageTelemetry,
  linkCommitAuthors,
  type GetChangelogInput,
  type GetChangelogData,
  type GetChangelogResult,
  type GetOpenApiDocumentInput,
  type GetOpenApiDocumentData,
  type GetOpenApiDocumentResult,
  type TelemetryAction,
  type ManageTelemetryInput,
  type ManageTelemetryData,
  type ManageTelemetryResult,
  type LinkCommitAuthorsInput,
  type LinkCommitAuthorsData,
  type LinkCommitAuthorsResult,
} from "./operations/auxiliary.js";
export {
  normalizeTaskStore,
  reindexTaskSortKeys,
  type NormalizeTaskStoreInput,
  type NormalizeTaskStoreData,
  type NormalizeTaskStoreResult,
  type ReindexTaskSortKeysInput,
  type ReindexPatchView,
  type ReindexTaskSortKeysData,
  type ReindexTaskSortKeysResult,
} from "./operations/maintenance.js";
export {
  startServer,
  startMcpTransport,
  type ServeFn,
  type StartServerInput,
  type StartServerData,
  type StartServerResult,
  type McpRunFn,
  type StartMcpTransportInput,
  type StartMcpTransportData,
  type StartMcpTransportResult,
} from "./operations/server.js";
export {
  readPageText,
  readPageDom,
  type ReadPageTextRunner,
  type ReadPageTextInput,
  type BrowserDomAnswer,
  type RequestBrowserDomFn,
  type ReadPageDomRunner,
  type ReadPageDomInput,
} from "./operations/chat.js";
export {
  verifyTaskOp,
  inspectVerificationEvidence,
  type VerifyEngineFn,
  type VerifyCommentFn,
  type VerifyTaskPorts,
  type EvidenceQueryTool,
  type InspectVerificationEvidenceInput,
  type InspectVerificationEvidencePorts,
} from "./operations/verify.js";
export {
  startKanban,
  type StartKanbanOpInput,
  type StartKanbanCliOptions,
  type StartKanbanPorts,
} from "./operations/kanban.js";
export {
  delegateTask,
  listAgentsOp,
  steerAgent,
  type DelegateTaskOperationResult,
  type ListAgentsOperationResult,
  type SteerAgentOperationResult,
} from "./operations/agents.js";
