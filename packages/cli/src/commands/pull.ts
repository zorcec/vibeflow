/**
 * `vibeflow pull` — the inverse of `push`: fetch the board's full archive
 * and merge it into the LOCAL store, so the project works fully in local
 * mode afterwards with all tasks.
 *
 * Option parsing, banner, board-scope and exit-code conventions mirror
 * `commands/push.ts` deliberately: the two commands are one round trip, and
 * a reader that knows one knows the other.
 *
 *   vibeflow pull [dir] [--board <id>] [--out <dir>] [--prefer-remote]
 *                  [--prefer-local] [--dry-run] [--json]
 *
 * - `[dir]` (default `.`) is the project whose `.vibeflow/` store is read;
 *   `--out <dir>` writes into a DIFFERENT project root instead (default:
 *   the same `[dir]` — the local store `push` consumes). Either way the
 *   archive lands in `<target>/.vibeflow/`, never beside it.
 * - The merge is ADDITIVE and LOCAL-WINS by default, with one exception:
 *   `status` follows the remote record — the board is the source of truth
 *   for workflow state, so a status set online lands locally on the next
 *   pull. `--prefer-remote` flips every conflicting field to the remote
 *   value; `--prefer-local` restores local-wins for `status` (an offline
 *   status edit survives the next pull, but the store stops following the
 *   board for it). Nothing is ever deleted: `pull` cannot destroy a local
 *   task, file, or local-only field.
 * - `--dry-run` fetches + verifies the archive and reports the plan, but
 *   writes nothing — the store stays byte-identical.
 */

import { taskReadNotices, type TaskReadFinding } from "../core/task-record-read.js";
import { listTasks } from "../core/tasks.js";
import chalk from "chalk";
import { resolve } from "node:path";
import { resolveProjectAuth } from "../auth/project-auth.js";
import { readProjectPointer } from "../auth/project-pointer.js";
import {
  BoardScopeRequiredError,
  printBoardScopeRequired,
  resolveBoardScope,
} from "../auth/board-scope.js";
import { scopeHeaderFor } from "../auth/board-scope.js";
import { login } from "../auth/login.js";
import { getApiUrl } from "../core/api-url.js";
import { ExitCode } from "../core/exit-codes.js";
import type { OperationNotice } from "../core/operations.js";
import { emitAfterHook, type HookScope } from "../core/hooks/emit.js";
import { defaultToolForActivity } from "../core/hooks/tools.js";
import { saasFailure } from "../saas/failure.js";
import {
  fetchPullArchiveWithRetry,
  PULL_BATCH_LIMIT,
  PULL_BATCH_MAX_BYTES,
  type PullFetchFailure,
} from "../saas/pull.js";
import {
  runPullFromBytes,
  emptyPullSummary,
  addPullSummaries,
  PullVerifyError,
  beginPullJournal,
  finishPullJournalSession,
  recoverPullJournal,
  rollbackPullJournal,
  type PullJournal,
  type PullMergeSummary,
} from "../saas/pull-archive.js";

export interface PullOptions {
  board?: string;
  out?: string;
  preferRemote?: boolean;
  /** Restore local-wins for `status` (default: status follows remote). */
  preferLocal?: boolean;
  dryRun?: boolean;
  json?: boolean;
  /**
   * MCP progress seam (ticket znk1bgzuuidb4156mrc3gzi0): called with
   * human-readable fetch/apply updates; `force` lands a message even when
   * the sender throttles (batch boundaries must reset pi's per-request
   * timeout). Absent on the CLI — stdout is the report, not a wire.
   */
  onProgress?: (message: string, opts?: { force?: boolean }) => void;
  /**
   * Suppress ALL console output (MCP/stdout-is-JSON-RPC callers). The
   * returned PullResult carries everything the human lines would print.
   * CLI-internal: no `--silent` flag exists on purpose.
   */
  silent?: boolean;
  /**
   * Stage 2 pre-hook bypass (ticket wla7ci2wzbgaj5dqsrvh1j4o, ADR-0006):
   * set by `--no-verify` (local CLI scope only). Skips the pre-gate
   * LOUDLY (notice + local audit); after-hooks still run.
   */
  hookBypass?: boolean;
  hookScope?: HookScope;
}

