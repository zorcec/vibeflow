/**
 * The pi extension's agent-socket lifecycle: connect, `hello`, heartbeat,
 * capped-backoff reconnect, teardown — and nothing else. Frame mapping, chat
 * state (`chatId`, batching) and the input path belong to the wiring that will
 * call this (plan §3, children B/C); this file is the transport seam only.
 *
 * THE RULES THIS FILE EXISTS TO KEEP:
 * 1. **Nothing throws into pi.** A refused or failed connect is swallowed,
 *    logged at most once per state change, and retried with capped backoff;
 *    `send()` on a closed socket drops the frame. pi treats any throw out of an
 *    extension handler as fatal, and a board that is down must never take the
 *    session with it (plan §6.4).
 * 2. **Nothing exists until `start()`.** No socket and no timer at
 *    construction, none at import: pi destroys and recreates the extension
 *    instance on every `/new`, `/resume`, `/fork`, `/reload`, so a
 *    module-scope resource leaks one per reload (plan §6.3).
 * 3. **`stop()` is idempotent and terminal** — safe twice, safe while the
 *    handshake is still in flight; afterwards `start()` is inert. The only
 *    detach path is `session_shutdown`.
 * 4. **`hello` is the first frame out.** The board refuses anything before it
 *    (`server/stream-socket.ts`: "hello first"), and the field names are
 *    `StreamAgentHello`'s — the same schema the hosted twin parses, so one
 *    contract serves both boards.
 *
 * Transport: the `ws` client the rest of the CLI already ships — never
 * socket.io. The token travels in `hello`, never in the URL.
 */
import { WebSocket as NodeWebSocket } from "ws";
import type { StreamAgentHello, StreamAgentInbound } from "@vibeflow-tools/shared";
import type { AdapterSocket } from "../core/agents/stream-adapter.js";

/**
 * `hello.v` is shared's `STREAM_PROTOCOL_VERSION`. A literal, not a value
 * import: importing shared for values costs the extension bundle (plan P4) —
 * the type above pins it to the contract at compile time instead.
 */
const HELLO_VERSION: StreamAgentHello["v"] = 1;

/** Agent liveness; matches `STREAM_HEARTBEAT_MS` in shared (TTL is 3× this). */
export const HEARTBEAT_MS = 30_000;
/** First retry after a failed connect. */
export const RETRY_BASE_DELAY_MS = 1_000;
/** Backoff cap: never wait longer than this between attempts. */
export const RETRY_MAX_DELAY_MS = 30_000;
/**
 * How long a connect may sit in CONNECTING before we call it failed.
 *
 * WHY THIS EXISTS (found by the e2e, not theorised): on a black-holed network a
 * TCP connect does not fail — it hangs, `ws` never emits `error`, and without
 * this timer the attach would sit silently in CONNECTING forever: no log, no
 * retry, no registration, and a viewer wondering why their agent never appears.
 * 10 s is generous for a WebSocket handshake and short enough that a person who
 * started a session sees a diagnosis.
 */
export const CONNECT_TIMEOUT_MS = 10_000;

/** The closed set shared's hello schema accepts for `capabilities`. */
export type BoardAttachCapability = "stream" | "input";

/**
 * Injectable clock, so the lifecycle is testable without real waiting. The
 * default wrappers below create no timer until called — building them at
 * module scope is not a side effect.
 */
export interface BoardAttachTimers {
  setTimeout(handler: () => void, ms: number): NodeJS.Timeout;
  clearTimeout(handle: NodeJS.Timeout): void;
  setInterval(handler: () => void, ms: number): NodeJS.Timeout;
  clearInterval(handle: NodeJS.Timeout): void;
}

const GLOBAL_TIMERS: BoardAttachTimers = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (handler, ms) => setInterval(handler, ms),
  clearInterval: (handle) => clearInterval(handle),
};

