/**
 * MCP Server Factory
 *
 * Creates an McpServer instance with all 11 tools registered.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
  OperationContext,
  OperationNotice,
  OperationResult,
} from "../core/operations.js";
import { getGitUser } from "../core/git-user.js";
import { getCurrentBranch, getProjectName } from "../core/config.js";
import { resolve } from "node:path";
import { CLI_VERSION } from "../version.js";
import { manifest } from "./manifest.js";
import { capture } from "../telemetry.js";
import {
  appendConfirmedNotification,
  notificationIdentity,
} from "../core/notifications.js";
import type { ToolInvocationHandle } from "../core/hooks/invocation.js";
import {
  resolveProjectAuthCached,
  type ProjectAuth,
} from "../auth/project-auth.js";

// ── Tool Registration ──────────────────────────────────────────────────────

export function createMcpServer(
  projectDir: string,
  mode: "local" | "saas" = "local",
): McpServer {
  // W2: the handshake names the resolved absolute root — a client can tell
  // which project it is about to mutate from `initialize` alone.
  const abs = resolve(projectDir);
  const branch = getCurrentBranch(abs);
  const server = new McpServer(
    { name: "vibeflow", version: CLI_VERSION },
    {
      instructions: `Project root: ${abs} (name: ${getProjectName(abs)}, branch: ${branch ?? "none"}, mode: ${mode})`,
    },
  );

  const ctx: OperationContext = { projectDir: abs, mode, userId: getGitUser(abs).name };
  // P2 (ticket d7b9dc13, ADR-0005): the pinned session target. A stdio
  // session is bound at startup to one board (the project pointer then),
  // one API base, and one absolute root. Auth is re-resolved per call
  // through the mtime-checked cache, so login/logout take effect without
  // a restart; when the live board/API no longer matches the pinned one
  // the session REFUSES with SESSION_TARGET_CHANGED instead of silently
  // continuing against a different board/store. The state object is
  // per-server (created here, closed over by the handlers below) so a
  // restart starts unpinned.
  const session: McpSessionState = {};

  for (const tool of manifest) {
    // registerTool (not the deprecated tool() shape overload): tool.schema
    // is strict, so an unrecognized field is REFUSED with -32602 instead of
    // silently stripped — the same accept-nothing-unknown rule as the CLI's
    // `unknown option` refusal (ticket 48c89cc8). tool.input (the shape)
    // stays the introspection surface for drift/parity tests.
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.schema,
        annotations: tool.annotations,
      },
      async (
        input: unknown,
        extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
      ) => invokeManifestTool(tool, ctx, input, session, extra),
    );
  }

  return server;
}

/**
 * The pinned target of one stdio MCP session (ticket d7b9dc13, ADR-0005).
 *
 * `frozen` is captured on the session's FIRST tool call and never updated:
 * boardId the project pointer's board then (`null` = no pointer — the
 * project resolves local), apiBase the API host then, root the absolute
 * project dir. Every later call compares the LIVE target against it.
 *
 * What changed for project-scoped auth: login/logout mid-session take
 * effect WITHOUT a restart, so `mode` is no longer a compared dimension
 * (it is derived from the project's own pointer + credential) and a
 * null↔board transition is a login/logout, not a retarget — the
 * credential read is always scoped to the pinned root, so a different
 * project's credential is unreachable by construction. What still
 * refuses with SESSION_TARGET_CHANGED: a board-A→board-B switch (the
 * pointer was rewritten to a different board mid-session) or an API
 * host change. A pointer with no credential is NOT a silent local
 * fallback — it refuses with NOT_CONNECTED naming the login command.
 *
 * Never token bytes, so a same-target token refresh (rotation without a
 * board change) keeps working. Root needs no comparison: the factory
 * pins an absolute dir per server and the context is never re-resolved.
 */
export interface McpSessionTarget {
  mode: "local" | "saas";
  /** Saved workspace board at pin time; null = none saved; undefined = unknown. */
  boardId: string | null | undefined;
  apiBase: string;
  root: string;
}

export interface McpSessionState {
  frozen?: McpSessionTarget;
}

/** Refusal when the project declares a board but holds no credential. */
function notConnectedError(projectDir: string, boardId: string): OperationResult<never> {
  return {
    ok: false,
    error: {
      code: "NOT_CONNECTED",
      message: `Not connected — this project is linked to board ${boardId} but has no credential. Run \`vibeflow login\` in ${projectDir} to link it.`,
      suggestion:
        `Run \`vibeflow login --project ${projectDir}\`, then retry the call`,
      retryable: false,
    },
  };
}