export interface PullResult {
  dryRun: boolean;
  added: number;
  merged: number;
  unchanged: number;
  conflicts: number;
  filesWritten: number;
  filesIdentical: number;
  filesKept: number;
  /** Tasks whose `status` followed the remote record this pull. */
  statusAdopted: number;
  /** Staged files the merged record disowned (linked/stale) — never written. */
  filesSkipped: number;
  missingBytes: number;
  board?: string;
  /**
   * Named `notices`, not `steps`: the same `{code, message}` objects the CLI
   * emits on every `--json` surface, so one parser reads them all.
   */
  notices: OperationNotice[];
  /** After-hook instructions (Stage 1, ADR-0006) — absent when no hook ran. */
  instructions?: string[];
}

/**
 * The write target for a pull: `--out` wins, otherwise the positional dir.
 * Both spell a PROJECT ROOT (the archive lands in `<target>/.vibeflow/`),
 * matching how `push [dir]` addresses the store it reads.
 */
export function resolvePullTarget(dir: string, out?: string): string {
  if (typeof out === "string" && out.trim() !== "") return resolve(out);
  return resolve(dir);
}

/** Human one-liner for a pull summary (mirrors push's condensed style). */
export function formatPullSummary(summary: PullMergeSummary): string {
  const parts = [
    `${summary.added} added`,
    `${summary.merged} merged`,
    `${summary.unchanged} unchanged`,
  ];
  if (summary.conflicts > 0) {
    // A status the pull adopted from the board is a decided divergence, not
    // a kept-local value — name which side won so the line stays honest.
    if (summary.statusAdopted > 0)
      parts.push(
        `${summary.conflicts} conflict(s) (${summary.statusAdopted} status followed remote, remainder kept local)`,
      );
    else parts.push(`${summary.conflicts} conflict(s) kept local`);
  }
  const files = [
    `${summary.filesWritten} file(s) written`,
    `${summary.filesIdentical} identical`,
    `${summary.filesKept} kept`,
    `${summary.filesSkipped} skipped`,
  ];
  if (summary.missingBytes > 0) files.push(`${summary.missingBytes} linked (no bytes)`);
  return `${parts.join(", ")}; files: ${files.join(", ")}`;
}