export interface BoardAttachOptions {
  /** e.g. `ws://localhost:3700/api/stream/agent` — the token never goes here. */
  url: string;
  /** Carried in `hello`, never in the URL (query strings land in logs). */
  token: string;
  /** What this socket will honour, mirrored into `hello.capabilities`. */
  capabilities: BoardAttachCapability[];
  /** Defaults to ``pi-${process.pid}`` — the id a CLI child of pi derives. */
  agent?: string;
  /** Defaults to `"pi-extension"`. */
  harness?: string;
  /** Defaults to `process.pid`. */
  pid?: number;
  /**
   * The board this session streams to, mirrored into `hello.boardId` — the
   * ONLY way a multi-board token says which membership it means (the hosted
   * board refuses a name it does not cover). Absent for a local board, so a
   * local hello stays exactly what it was (ticket wf0nutvj6bjo9zlm070i8plx).
   */
  boardId?: string;
  /** Test seam; the default is the `ws` client every other adapter uses. */
  socketFactory?: (url: string) => AdapterSocket;
  /** Defaults to `HEARTBEAT_MS`. */
  heartbeatMs?: number;
  /** Defaults to `CONNECT_TIMEOUT_MS`; a test can shrink it without waiting. */
  connectTimeoutMs?: number;
  /** Test seam: a controllable clock. Defaults to the real one. */
  timers?: BoardAttachTimers;
  /**
   * Frames coming DOWN from the board (`open`, `input`, `close`). Parsed here so
   * the wiring receives a value, not a buffer: the socket is the decoding
   * boundary, and a malformed frame is dropped instead of thrown.
   */
  onMessage?: (frame: unknown) => void;
  /** Diagnostics, never protocol; stderr only — stdout would corrupt pi's TUI. */
  log?: (line: string) => void;
}

export interface BoardAttach {
  /** Idempotent; connection failures never throw. Creates nothing until called. */
  start(): void;
  /** Idempotent and terminal: closes the socket, clears every timer. */
  stop(): void;
  /** True only while the socket is open and `stop()` has not been called. */
  isOpen(): boolean;
  /** Queues nothing: while not open the frame is dropped, and it never throws. */
  send(frame: StreamAgentInbound): void;
}