/** Refusal when the live target differs from the pinned session target. */
function sessionTargetChangedError(detail: string): OperationResult<never> {
  return {
    ok: false,
    error: {
      code: "SESSION_TARGET_CHANGED",
      message: `MCP session target changed (${detail}) — restart the session against the intended board instead of continuing here`,
      suggestion:
        "Restart `vibeflow mcp --project <dir>` after the intended login/workspace/API configuration is in place, then retry the call",
      retryable: false,
    },
  };
}

/**
 * Pin on first call, refuse on proven retarget afterwards. The live auth
 * is re-resolved per call through the mtime-checked cache — those reads
 * ARE the per-call refresh (a cached mode here would be the "reuse
 * startup mode" mutation this exists to kill), so `login`/`logout` take
 * effect without restarting the server. On success the caller's context
 * mode is refreshed to the live mode before the tool runs.
 */
async function checkSessionTarget(
  ctx: OperationContext,
  state: McpSessionState,
): Promise<
  | { auth: ProjectAuth; refusal?: undefined }
  | { auth?: undefined; refusal: OperationResult<never> }
> {
  // Project-scoped (ADR-0005): the pinned root's pointer + credential,
  // never the global token. The mtime cache re-reads only when either
  // file moved, so login/logout land mid-session with no restart.
  const auth = await resolveProjectAuthCached(ctx.projectDir);
  if (auth.unlinked) {
    return {
      refusal: notConnectedError(
        auth.projectDir,
        auth.workspaceId ?? "(unknown)",
      ),
    };
  }
  const live: McpSessionTarget = {
    mode: auth.mode,
    boardId: auth.workspaceId,
    apiBase: auth.apiUrl,
    root: resolve(ctx.projectDir),
  };
  // Pin on first call — then fall through to the comparison below, so a
  // retarget that lands between server startup and the first tool call
  // refuses on that first call instead of being adopted as the baseline.
  if (!state.frozen) {
    state.frozen = { ...live };
  }
  const frozen = state.frozen;
  if (live.apiBase !== frozen.apiBase) {
    return {
      refusal: sessionTargetChangedError(
        `API base ${frozen.apiBase} → ${live.apiBase}`,
      ),
    };
  }
  // Board-A → board-B refuses. null ↔ board is a login/logout in this
  // project (allowed — the credential read cannot leave the pinned
  // root), never a silent adoption of a foreign store.
  if (
    live.boardId !== null &&
    live.boardId !== undefined &&
    frozen.boardId !== null &&
    frozen.boardId !== undefined &&
    live.boardId !== frozen.boardId
  ) {
    const show = (b: string | null) => (b === null ? "(none)" : b);
    return {
      refusal: sessionTargetChangedError(
        `board ${show(frozen.boardId)} → ${show(live.boardId)}`,
      ),
    };
  }
  return { auth };
}

/**
 * Append the invocation's ONE local notification (ticket ecba6126),
 * projected from the confirmed effect the tool's operation recorded on the
 * boundary scope — the SAME activity + payload the after-hook narrates. A
 * tool with no confirmed activity (reads, dry-runs, refusals) writes
 * nothing, and the projection itself decides what is not actionable
 * (`push`/`pull` → no event).
 *
 * A failure is swallowed: a notification must never fail the tool call it
 * describes. Every MCP transport dispatches through `invokeManifestTool`, so
 * this is the one append site for the surface.
 */
function recordToolNotification(
  handle: ToolInvocationHandle,
  ctx: OperationContext,
): void {
  if (handle.confirmed.length === 0) return;
  // Same identity rule as the CLI boundary (ticket kzxaq0fd): the actor keeps
  // the historical "agent" default; the `agent` field is stamped only when
  // `$VIBEFLOW_ACTOR` explicitly names this agent, so the follower can
  // suppress its OWN writes without suppressing a peer's.
  const identity = notificationIdentity();
  try {
    // One event per confirmed EFFECT (see the CLI boundary).
    for (const effect of handle.confirmed) {
      appendConfirmedNotification(ctx.projectDir, effect, identity);
    }
  } catch {
    /* a notification must never fail a tool call */
  }
}

/**
 * Run one manifest tool with the shared telemetry + result envelope
 * (ticket 4e942bed telemetry, ticket 0847833f reuse). Extracted from
 * the registration loop above with zero behavior change so the
 * chat-MCP server (agent chat, per-session approval gate) invokes
 * tools byte-identically to the stdio/HTTP servers — never a second
 * call site to drift.
 */
