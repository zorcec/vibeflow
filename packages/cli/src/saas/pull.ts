/**
 * Pull transport: the board → local HTTP seam for `vibeflow pull`.
 *
 * WHAT: the export is fetched in BOUNDED BATCHES —
 * `POST /api/v0/tasks/export/archive?boardId=<boardId>&limit=&maxBytes=`
 * (plus `after=<cursor>` on continuation batches), Bearer-authed,
 * board-scoped exactly like the push (`scopeHeadersFromSaved()`), answering
 * `application/gzip`. The response's `x-vibeflow-export-complete` /
 * `x-vibeflow-export-next-cursor` headers say whether another window
 * remains; an OLD server that ignores the params answers the full archive
 * with no batch headers, which reads as one complete batch (old-board
 * tolerance — same pattern as the filter work). This module only moves
 * bytes: it returns the raw archive (or the raw refusal) and decides
 * NOTHING about the local store — unpacking, verification and the additive
 * merge live in `pull-archive.ts`.
 *
 * WHY batching exists (ticket znk1bgzuuidb4156mrc3gzi0): one whole-board
 * response has to fit TWO windows — pi's MCP per-request timeout (60 s
 * default; progress notifications RESET it, and `.pi/mcp.json` should
 * carry `"timeout": 300` as the owner's stopgap) and the Cloudflare edge's
 * ~100 s origin-wait, past which the edge answers 502/524 no client can
 * fix. Today's pull of a 376-file/+24k-line board already exceeds 60 s;
 * board growth turns "times out" into an edge failure. The batch bounds
 * below budget every request to ≤30–40 s worst case — never to the ceiling.
 *
 * WHY the retry posture mirrors the push: a retry can only fix a transient
 * failure (a dropped connection, a 429, a 502/503/504). A refusal — 401/403
 * auth, 403 EXPORT_NOT_ALLOWED (plan gate), 413 EXPORT_TOO_LARGE (cap),
 * 404/422 scope — answers the same on a second attempt, so retrying it is a
 * loop that only burns rate-limit budget. The mapping itself lives in
 * `saas/failure.ts` (`saasFailure` reads the body's `serverCode` first, so a
 * plan refusal is never mislabelled as an auth failure); this module only
 * decides retryable vs not. A reset WHILE the body streams is the same
 * transient class as a reset during the request: returned as a retryable
 * failure, never thrown.
 */

export const PULL_ARCHIVE_PATH = "/api/v0/tasks/export/archive";

/**
 * Batch bounds — the decision constants (ticket znk1bgzuuidb4156mrc3gzi0),
 * with the math so nobody tunes them by vibes:
 *
 * - CEILINGS: the Cloudflare edge waits ~100 s for the origin before
 *   502/524; pi's MCP per-request timeout is 60 s by default and progress
 *   notifications reset it (`.pi/mcp.json` `"timeout": 300` is the
 *   stopgap for anything slower). Owner rule: "batches have to be small
 *   enough to always fit with headroom" — target ≤30–40 s per request,
 *   i.e. ≥2.5× headroom under the edge window, never budgeted to it.
 * - OBSERVED FLOOR: today's board (376 files / +24k lines) takes >60 s for
 *   ONE full-archive request (measured by the owner). A batch that carries
 *   at most HALF of the board's work therefore lands ≤ ~30 s of variable
 *   time plus a few seconds of fixed overhead — under the 40 s target.
 * - `PULL_BATCH_MAX_BYTES = 512 KiB` of plain file bytes: the target
 *   board's payload is ~24k lines × ~40 B ≈ 960 KB, and 960/512 ≥ 2 —
 *   bytes alone force ≥2 batches on that board (512 + 448), and the
 *   gzip/transfer half of every response stays bounded at ~half the
 *   payload. File bytes dominate archive size, so this is the primary
 *   size bound; records are bounded by the task limit below.
 * - `PULL_BATCH_LIMIT = 100` tasks: measured record sizes on the dev
 *   board are p50 2.7 KB / p90 7.9 KB / p99 18 KB per task → ≤0.4 MB of
 *   records per batch (≤1.8 MB at p99) — negligible against the byte
 *   budget — and because files ride with their tasks, the task window
 *   ALSO bounds the storage downloads (the dominant per-request cost:
 *   one round trip per file) each request pays.
 * Together: a board sized like today's pulls in ≥2 (typically ≥3)
 * requests, each well under 40 s, stitched by the server's `nextCursor`.
 */
export const PULL_BATCH_LIMIT = 100;
export const PULL_BATCH_MAX_BYTES = 512 * 1024;

/** Response-body text cap returned to callers: enough to render a refusal,
 * not enough to buffer a whole error page. Same 500-char convention as the
 * delta-push sender. */
const MAX_RESULT_BODY_CHARS = 500;

export interface PullFetchArgs {
  apiUrl: string;
  token: string;
  headers: Record<string, string>;
  boardId: string;
  fetchImpl?: typeof fetch;
  /**
   * Bounded-batch window: sends `limit`/`maxBytes` so a NEW server slices
   * the archive. Absent = the historical full-archive request (what an
   * old client sends — and what an old server answers either way).
   */
  batch?: { limit: number; maxBytes: number };
  /** Keyset cursor for a continuation batch (`after=<taskId>`). */
  after?: string | null;
  /**
   * Cumulative body bytes while the response STREAMS — the seam MCP
   * progress notifications hang off (pi resets its per-request timeout on
   * every progress message, so a long download keeps the request alive).
   * Called once per chunk; throttling belongs to the sender, not here.
   */
  onProgress?: (receivedBytes: number) => void;
}

