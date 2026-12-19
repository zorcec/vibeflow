/**
 * The stream adapter (child 4): what `vibeflow agents chat --stream` runs.
 *
 * THE TWO INVARIANTS THIS FILE EXISTS FOR:
 * 1. **LAZY.** Before an `open`, no child process exists, nothing is buffered
 *    and nothing is sent. The adapter's only outbound traffic while idle is a
 *    heartbeat — that is the whole difference between "an agent that can stream"
 *    and "an agent streaming into the void".
 * 2. **FRESH PER CHAT.** Every `open` starts a NEW session from zero; every
 *    `close` kills it. There is no history hand-off, no pre-roll and no queue:
 *    a chat is a window, not a memory (owner decision, 2026-12-05).
 *
 * TRANSPORT: ONE websocket, `ws` (already a shipped dependency). The token goes
 * in the `hello` frame, never the URL.
 */
import { WebSocket as NodeWebSocket } from "ws";
import {
  STREAM_BATCH_FLUSH_BYTES,
  STREAM_BATCH_FLUSH_MS,
  STREAM_BATCH_MAX_FRAMES,
  STREAM_PROTOCOL_VERSION,
  STREAM_TEXT_MAX,
  type StreamAgentOutbound,
} from "@vibeflow-tools/shared";
import type { StreamFrameInput } from "../stream-store.js";
import { startPiRpcSession, type PiRpcSession, type PiSpawn } from "./pi-rpc.js";
import type { ChatMcpConfigOptions } from "./chat-mcp.js";
import {
  createSubscriberIdentity,
  registerNotificationSubscriber,
} from "../notifications-subscribers.js";

/** Minimal socket surface, so a test can drive the adapter without a network. */
export interface AdapterSocket {
  send(data: string): void;
  close(): void;
  on(event: "open" | "close" | "error" | "message", handler: (...args: never[]) => void): void;
}

export interface StreamAdapterOptions {
  /** e.g. `ws://localhost:3700/api/stream/agent`. */
  url: string;
  /** The agent's credential — carried in `hello`, never the URL. */
  token: string;
  agent: string;
  /** `pi` by default; tests point this at a scripted node process. */
  harness?: string;
  /**
   * The model this agent's row carries (`settings.model`). Absent/null means
   * NO `--model` flag — the harness default, exactly the old behaviour. Read
   * from the registry by the attach command and passed through to every fresh
   * pi session this adapter spawns.
   */
  model?: string | null;
  pid?: number;
  taskId?: string;
  /** `off` declares `capabilities: ["stream"]` and refuses viewer input. */
  input?: "on" | "off";
  /** Injected seams. */
  socketFactory?: (url: string) => AdapterSocket;
  spawn?: PiSpawn;
  cwd?: string;
  /** Environment for the child process (tests point PATH at a scripted pi). */
  env?: NodeJS.ProcessEnv;
  /** Test seams for the auto-registered vibeflow MCP config. */
  mcpConfig?: Partial<ChatMcpConfigOptions>;
  heartbeatMs?: number;
  /**
   * The Watching roster (owner, 2026-12-07: one command, not two). An agent
   * that streams IS an agent that is watching — the row and the chat are the
   * same presence, so the adapter registers the SAME subscriber identity the
   * follower would (`createSubscriberIdentity` derives one id per agent, so the
   * two never produce two rows) on attach and on every heartbeat.
   *
   * Best-effort by construction: a board that refuses the registration must
   * never stop a chat that is already attached.
   */
  follower?: { projectDir: string; target: "local" | "online" };
  /** Test seam: replace the registration call (defaults to the real one). */
  refreshFollower?: () => Promise<void>;
  /** Diagnostics (never protocol). */
  log?: (line: string) => void;
  /** Called when the server closes the socket for good. */
  onFinished?: (reason: string) => void;
}