export async function invokeManifestTool(
  tool: (typeof manifest)[number],
  ctx: OperationContext,
  input: unknown,
  // P2 (ticket d7b9dc13): the stdio server passes its per-server session
  // state; every other caller (chat-MCP, HTTP, unit tests with hand-built
  // contexts) omits it and keeps the historical pass-through behaviour.
  // Scoping the refusal to real sessions keeps ambient credentials on a
  // dev box from flipping hand-built test contexts into false retargets.
  session?: McpSessionState,
  // Ticket znk1bgzuuidb4156mrc3gzi0: the dispatch's per-call extra carries
  // the client's `_meta.progressToken` and the notification sender; only
  // the stdio/HTTP registration passes it (same pass-through rule as
  // `session` — chat-MCP and hand-built callers simply send no progress).
  extra?: RequestHandlerExtra<ServerRequest, ServerNotification>,
) {
  if (session) {
    const checked = await checkSessionTarget(ctx, session);
    if (checked.refusal) {
      capture("command_run", {
        surface: "mcp",
        tool: tool.name,
        command: tool.cliRef.command,
        ok: checked.refusal.ok,
      });
      return formatResult(checked.refusal);
    }
    // Login/logout take effect without a restart: the context rides the
    // live mode from here, so tools read the board (or the local store)
    // the project currently resolves to.
    ctx.mode = checked.auth.mode;
  }
  // Hook invocation boundary (ADR-0007 §9): one scope per tool call — the
  // owning operations emit their per-effect hooks from `ctx.hookScope`,
  // so MCP `create_task` fires `create_task.*` while the same operation
  // through the CLI fires `tasks.*`. The trailing finish is the
  // null-activity net (reads narrate here when the operation did not).
  const { beginToolInvocation, finishToolInvocation } = await import(
    "../core/hooks/invocation.js"
  );
  const handle = beginToolInvocation({ tool: tool.name, surface: "mcp" });
  const ambientScope = ctx.hookScope;
  ctx.hookScope = handle.scope;
  handle.target = { projectDir: ctx.projectDir, mode: ctx.mode };
  // Per-call board scope (ticket cjdk7c1otcw1ugrhgnqwjttt): the optional
  // `boardId` input rides onto a SHALLOW COPY of the context, never onto the
  // shared per-server ctx — concurrent calls must not see each other's board.
  // The strict schema already refused an unknown `boardId` before we get
  // here, so only a tool that DECLARES the field can carry one.
  const callBoardId =
    typeof input === "object" && input !== null
      ? (input as { boardId?: unknown }).boardId
      : undefined;
  // Per-call progress (ticket znk1bgzuuidb4156mrc3gzi0): pi sends
  // `_meta.progressToken` and resets its per-request timeout on EVERY
  // notifications/progress message — the pull tool's streamed bytes and
  // batch boundaries ride it so a long export never hits the 60 s default.
  // Throttled to ≥800 ms between sends (a chunked read must not spam the
  // wire); `force` lands batch boundaries unconditionally. No token → no
  // notifications, behaviour unchanged. Like `boardId`, this lives on a
  // per-call COPY of the context, never on the shared server ctx.
  const progressToken = extra?._meta?.progressToken;
  const sendProgress = extra?.sendNotification.bind(extra);
  let progressSeq = 0;
  let lastProgressAt = 0;
  const onProgress =
    progressToken === undefined ||
    progressToken === null ||
    sendProgress === undefined
      ? undefined
      : (message: string, progressOpts?: { force?: boolean }) => {
          const now = Date.now();
          if (progressOpts?.force !== true && now - lastProgressAt < 800) return;
          lastProgressAt = now;
          void sendProgress({
            method: "notifications/progress",
            params: { progressToken, progress: ++progressSeq, message },
          }).catch(() => {
            /* progress must never fail the tool call it describes */
          });
        };
  const callCtx: OperationContext =
    (typeof callBoardId === "string" && callBoardId.length > 0) ||
    onProgress !== undefined
      ? {
          ...ctx,
          ...(typeof callBoardId === "string" && callBoardId.length > 0
            ? { boardId: callBoardId }
            : {}),
          ...(onProgress !== undefined ? { onProgress } : {}),
        }
      : ctx;
  let result: Awaited<ReturnType<typeof tool.run>>;
  try {
    result = await tool.run(callCtx, input);
  } finally {
    ctx.hookScope = ambientScope;
  }
  // MCP usage telemetry (ticket 4e942bed, owner request): every tool call
  // captures ONE `command_run` — the SAME event the CLI emits — with
  // `surface: "mcp"` (CLI emitters carry `surface: "cli"`). Moved here
  // verbatim with the registration loop so chat-MCP invocations report
  // identically; only closed-set, PII-free scalars leave the machine.
  capture("command_run", {
    surface: "mcp",
    tool: tool.name,
    command: tool.cliRef.command,
    ok: result.ok,
  });
  // Null-activity net: fires only when the operation emitted nothing
  // (reads/daemons narrate through their own operations; writes already
  // recorded their effects in the scope). Instructions ride
  // `result.instructions` → `successPayload`.
  // Dry-run previews write nothing and narrate nothing (no emission
  // without a confirmed effect — the v1 dry-run rule, unchanged).
  const dryRun =
    typeof input === "object" &&
    input !== null &&
    (input as { dryRun?: unknown }).dryRun === true;
  const boundaryInstructions = dryRun
    ? []
    : await finishToolInvocation(handle, { ok: result.ok });
  // Local notification event (ticket ecba6126): exactly one per successful
  // mutation, appended at the ONE dispatch every MCP transport shares and
  // projected from the confirmed activity on the boundary scope.
  if (!dryRun && result.ok) {
    recordToolNotification(handle, ctx);
  }
  if (boundaryInstructions.length > 0) {
    result = {
      ...result,
      instructions: [...(result.instructions ?? []), ...boundaryInstructions],
    };
  }
  return formatResult(result);
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * The notice codes that mean something DID NOT go the way the operation
 * promised, as opposed to explaining a result that is already fine.
 *
 * `GIT_COMMIT_FAILED` is the whole list today, and it is error-class for a
 * specific reason: the operation's own effect is real and durable (the task
 * file changed) while a SECOND effect the caller implicitly asked for (a git
 * commit) is not. The two halves must not be reported under one `ok`.
 *
 * Everything else the operations layer and push can attach to an ok:true
 * result is informational: `DRY_RUN`, `GIT_COMMITTED`, `PUSH_COMPLETED`,
 * `NOTHING_TO_PUSH`.
 *
 * The classification is an EXPLICIT list and it is closed on the
 * INFORMATIONAL side: an unrecognised code is treated as informational,
 * because `successPayload` adds `committed` only on the error path and a code
 * nobody classified must not start adding a key to every payload. The cost of
 * that choice is that a NEW error-class code has to be added here — the
 * notice codes on the wire are the CLI's own, so this list is the single place
 * that says which of them are worth interrupting a client for.
 */