/** Where a batched export stopped, read from the response headers. */
export interface PullBatchInfo {
  /** False = more batches remain (`nextCursor` names the next window). */
  complete: boolean;
  /** v0 nextCursor spelling; null when done. Null WITH `complete: false`
   * is a protocol violation the caller must fail on — never guess a
   * window, never silently truncate a pull. */
  nextCursor: string | null;
}

export type PullFetchResult =
  | { ok: true; bytes: Buffer; batch: PullBatchInfo }
  | {
      ok: false;
      status: number | null;
      /** The backend's own refusal code (`{ error, code }` body), if any. */
      serverCode: string | null;
      body: string;
      retryable: boolean;
    };

/** A returned (never thrown) transport failure. */
export type PullFetchFailure = Extract<PullFetchResult, { ok: false }>;

/**
 * Status codes worth a second attempt: the rate-limit and the transient
 * gateway failures. Everything else (401/403/404/413/422/…) is a refusal —
 * the server will answer the same way again.
 */
export function isPullRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/** Read the v0 `{ error, code }` envelope's code, or null when absent. */
export function readPullServerCode(bodyText: string): string | null {
  try {
    const parsed = JSON.parse(bodyText) as { code?: unknown };
    return typeof parsed.code === "string" && parsed.code.length > 0
      ? parsed.code
      : null;
  } catch {
    return null;
  }
}

/**
 * One pull attempt: POST the export endpoint, buffer the gzipped archive on
 * success, or return the refusal (status + server code + truncated body).
 * A transport throw (DNS, refused connection, reset) is returned — NOT
 * thrown — as a retryable `{ status: null }` failure, so the retry loop and
 * the command share one shape. Retries nothing itself; see
 * `fetchPullArchiveWithRetry`.
 *
 * Batched: `args.batch` adds `limit`/`maxBytes` (and `args.after` the
 * continuation cursor), and the response's batch headers are parsed into
 * `batch` — absent headers mean an old server answered the FULL archive,
 * which is one complete batch (old-board tolerance). The success body is
 * read as a STREAM so `onProgress` can fire per chunk: that is what keeps
 * pi's per-request timeout reset mid-download. A reset WHILE streaming is
 * returned as the same retryable transport failure as a reset during the
 * request — never thrown.
 */
export async function fetchPullArchive(
  args: PullFetchArgs,
): Promise<PullFetchResult> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const params = new URLSearchParams({ boardId: args.boardId });
  if (args.batch) {
    params.set("limit", String(args.batch.limit));
    params.set("maxBytes", String(args.batch.maxBytes));
  }
  if (args.after) params.set("after", args.after);
  const url = `${args.apiUrl}${PULL_ARCHIVE_PATH}?${params.toString()}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${args.token}`, ...args.headers },
    });
  } catch (err) {
    return {
      ok: false,
      status: null,
      serverCode: null,
      body: err instanceof Error ? err.message : String(err),
      retryable: true,
    };
  }
  if (!res.ok) {
    const status = res.status;
    const body = (await res.text().catch(() => "")).slice(
      0,
      MAX_RESULT_BODY_CHARS,
    );
    return {
      ok: false,
      status,
      serverCode: readPullServerCode(body),
      body,
      retryable: isPullRetryableStatus(status),
    };
  }
  // Batch headers: `complete` is the new server's always-present flag; its
  // ABSENCE is an old server (or a header-stripping proxy) answering the
  // full archive — one complete batch, exactly the old contract.
  const completeHeader = res.headers.get("x-vibeflow-export-complete");
  const complete = completeHeader === null ? true : completeHeader === "true";
  const batch: PullBatchInfo = {
    complete,
    nextCursor: complete
      ? null
      : res.headers.get("x-vibeflow-export-next-cursor"),
  };
  try {
    const chunks: Buffer[] = [];
    let received = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        chunks.push(chunk);
        received += chunk.length;
        args.onProgress?.(received);
      }
    } else {
      const whole = Buffer.from(await res.arrayBuffer());
      chunks.push(whole);
      received = whole.length;
      args.onProgress?.(received);
    }
    return { ok: true, bytes: Buffer.concat(chunks), batch };
  } catch (err) {
    return {
      ok: false,
      status: null,
      serverCode: null,
      body: err instanceof Error ? err.message : String(err),
      retryable: true,
    };
  }
}

/**
 * POST the export endpoint, retrying ONLY transient failures (a throw, or a
 * 429/502/503/504) with a short backoff. Refusals return immediately — a
 * second attempt cannot change a plan gate, a cap, or a scope rejection.
 * `sleepMs` is the base backoff (tests inject 0); attempts past
 * `maxAttempts` return the last failure as-is.
 */
export async function fetchPullArchiveWithRetry(
  args: PullFetchArgs,
  opts?: { maxAttempts?: number; sleepMs?: number },
): Promise<PullFetchResult> {
  const maxAttempts = opts?.maxAttempts ?? 3;
  const sleepMs = opts?.sleepMs ?? 500;
  let last: PullFetchResult | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = await fetchPullArchive(args);
    if (result.ok || !result.retryable) return result;
    last = result;
    if (attempt < maxAttempts && sleepMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, sleepMs * attempt));
    }
  }
  return last ?? { ok: false, status: null, serverCode: null, body: "", retryable: true };
}