export async function pull(
  dir: string,
  opts: PullOptions,
): Promise<PullResult | void> {
  const projectDir = resolve(dir);
  const targetDir = resolvePullTarget(dir, opts.out);
  const dryRun = opts.dryRun === true;

  // ONE token read, up front — the same two-read login sequence push uses
  // (initial check → after login). Project-scoped (ADR-0005): this
  // project's credential only, never a global token.
  const earlyToken = (await resolveProjectAuth(projectDir)).token;

  let boardId: string | undefined;
  try {
    // One shared rule (ticket dabd2fb7, ADR-0005): --board > the
    // project's workspace pointer > single-board auto-select. A 2+ board
    // account with nothing selected refuses here — a wrong-board pull
    // would merge a foreign board's tasks into the local store.
    // A project that declares NOTHING never reaches another project's
    // board: resolveBoardScope is fail-closed without a pointer.
    boardId =
      (await resolveBoardScope(opts.board ?? null, projectDir, {
        hasToken: async () => Boolean(earlyToken),
      })) ?? undefined;
  } catch (err) {
    if (!(err instanceof BoardScopeRequiredError)) throw err;
    const silent = opts.silent === true;
    if (opts.json) {
      console.log(
        JSON.stringify({
          ok: false,
          code: err.code,
          message: err.message,
          boards: err.boards,
        }),
      );
    }
    if (!silent) printBoardScopeRequired(err);
    process.exitCode = ExitCode.GENERAL;
    return {
      dryRun,
      added: 0,
      merged: 0,
      unchanged: 0,
      conflicts: 0,
      filesWritten: 0,
      filesIdentical: 0,
      filesKept: 0,
      statusAdopted: 0,
      filesSkipped: 0,
      missingBytes: 0,
      board: "(no board selected)",
      notices: [{ code: "SCOPE_REQUIRED", message: err.message }],
    };
  }
  const boardLabel =
    readProjectPointer(projectDir)?.id ?? boardId ?? "(no board selected)";

  let token = earlyToken;
  if (!token) {
    // The MCP caller cannot drive an interactive login: refuse instead of
    // prompting on a machine with no TTY (stdout may be JSON-RPC).
    if (opts.silent === true) {
      process.exitCode = ExitCode.AUTH;
      return {
        dryRun,
        ...emptyPullSummary(),
        board: boardLabel,
        notices: [
          {
            code: "E_NOT_AUTHENTICATED",
            message: "Not logged in. Run `vibeflow auth login` and retry.",
          },
        ],
      };
    }
    console.log(chalk.yellow("  Not logged in. Starting login flow..."));
    await login(projectDir);
    token = (await resolveProjectAuth(projectDir)).token;
    if (!token) {
      console.error(chalk.red("  Login failed. Please run `vibeflow auth login` and try again."));
      process.exitCode = ExitCode.AUTH;
      return;
    }
  }

  if (!boardId) {
    const message =
      "No board selected: pass --board <boardId> or run `vibeflow auth login` to bind a default board.";
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, code: "SCOPE_REQUIRED", message }));
    } else if (opts.silent !== true) {
      console.error(chalk.red(`  ${message}`));
    }
    process.exitCode = ExitCode.GENERAL;
    return {
      dryRun,
      added: 0,
      merged: 0,
      unchanged: 0,
      conflicts: 0,
      filesWritten: 0,
      filesIdentical: 0,
      filesKept: 0,
      statusAdopted: 0,
      filesSkipped: 0,
      missingBytes: 0,
      board: boardLabel,
      notices: [{ code: "SCOPE_REQUIRED", message }],
    };
  }

  const apiUrl = getApiUrl();
  // --json keeps stdout to the single result document (T7 one-doc rule):
  // progress chatter would invalidate the pipe.
  if (opts.silent !== true && opts.json !== true) {
    if (!dryRun) {
      console.log(chalk.cyan(`  Pulling board ${boardLabel} into ${targetDir}...`));
    } else {
      console.log(
        chalk.cyan(`  Dry run: fetching board ${boardLabel} archive (writing nothing)...`),
      );
    }
  }

  // Bounded batches (ticket znk1bgzuuidb4156mrc3gzi0): every request asks
  // for the decision-constant window (PULL_BATCH_LIMIT /
  // PULL_BATCH_MAX_BYTES — the math lives there). An old server ignores
  // the params, answers the full archive, and reads as ONE complete batch:
  // the historical path, byte-identical.
  const fetchArgs = {
    apiUrl,
    token,
    // The resolved `--board` id scopes this fetch (ticket 605e503c): the
    // saved-workspace peek is empty in login-less flows (CI, throwaway
    // HOME), and an unscoped fetch answers 422 SCOPE_REQUIRED once the
    // account holds more than one board.
    headers: scopeHeaderFor(boardId),
    boardId,
    batch: { limit: PULL_BATCH_LIMIT, maxBytes: PULL_BATCH_MAX_BYTES },
    // Streamed body bytes → MCP progress (pi resets its per-request
    // timeout on every message); the MCP boundary throttles the sends.
    onProgress: (received: number) =>
      opts.onProgress?.(`Pull: received ${Math.round(received / 1024)} KB`),
  };
  opts.onProgress?.(`Pull: fetching board ${boardLabel}…`, { force: true });
  const fetched = await fetchPullArchiveWithRetry(fetchArgs);

  // ONE failure renderer for every batch fetch (first or continuation).
  // A retry loop already ran inside the fetch for transient failures; what
  // returns here is final. Plan refusals and caps are non-retryable by
  // construction (see saas/failure.ts) — the message says the fix.
  // `rollbackNote` carries the multi-batch truth: what a failed
  // continuation did to the batches already applied.
  const reportFetchFailure = (
    failure2: PullFetchFailure,
    rollbackNote = "",
  ): PullResult => {
    const failure = saasFailure({
      code: "HTTP_ERROR",
      ...(failure2.status === null ? {} : { status: failure2.status }),
      ...(failure2.serverCode ? { serverCode: failure2.serverCode } : {}),
    });
    const detail =
      failure2.serverCode !== null
        ? ` (server: ${failure2.serverCode})`
        : failure2.status !== null
          ? ` (HTTP ${failure2.status})`
          : "";
    const message = `${failure.code === "E_PLAN_REQUIRED" ? failure.suggestion ?? "Export not allowed." : `Pull failed${detail}.`}${failure.suggestion && failure.code !== "E_PLAN_REQUIRED" ? ` ${failure.suggestion}` : ""}${rollbackNote}`;
    if (opts.json) {
      console.log(
        JSON.stringify({
          ok: false,
          code: failure.code,
          message,
          retryable: failure.retryable,
          ...(failure.suggestion ? { suggestion: failure.suggestion } : {}),
        }),
      );
    } else if (opts.silent !== true) {
      console.error(chalk.red(`  ${message}`));
      if (failure.suggestion && failure.code !== "E_PLAN_REQUIRED") {
        console.error(chalk.dim(`  ${failure.suggestion}`));
      }
      if (!failure.retryable) {
        console.error(chalk.dim("  Not retrying: this refusal is final for this board."));
      }
    }
    process.exitCode =
      failure.code === "E_NOT_AUTHENTICATED" ? ExitCode.AUTH : ExitCode.GENERAL;
    return {
      dryRun,
      added: 0,
      merged: 0,
      unchanged: 0,
      conflicts: 0,
      filesWritten: 0,
      filesIdentical: 0,
      filesKept: 0,
      statusAdopted: 0,
      filesSkipped: 0,
      missingBytes: 0,
      board: boardLabel,
      notices: [{ code: failure.code, message }],
    };
  };

  if (!fetched.ok) return reportFetchFailure(fetched);

  // Pre-gate (Stage 2, ADR-0006): pull INTENT (mode only — no single
  // task exists); runs after auth/scope, before the first store write.
  // Dry-run returns below without gating (nothing would be written).
  // Deny/timeout/garbage/trust-fail BLOCKS (fail-closed).
  let pullGateInstructions: string[] = [];
  const { createHookScope, emitBeforeHook, beforeGateRefusal } = await import(
    "../core/hooks/emit.js"
  );
  const pullScope = opts.hookScope ?? createHookScope({ tool: defaultToolForActivity("pull"), surface: "cli" });
  if (!dryRun) {
    const pullGate = await emitBeforeHook(
      { projectDir, mode: "saas" },
      pullScope,
      "pull",
      {
        payload: {},
        task: null,
        bypass: opts.hookBypass === true,
        command: "pull",
      },
    );
    pullGateInstructions =
      pullGate.allowed && pullGate.instructions.length > 0
        ? [...pullGate.instructions]
        : [];
    if (!pullGate.allowed) {
      const refusal = beforeGateRefusal(pullGate);
      const msg = `${refusal.message} Nothing was written.`;
      if (opts.json) {
        console.log(
          JSON.stringify({ ok: false, code: refusal.code, message: msg }),
        );
      } else if (opts.silent !== true) {
        console.error(chalk.red(`  ${msg}`));
      }
      process.exitCode = ExitCode.GENERAL;
      return {
        dryRun,
        ...emptyPullSummary(),
        board: boardLabel,
        notices: [{ code: refusal.code, message: msg }],
      };
    }
  }

  // One session across EVERY batch when the first response says more
  // remains (ticket znk1bgzuuidb4156mrc3gzi0): pre-pull bytes are backed
  // up as each batch first touches a path, the session journal is dropped
  // only after the last batch, and ANY failure below rolls the whole pull
  // back — the store ends exactly as it started. The single-batch path
  // (small board, or an old server's full archive) keeps its per-merge
  // journal: byte-identical to today.
  let summary = emptyPullSummary();
  let session: PullJournal | null = null;
  try {
    if (!fetched.batch.complete && !dryRun) {
      // One recover first (a killed pull's journal must not be the merge
      // basis), then the session opens EMPTY — its presence on disk from
      // here means "this pull is incomplete".
      recoverPullJournal(targetDir);
      session = beginPullJournal(targetDir, []);
    }
    let current = fetched;
    let batchNo = 1;
    let sentAfter: string | null = null;
    for (;;) {
      const applied = await runPullFromBytes(targetDir, current.bytes, {
        preferRemote: opts.preferRemote === true,
        preferLocal: opts.preferLocal === true,
        dryRun,
        ...(session ? { journalSession: session } : {}),
      });
      summary = addPullSummaries(summary, applied.summary);
      if (current.batch.complete) break;
      const nextAfter = current.batch.nextCursor;
      // A window that cannot advance must fail loudly: guessing (or
      // looping on) the next cursor silently truncates or hangs a pull.
      if (nextAfter === null || nextAfter === sentAfter) {
        throw new Error(
          nextAfter === null
            ? "export server reported an incomplete batch without a next cursor (protocol violation); refusing to guess the next window"
            : "export server repeated the batch cursor (protocol violation); refusing to loop on a window that cannot advance",
        );
      }
      sentAfter = nextAfter;
      opts.onProgress?.(
        `Pull: batch ${batchNo} applied — fetching the next window…`,
        { force: true },
      );
      const next = await fetchPullArchiveWithRetry({ ...fetchArgs, after: nextAfter });
      if (!next.ok) {
        // A continuation fetch failed: undo every batch applied so far,
        // then report exactly like a first-batch failure.
        const note =
          session === null
            ? ""
            : rollbackPullJournal(session.dir)
              ? " Every earlier batch was rolled back — the local store is unchanged."
              : " Earlier batches could not be rolled back here; the next pull will undo them from the journal it finds.";
        session = null;
        return reportFetchFailure(next, note);
      }
      batchNo += 1;
      current = next;
    }
    if (session) {
      // Last batch landed: drop the session — dir gone = merge complete.
      finishPullJournalSession(session);
      session = null;
    }
  } catch (err) {
    // ANY batch failure rolls the whole pull back when a session is live
    // (its journal holds pre-pull bytes for every path batches 1..N
    // touched), so a failed multi-batch pull leaves the store
    // byte-identical to its pre-pull state.
    const rollbackState =
      session === null
        ? "none"
        : rollbackPullJournal(session.dir)
          ? "done"
          : "failed";
    session = null;
    const message = err instanceof Error ? err.message : String(err);
    // A verification failure throws before that batch's first store write,
    // so in single-batch mode the "nothing written" claim holds; in
    // multi-batch mode the rollback above makes it hold either way.
    const verified = err instanceof PullVerifyError;
    const prefix = verified
      ? "Pull archive failed verification"
      : "Pull failed while applying the archive";
    const aftermath =
      rollbackState === "done"
        ? "Nothing was written to the local store (every batch was rolled back)."
        : rollbackState === "failed"
          ? "The pull stopped partway — earlier batches could not be rolled back; the next pull will undo them from the journal it finds."
          : verified
            ? "Nothing was written to the local store."
            : "The pull stopped partway — some changes may already have been written.";
    if (opts.json) {
      console.log(
        JSON.stringify({ ok: false, code: "PULL_VERIFY_FAILED", message, retryable: false }),
      );
    } else if (opts.silent !== true) {
      console.error(chalk.red(`  ${prefix}: ${message}`));
      console.error(chalk.dim(`  ${aftermath}`));
    }
    process.exitCode = ExitCode.GENERAL;
    return {
      dryRun,
      ...emptyPullSummary(),
      board: boardLabel,
      notices: [{ code: "PULL_VERIFY_FAILED", message }],
    };
  }

  const line = dryRun
    ? `  Dry run: would pull ${formatPullSummary(summary)} (nothing written).`
    : `  ✓ Pulled ${formatPullSummary(summary)}.`;
  // Ticket 74d9c46f: a quarantined local record is skipped by the merge
  // above (its slot keeps its bytes, counted as unchanged+conflict) — that
  // skip must be LOUD, not silent. ONE warning per run: the count and the
  // first reason, never one line per file. Shared shape with list/push
  // (taskReadNotices), on stderr in every mode so --json cannot swallow it,
  // and in the --json envelope + result notices. A warning is not a failure:
  // the exit code stays 0 on a successful run.
  // Read-based (ticket c0557b6c): the merge skips whatever the READ
  // quarantines — including unknown-root-key records normalize could
  // repair but hasn't yet — so the warning must follow the read boundary,
  // not the normalize plan (which now offers them as strip repairs).
  const recordReads: TaskReadFinding[] = [];
  listTasks(targetDir, recordReads);
  const recordNotices = taskReadNotices(
    recordReads.filter((read) => read.quarantined),
  );
  // After-hook (Stage 1, ADR-0006): computed BEFORE the --json envelope so
  // the instructions ride the same single document. Dry-run and zero-write
  // pulls are no-ops with no after-emission.
  // Generic contract (ticket 431ee1c0): task:null is CORRECT here — a
  // pull applies a whole archive (no single task exists) and the
  // written/skipped counts ride the payload. Defaults cover it.
  const pullWritten = summary.added + summary.merged;
  const pullSkipped = summary.unchanged + summary.conflicts;
  const pullInstructions = [
    ...pullGateInstructions,
    ...(!dryRun && pullWritten > 0
      ? await emitAfterHook(
          { projectDir, mode: "saas" },
          pullScope,
          "pull",
          {
            written: pullWritten,
            skipped: pullSkipped,
            mode: "apply",
          },
        )
      : []),
  ];
  if (opts.silent !== true) {
    for (const notice of recordNotices) console.error(notice.message);
    if (opts.json) {
      console.log(
        JSON.stringify({
          dryRun,
          added: summary.added,
          merged: summary.merged,
          unchanged: summary.unchanged,
          conflicts: summary.conflicts,
          filesWritten: summary.filesWritten,
          filesIdentical: summary.filesIdentical,
          filesKept: summary.filesKept,
          statusAdopted: summary.statusAdopted,
          filesSkipped: summary.filesSkipped,
          missingBytes: summary.missingBytes,
          board: boardLabel,
          ...(recordNotices.length > 0 ? { notices: recordNotices } : {}),
          ...(pullInstructions.length > 0
            ? { instructions: pullInstructions }
            : {}),
        }),
      );
    } else {
      console.log(chalk.green(line));
      if (summary.missingBytes > 0) {
        console.log(
          chalk.dim(
            `  ${summary.missingBytes} linked file ref(s) have no server bytes and were kept as-is.`,
          ),
        );
      }
      if (summary.filesSkipped > 0) {
        console.log(
          chalk.dim(
            `  ${summary.filesSkipped} staged file(s) skipped (linked cover or stale row — no bytes written).`,
          ),
        );
      }
      console.log(chalk.dim(`  Board: ${boardLabel}`));
    }
  }

  const notices: OperationNotice[] = dryRun
    ? [{ code: "DRY_RUN", message: "No changes were made" }]
    : [{ code: "PULL_COMPLETED", message: "Pull completed" }];
  notices.push(...recordNotices);
  void projectDir;
  return {
    dryRun,
    added: summary.added,
    merged: summary.merged,
    unchanged: summary.unchanged,
    conflicts: summary.conflicts,
    filesWritten: summary.filesWritten,
    filesIdentical: summary.filesIdentical,
    filesKept: summary.filesKept,
    statusAdopted: summary.statusAdopted,
    filesSkipped: summary.filesSkipped,
    missingBytes: summary.missingBytes,
    board: boardLabel,
    notices,
    ...(pullInstructions.length > 0
      ? { instructions: pullInstructions }
      : {}),
  };
}