/**
 * A BOARD'S NAMED REFUSAL OF THE REGISTRATION (S12.2 and friends).
 *
 * The board answers a `hello` it will not accept with `{t:"error",code,message}`
 * and closes. That is a DECISION, not a transport hiccup, so it must reach the
 * caller as itself: `start()` used to reject with whatever the close produced
 * ("the board closed the stream before registration"), which `agents run`
 * reported as `STREAM_ATTACH_FAILED` + "Is the board running?" — the wrong
 * diagnosis for a live board that has just told the operator, by name, that
 * somebody else holds this agent.
 */
export class StreamRegistrationRefusedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "StreamRegistrationRefusedError";
    this.code = code;
  }
}

export interface StreamAdapter {
  /** Resolves once the server has acknowledged the registration. */
  start(): Promise<void>;
  /** Stop everything (Ctrl-C): kill any session, close the socket. */
  stop(): void;
  /** Test/introspection: frames POSTed so far (the laziness proof). */
  framesSent(): number;
  /** Test/introspection: whether a child session is running right now. */
  sessionRunning(): boolean;
}

export function createStreamAdapter(options: StreamAdapterOptions): StreamAdapter {
  const log = options.log ?? (() => {});
  const factory =
    options.socketFactory ?? ((url: string) => new NodeWebSocket(url) as unknown as AdapterSocket);
  const socket = factory(options.url);
  let socketOpen = false;
  /** Sends the hello exactly once, whoever gets there first. */
  let hello: (() => void) | null = () => {
    send({
      t: "hello",
      v: STREAM_PROTOCOL_VERSION,
      token: options.token,
      agent: options.agent,
      harness: options.harness ?? "pi",
      ...(options.pid !== undefined ? { pid: options.pid } : {}),
      ...(options.taskId !== undefined ? { taskId: options.taskId } : {}),
      capabilities: options.input === "off" ? ["stream"] : ["stream", "input"],
    } as unknown);
    hello = null;
  };
  /** Attached at CONSTRUCTION: the socket can open before `start()` is called. */
  socket.on("open", (() => {
    socketOpen = true;
    hello?.();
  }) as never);

  let session: PiRpcSession | null = null;
  let currentChatId: string | null = null;
  let framesSent = 0;
  let heartbeat: NodeJS.Timeout | null = null;
  let flushTimer: NodeJS.Timeout | null = null;
  let pending: StreamFrameInput[] = [];
  let pendingBytes = 0;
  /**
   * Typed lines handed to the session that have not yet produced any output.
   * The harness acks `delivered` on hand-over and `read` on the first frame the
   * session emits afterwards (ticket n25g60ursjbm10dhoxy9bsgb) — the board owns
   * the status, these are the recipient's own facts.
   */
  let awaitingRead: Array<{ chatId: string; seq: number }> = [];
  let stopped = false;
  /** Resolves `start()`; cleared once the board acknowledges the registration. */
  let registered: (() => void) | null = null;
  /** Rejects `start()` with the board's OWN refusal (see the class above). */
  let refuseRegistration: ((code: string, message: string) => void) | null = null;
  /** True once the board refused; the close that follows is not a shutdown. */
  let refusedRegistration = false;

  const refreshFollower = options.refreshFollower ?? (async () => {
    if (options.follower === undefined) return;
    await registerNotificationSubscriber(
      options.follower.projectDir,
      options.follower.target,
      createSubscriberIdentity(),
    );
  });

  /** Never throws: the row is a convenience, the stream is the feature. */
  const touchFollower = () => {
    void refreshFollower().catch((err: unknown) => {
      log(`watching row not refreshed: ${err instanceof Error ? err.message : String(err)}`);
    });
  };

  const send = (body: unknown) => {
    if (stopped) return;
    try {
      socket.send(JSON.stringify(body));
    } catch {
      /* the socket is gone; stop() will clean up */
    }
  };

  /** Batches are bounded by time OR size, whichever comes first (contract). */
  const flush = (chatId: string) => {
    if (pending.length === 0) return;
    const batch = pending.splice(0, STREAM_BATCH_MAX_FRAMES);
    pendingBytes = 0;
    framesSent += batch.length;
    send({ t: "frames", chatId, frames: batch });
    if (pending.length > 0) scheduleFlush(chatId);
  };

  const scheduleFlush = (chatId: string) => {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush(chatId);
    }, STREAM_BATCH_FLUSH_MS);
  };

  const enqueue = (chatId: string, frames: StreamFrameInput[]) => {
    for (const frame of frames) {
      pending.push(frame);
      pendingBytes += JSON.stringify(frame).length;
    }
    // A big burst flushes immediately rather than waiting for the timer.
    if (pendingBytes >= STREAM_BATCH_FLUSH_BYTES) {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      flush(chatId);
      return;
    }
    scheduleFlush(chatId);
  };

  const killSession = () => {
    if (session !== null) {
      session.kill();
      session = null;
    }
    currentChatId = null;
    pending = [];
    pendingBytes = 0;
    awaitingRead = [];
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  /** The session produced output after a delivered line → the line is read. */
  const ackRead = (chatId: string): void => {
    if (awaitingRead.length === 0) return;
    const due = awaitingRead.filter((item) => item.chatId === chatId);
    if (due.length === 0) return;
    awaitingRead = awaitingRead.filter((item) => item.chatId !== chatId);
    for (const item of due) {
      send({ t: "ack", chatId: item.chatId, seq: item.seq, status: "read" });
    }
  };

  /** `open` is the ONLY place a session starts. */
  const startSession = (chatId: string) => {
    if (session !== null) {
      // A second `open` for the same chat is an idempotent re-click; a different
      // chat means the previous one ended without a close frame reaching us.
      if (currentChatId === chatId) return;
      killSession();
    }
    currentChatId = chatId;
    session = startPiRpcSession({
      agent: options.agent,
      chatId,
      ...(options.model != null ? { model: options.model } : {}),
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.mcpConfig !== undefined ? { mcpConfig: options.mcpConfig } : {}),
      ...(options.spawn !== undefined ? { spawn: options.spawn } : {}),
      onFrames: (frames) => {
        ackRead(chatId);
        enqueue(chatId, frames);
      },
      onExit: (reason, detail) => {
        log(`session ended (${reason}${detail !== undefined ? `: ${detail}` : ""})`);
        const endedChat = currentChatId;
        session = null;
        currentChatId = null;
        if (endedChat !== null) {
          // Tell the board the chat is over; its viewers get a close frame.
          send({ t: "end", chatId: endedChat, reason: reason === "error" ? "agent-gone" : "closed" });
        }
      },
    });
    log(`session started for ${chatId}`);
  };

  const onMessage = (raw: string) => {
    let body: StreamAgentOutbound;
    try {
      body = JSON.parse(raw) as StreamAgentOutbound;
    } catch {
      return;
    }
    if (body.t === "ping") {
      // Heartbeat ping-pong (ticket xfa97qigae8um1hkqrmsz9b5): the board pings
      // attached agents and timestamps each pong.
      send({ t: "pong" });
      return;
    }
    if (body.t === "registered") {
      // The Watching row is part of being attached (owner: one command, not
      // two): the same identity the follower would use, so there is ONE row.
      touchFollower();
      registered?.();
      registered = null;
      return;
    }
    if (body.t === "open") {
      startSession(body.chatId);
      return;
    }
    if (body.t === "input") {
      if (options.input === "off") {
        log("refused viewer input: this session declared --input off");
        // A refusal is visible, never silence: the panel renders `system`.
        enqueue(body.chatId, [
          {
            kind: "system",
            role: "system",
            text: "message not delivered: this agent does not accept typed input",
          },
        ]);
        return;
      }
      if (session === null || currentChatId !== body.chatId) {
        // The session is not (or not yet) serving this chat — e.g. a line that
        // arrived before the stream adapter received `open`. Silence here used
        // to look exactly like a delivery; say so instead.
        const why = session === null ? "chat session not ready" : "chat session is for another chat";
        log(`refused viewer input for chat ${body.chatId}: ${why}`);
        enqueue(body.chatId, [
          {
            kind: "system",
            role: "system",
            text: `message not delivered: ${why}`,
          },
        ]);
        return;
      }
      // Delivery receipts (ticket n25g60ursjbm10dhoxy9bsgb): `delivered` means
      // pi ACCEPTED the line, not that the write left our buffer. The RPC
      // response is correlated by id; a refusal surfaces as a visible `system`
      // frame and NEVER advances the receipt (ticket mvsdpw0zdknkh0ocqr4q7gl1).
      const chatId = body.chatId;
      const seq = body.seq;
      session.prompt(body.text, (result) => {
        if (result.ok) {
          send({ t: "ack", chatId, seq, status: "delivered" });
          awaitingRead.push({ chatId, seq });
          return;
        }
        const detail = result.error ?? "pi rejected the prompt";
        log(`pi refused prompt for chat ${chatId} seq ${seq}: ${detail}`);
        if (stopped || currentChatId !== chatId) return;
        enqueue(chatId, [
          {
            kind: "system",
            role: "system",
            text: `message not delivered: ${detail}`.slice(0, STREAM_TEXT_MAX),
          },
        ]);
      });
      return;
    }
    if (body.t === "close") {
      // The board ended the chat: the session that served it must die with it.
      if (currentChatId === body.chatId) killSession();
      return;
    }
    if (body.t === "error") {
      log(`board refused: ${body.code} ${body.message}`);
      // BEFORE the ack, an error frame IS the answer to `start()`: the board has
      // decided this session may not attach (e.g. `AGENT_ALREADY_LIVE` — another
      // machine is streaming under this name). Surface it as the named refusal
      // instead of letting the close read as a dead board.
      if (registered !== null) {
        refusedRegistration = true;
        refuseRegistration?.(body.code, body.message);
      }
    }
  };

  const start = () =>
    new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };
      const timer = setTimeout(
        () => settle(() => reject(new Error("registration timed out"))),
        10_000,
      );
      registered = () => {
        clearTimeout(timer);
        settle(resolve);
      };
      refuseRegistration = (code, message) => {
        clearTimeout(timer);
        settle(() => reject(new StreamRegistrationRefusedError(code, message)));
      };
      // The socket may ALREADY be open (constructed a tick earlier): say hello
      // now instead of waiting for an `open` event that already fired.
      if (socketOpen) hello?.();
      socket.on("message", ((data: { toString(): string }) => onMessage(String(data))) as never);
      socket.on("close", (() => {
        clearTimeout(timer);
        // Closing BEFORE registration is a failed attach, not a finished chat:
        // report it instead of leaving `start()` pending for ever.
        settle(() => reject(new Error("the board closed the stream before registration")));
        // A refused registration is NOT a finished session: the caller turns the
        // refusal into the operator's one line and exits. Firing `onFinished`
        // here would report "stream closed" (and, in `agents run`, exit 0) over a
        // refusal that did not attach anything.
        if (!stopped && !refusedRegistration) {
          killSession();
          options.onFinished?.("closed");
        }
      }) as never);
      socket.on("error", ((err: unknown) => {
        // A silent attach failure is the worst kind: say WHY (a refused port
        // reads as "registration timed out" otherwise).
        log(`socket error: ${err instanceof Error ? err.message : String(err)}`);
      }) as never);

      const beat = options.heartbeatMs ?? 30_000;
      heartbeat = setInterval(() => {
        send({ t: "heartbeat" });
        touchFollower();
      }, beat);
      heartbeat.unref?.();
    });

  return {
    start,
    stop() {
      if (stopped) return;
      stopped = true;
      if (heartbeat !== null) clearInterval(heartbeat);
      killSession();
      try {
        socket.close();
      } catch {
        /* already gone */
      }
    },
    framesSent: () => framesSent,
    sessionRunning: () => session !== null,
  };
}