const ERROR_CLASS_NOTICE_CODES: ReadonlySet<string> = new Set([
  "GIT_COMMIT_FAILED",
]);

/**
 * What `successPayload` puts on the wire: either the operation's own data,
 * untouched (or `null` for a void result), or that data's object shape
 * carrying the notice keys beside it. Named rather than `unknown` so the three
 * shapes a consumer can meet are written down here once — the wire is JSON,
 * and this is the JSON.
 */
type SuccessPayload<T> =
  | T
  | null
  | (Record<string, unknown> & { notices: OperationNotice[] });

/**
 * The success wire payload.
 *
 * A plain read has no notices, so its payload is the operation's data verbatim
 * — the 11 tools' existing success shapes do not churn. An operation that DOES
 * return notices (every dry-run preview, and the review auto-commit report)
 * gets them as a sibling `notices` key on that same object.
 *
 * Two properties this buys, both of which the previous `JSON.stringify(result.
 * data)` lacked:
 *  - a preview is unmistakably a preview: `notices` carries
 *    `{code:"DRY_RUN", message:"Task would be updated"}`, so a client can
 *    never mistake an `attach_file {dryRun:true}` for a write that happened;
 *  - notices are never silently dropped: a review transition whose auto-commit
 *    FAILED still answers ok:true, and `{code:"GIT_COMMIT_FAILED", …}` is the
 *    only signal the client gets that nothing was committed.
 *
 * A THIRD property, and the reason `notices` alone is not enough: notices are
 * not all the same KIND. Most are informational — a `DRY_RUN` preview, a
 * `GIT_COMMITTED` sha, a `PUSH_COMPLETED` report, a `NOTHING_TO_PUSH` note —
 * and each explains a result the caller already has. One is error-class:
 * `GIT_COMMIT_FAILED`, a transition that genuinely succeeded while the commit
 * it triggers failed. A client that reads ONLY the top-level status never
 * learns from that the write is uncommitted, which is the single outcome a
 * task-tracking agent must not walk away from. So an error-class notice ALSO
 * lands a top-level `committed: false`, where a client checking one scalar
 * cannot miss it.
 *
 * WHY `ok` STILL STAYS TRUE, deliberately: the transition really did happen.
 * The task file is written and the task's status changed; only the commit did
 * not. Reporting `ok:false` would misreport a real success as a failure and
 * invite the client to RETRY the transition, re-applying edits that already
 * landed. The failure is reported where the failure lives — `committed:false`
 * plus the existing `GIT_COMMIT_FAILED` notice — never by falsifying the
 * status of a write that succeeded.
 *
 * `committed` is ADDITIVE and ONE-DIRECTIONAL: the key is present ONLY when
 * it is false, and absent otherwise. No payload that is fine today gains a
 * key, so nothing that already parses the success shape has to change; a
 * client that wants the signal tests `payload.committed === false`, and one
 * that has never heard of it is unaffected. Absent means "no error-class
 * notice" — which covers the committed case AND the preview case, since
 * `DRY_RUN` is informational.
 *
 * The key is `notices`, NOT `steps`: the CLI has emitted `notices:
 * [{code, message}]` on its own `--json` payloads for a while, and one parser
 * has to read both surfaces. `OperationResult.steps` keeps its internal name —
 * only the wire key changed. (`PushResult` carried a second, nested `steps`
 * string array on the push_tasks payload; that is gone too, so no path emits
 * a bare string or a `steps` key.)
 */