/** `Error.message` or a string throw — one spelling for log details. */
const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export function createBoardAttach(options: BoardAttachOptions): BoardAttach {
  const log = options.log ?? (() => {});
  const timers = options.timers ?? GLOBAL_TIMERS;
  const factory =
    options.socketFactory ??
    ((url: string) =>
      // SAFETY: ws exposes exactly AdapterSocket's surface (send/close/on) —
      // its over-typed `on` narrows to the four events used here; the cast
      // only drops parameter types, never behaviour (same cast as stream-adapter).
      new NodeWebSocket(url) as unknown as AdapterSocket);

  let socket: AdapterSocket | null = null;
  let open = false;
  let started = false;
  let stopped = false;
  /** Failed attempts since the last successful open; drives the backoff. */
  let attempt = 0;
  /** True once the current "down" state has been logged (at most once per state). */
  let failureLogged = false;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let connectTimer: NodeJS.Timeout | null = null;

  /** Best-effort: a timer must never keep pi alive after the session ends (§6.4). */
  const unref = (handle: NodeJS.Timeout): void => {
    handle.unref?.();
  };

  const clearHeartbeat = (): void => {
    if (heartbeatTimer === null) return;
    timers.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  };

  const clearConnectTimer = (): void => {
    if (connectTimer === null) return;
    timers.clearTimeout(connectTimer);
    connectTimer = null;
  };

  /** Fire-and-forget write on the current socket; drops whatever is in the way. */
  const write = (body: StreamAgentInbound): void => {
    const s = socket;
    if (s === null || stopped) return;
    try {
      s.send(JSON.stringify(body));
    } catch {
      /* the socket died between the check and the send — the frame is gone */
    }
  };

  const startHeartbeat = (): void => {
    heartbeatTimer = timers.setInterval(() => {
      write({ t: "heartbeat" });
    }, options.heartbeatMs ?? HEARTBEAT_MS);
    unref(heartbeatTimer);
  };

  /** Exponential with a hard cap: 1 s, 2 s, 4 s … never above 30 s. */
  const retryDelay = (n: number): number =>
    Math.min(RETRY_BASE_DELAY_MS * 2 ** n, RETRY_MAX_DELAY_MS);

  const scheduleRetry = (detail: string): void => {
    if (stopped || retryTimer !== null) return;
    const delay = retryDelay(attempt);
    attempt += 1;
    // One persistent condition (board down) is ONE log, however many attempts
    // it takes; the next log is earned by a state change (a successful open).
    if (!failureLogged) {
      failureLogged = true;
      log(`attach failed: ${detail}; retry in ${delay}ms`);
    }
    retryTimer = timers.setTimeout(() => {
      retryTimer = null;
      connect();
    }, delay);
    unref(retryTimer);
  };

  /** A connect attempt that never throws: a factory throw is a failed attempt. */
  const attemptConnect = (): AdapterSocket | null => {
    try {
      return factory(options.url);
    } catch (err) {
      scheduleRetry(errorText(err));
      return null;
    }
  };

  const connect = (): void => {
    if (stopped || socket !== null || retryTimer !== null) return;
    const s = attemptConnect();
    if (s === null) return;
    socket = s;
    // Handlers are bound to THIS socket: a stale socket's late events must not
    // touch the new connection (or a retried connect would be torn down).
    s.on("open", (() => {
      onOpen(s);
    }) as never);
    s.on("error", ((err: unknown) => {
      onFail(s, errorText(err));
    }) as never);
    s.on("close", (() => {
      onFail(s, "connection closed");
    }) as never);
    // Frames coming DOWN from the board (`open` when a human clicks, `input` for
    // a typed line, `close` when they leave). Without this listener a chat could
    // be opened and the agent would never notice — the socket is the only channel.
    s.on("message", ((data: unknown) => {
      if (stopped || s !== socket) return; // a stale socket's traffic
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(data));
      } catch {
        return; /* not JSON — the board never sends prose, so drop it */
      }
      // Heartbeat ping-pong: answer the board's ping immediately, and still
      // pass the frame up (the wiring ignores `ping`).
      if (typeof parsed === "object" && parsed !== null && (parsed as { t?: unknown }).t === "ping") {
        write({ t: "pong" });
      }
      try {
        options.onMessage?.(parsed);
      } catch {
        /* the wiring must never take the socket down */
      }
    }) as never);
    // A connect that neither succeeds nor errors (black-holed network) must not
    // sit in CONNECTING forever — see CONNECT_TIMEOUT_MS.
    connectTimer = timers.setTimeout(() => {
      connectTimer = null;
      if (!open) onFail(s, `connect timeout after ${options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS}ms`);
    }, options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
    unref(connectTimer);
  };

  const onOpen = (s: AdapterSocket): void => {
    if (stopped || s !== socket) return;
    clearConnectTimer();
    open = true;
    attempt = 0;
    failureLogged = false;
    // FIRST frame out, always: `hello` before anything else may be written.
    write({
      t: "hello",
      v: HELLO_VERSION,
      token: options.token,
      agent: options.agent ?? `pi-${process.pid}`,
      harness: options.harness ?? "pi-extension",
      pid: options.pid ?? process.pid,
      // Spread, not a key: an undefined `boardId` must not appear in the JSON
      // at all, so a project without a pointer board sends the same bytes
      // it always did.
      ...(options.boardId ? { boardId: options.boardId } : {}),
      capabilities: options.capabilities,
    } satisfies StreamAgentHello);
    startHeartbeat();
    log(`attach open: ${options.url}`);
  };

  const onFail = (s: AdapterSocket | null, detail: string): void => {
    if (stopped) return;
    if (s !== null) {
      if (s !== socket) return; // a stale socket's error/close — already handled
      socket = null;
      try {
        s.close();
      } catch {
        /* already gone */
      }
    }
    open = false;
    clearHeartbeat();
    clearConnectTimer();
    scheduleRetry(detail);
  };

  return {
    start(): void {
      if (started || stopped) return;
      started = true;
      connect();
    },
    stop(): void {
      if (stopped) return;
      stopped = true;
      clearHeartbeat();
      clearConnectTimer();
      if (retryTimer !== null) {
        timers.clearTimeout(retryTimer);
        retryTimer = null;
      }
      const s = socket;
      socket = null;
      open = false;
      if (s !== null) {
        try {
          s.close();
        } catch {
          /* already gone */
        }
      }
    },
    isOpen(): boolean {
      return open && socket !== null && !stopped;
    },
    send(frame: StreamAgentInbound): void {
      // Closure state, not `this`: a caller that destructures `send` must still
      // get the same "drop while closed" behaviour (`this` would be undefined
      // and the frame would throw where the contract promises silence).
      if (!open || socket === null || stopped) return;
      write(frame);
    },
  };
}
