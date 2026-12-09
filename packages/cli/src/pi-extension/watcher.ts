/**
 * The extension's own Watching row (child F).
 *
 * WHY AN EXTENSION MUST DO THIS: the board's popover lists **subscribers** (the
 * followers that keep a row alive) and marks them `streaming` when a matching
 * agent is connected. The extension connects an *agent socket* only — so before
 * this file the agent was streamable but INVISIBLE: a human had nothing to
 * click, and the only way to open its chat was the HTTP API. Found exactly that
 * way, by starting a real board and reading `/api/notifications/subscribers`:
 * `{"total":0, …}` with a live `attach open` in the log next to it.
 *
 * THE CONTRACT IS THE FOLLOWER'S, REUSED DELIBERATELY: POST
 * `{subscriberId, agent}` registers/refreshes (the follower's own heartbeat
 * does the same), DELETE removes. The server expires a row that stops refreshing
 * — the same 3× heartbeat rule the agent socket uses — so a crashed pi cannot
 * leave a permanent ghost in the popover.
 *
 * NOTHING HERE CAN HURT PI: every call is fire-and-forget, a failure is silence
 * (the socket will retry the attach anyway), and `stop()` is idempotent.
 */

/** How often the row is refreshed; matches the agent socket's heartbeat. */
export const WATCH_REFRESH_MS = 30_000;

/** A timer handle from this platform (`setInterval`'s own return type). */
export type WatchHandle = ReturnType<typeof setInterval>;

/** Injectable, generic over the handle so a test can hand back its own token. */
export interface WatchTimers<Handle = WatchHandle> {
  setInterval(handler: () => void, ms: number): Handle;
  clearInterval(handle: Handle): void;
}

const REAL_TIMERS: WatchTimers = {
  setInterval: (handler, ms) => setInterval(handler, ms),
  clearInterval: (handle) => clearInterval(handle),
};

export interface BoardWatcherOptions {
  /** e.g. `http://127.0.0.1:3700/api` — derived from the socket URL. */
  apiBase: string;
  /** One token, no spaces: the board validates it. */
  subscriberId: string;
  /** The identity the agent socket registered, so `streaming` matches up. */
  agent: string;
  /**
   * The board to refresh on, sent as `X-Vibeflow-Scope` — THE board-addressing
   * mechanism of the v0 contract (see `auth/board-scope.ts`, whose
   * `scopeHeaderFor` spells the same literal; it is not imported here because
   * it drags chalk and the auth graph into pi's extension bundle). A hosted
   * token with 2+ memberships answers 422 SCOPE_REQUIRED without it, so no
   * Watching row would ever appear. Absent for a local board, which has no
   * scope concept (ticket wf0nutvj6bjo9zlm070i8plx).
   */
  boardId?: string;
  /**
   * Bearer token for a HOSTED board, sent as `Authorization` — the same
   * spelling the CLI follower uses (core/notifications-subscribers.ts).
   * Local boards are unauthenticated, so it is absent there and local
   * traffic stays byte-identical. Without it hosted answers 401
   * UNAUTHORIZED on every heartbeat and the Watching row never appears
   * (measured live: the extension could never refresh a hosted row —
   * local-only tests never caught it, ticket wf0nutvj6bjo9zlm070i8plx).
   */
  token?: string;
  fetchImpl?: typeof fetch;
  timers?: WatchTimers<never>;
  refreshMs?: number;
}

export interface BoardWatcher {
  /** Idempotent; removes the row and stops refreshing. */
  stop(): void;
  /** True once at least one register call succeeded (for diagnostics). */
  registered(): boolean;
}

/** `ws://host:port/api/stream/agent` → `http://host:port/api`. */
export function apiBaseFromSocketUrl(socketUrl: string): string {
  const http = socketUrl.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
  const marker = http.indexOf("/stream/");
  return marker === -1 ? http : http.slice(0, marker);
}

export function startBoardWatcher<Handle = WatchHandle>(
  options: BoardWatcherOptions & { timers?: WatchTimers<Handle> },
): BoardWatcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  // SAFETY: the default is the platform timer and `Handle` defaults to its own
  // return type, so both describe the same value; a caller may pass its own token.
  const timers: WatchTimers<Handle> = options.timers ?? (REAL_TIMERS as unknown as WatchTimers<Handle>);
  const subscribersUrl = `${options.apiBase}/notifications/subscribers`;
  // One spelling, both verbs: the scope header is part of every request this
  // watcher makes, and a DELETE that lost it would answer 422 like the POST.
  const scopeHeaders: Record<string, string> = options.boardId
    ? { "X-Vibeflow-Scope": options.boardId }
    : {};
  const authHeaders: Record<string, string> = options.token
    ? { Authorization: `Bearer ${options.token}` }
    : {};
  let registered = false;
  let stopped = false;

  const refresh = async (): Promise<void> => {
    if (stopped) return;
    try {
      const res = await fetchImpl(subscribersUrl, {
        method: "POST",
        headers: { "content-type": "application/json", ...scopeHeaders, ...authHeaders },
        body: JSON.stringify({ subscriberId: options.subscriberId, agent: options.agent }),
      });
      if (res.ok) registered = true;
    } catch {
      /* a board that is down is the socket's problem, not pi's */
    }
  };

  void refresh();
  const timer = timers.setInterval(() => void refresh(), options.refreshMs ?? WATCH_REFRESH_MS);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      timers.clearInterval(timer);
      // Best-effort removal: the row also expires on its own, so a failed DELETE
      // costs a few seconds of a stale row, never a permanent ghost.
      const url = `${subscribersUrl}/${encodeURIComponent(options.subscriberId)}`;
      void fetchImpl(url, { method: "DELETE", headers: { ...scopeHeaders, ...authHeaders } }).catch(() => {});
    },
    registered: () => registered,
  };
}