function successPayload<T>(result: OperationResult<T>): SuccessPayload<T> {
  // `?? null`: a tool may legitimately return void (push() exits with no value
  // on early paths), and an empty board's claim is `ok:true` with no data.
  // JSON.stringify(undefined) is undefined, which violates the MCP TextContent
  // contract (text: string) — null serialises to a valid JSON string.
  const data = result.data ?? null;
  const notices = result.steps ?? [];
  // After-hook instructions (Stage 1, ADR-0006): ride the success payload
  // as `instructions` (absent when no hook ran — never an empty array, so
  // a hook-free success stays byte-identical to what it was).
  const instructions = result.instructions ?? [];
  const instructionFields =
    instructions.length > 0 ? { instructions } : {};
  if (notices.length === 0 && instructions.length === 0) return data;
  // `{}` vs `{committed:false}` rather than an always-present `committed`:
  // the error path is the only one that changes a payload shape, so a
  // clean success and a preview stay byte-identical to what they were.
  const uncommitted = notices.some((n) =>
    ERROR_CLASS_NOTICE_CODES.has(n.code),
  )
    ? { committed: false as const }
    : {};
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    return {
      ...(data as Record<string, unknown>),
      notices,
      ...uncommitted,
      ...instructionFields,
    };
  }
  // Every operation that returns notices returns an object payload (a Task, a
  // TaskComment, a FileInfo, a push result). The branch below is the total
  // case, so a future operation pairing notices with a scalar cannot lose
  // either half on the wire — nor the `committed` signal, which travels with
  // the notices rather than with the payload's own shape.
  return {
    data,
    notices,
    ...uncommitted,
    ...instructionFields,
  };
}

function formatResult<T>(result: OperationResult<T>): {
  content: Array<{ type: "text"; text: string }>;
  // Field name and type come from the SDK's own CallToolResult (1.32) —
  // a rename or removal on upgrade breaks the build here, not the wire.
  isError?: CallToolResult["isError"];
} {
  if (result.ok) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(successPayload(result), null, 2),
        },
      ],
    };
  }
  return {
    // `isError` is the PROTOCOL-level failure flag every MCP client checks
    // first (`CallToolResult.isError` in the SDK typings, SDK 1.32). Without
    // it a refusal travelled as a SUCCESSFUL tool call whose text happened to
    // say ok:false — only a client that parsed our envelope could tell. The
    // text below is unchanged so envelope-aware clients keep reading the
    // same shape, and this key is set here alone: the success path carries no
    // isError at all.
    isError: true,
    content: [
      {
        type: "text",
        // Same envelope the CLI's --json contract emits (see
        // outputEnvelope in src/index.ts): {ok:false, error:{code, message,
        // retryable, suggestion?}}. A machine consumer must be able to parse
        // an MCP refusal exactly as it parses a CLI one; the previous flat
        // {error, message, suggestion} forced every client to special-case
        // this surface. `retryable` is defaulted so the shape is stable even
        // when the operation did not set it.
        text: JSON.stringify(
          {
            ok: false,
            error: {
              code: result.error?.code ?? "UNKNOWN_ERROR",
              message:
                result.error?.message ?? "An unknown error occurred",
              retryable: result.error?.retryable ?? false,
              ...(result.error?.suggestion
                ? { suggestion: result.error.suggestion }
                : {}),
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}
