/**
 * `/api/stream/**` — the local board's half of the agent streaming chat
 * (child 2; paths are the local spelling of the hosted `/api/v0/stream/**`).
 *
 * TWO SOCKETS, ONE STORE:
 * - the AGENT socket (`/api/stream/agent`) is the harness: it registers with a
 *   token in its first frame, heartbeats, and is told `open` when a human
 *   clicks. It sends nothing until then — laziness is enforced here, not by the
 *   adapter alone: an agent that posts frames before an `open` gets
 *   `STREAM_CHAT_UNKNOWN`, because no chat exists yet.
 * - the VIEWER socket (`/api/stream/chats/:chatId?since=`) is the board: replay
 *   from the ring, then live. Closing it is what ends the session.
 *
 * `POST /api/stream/agents/:agentId/chats` is the click itself and the only
 * HTTP route: authz + idempotency (one live chat per agent) belong on it.
 *
 * Explicitly absent: any interaction with the notification feed, any persisted
 * transcript, any polling path, and any `/api/v1` spelling.
 */
import type { Express, Response } from "express";
import type { IncomingMessage } from "node:http";
import type { WebSocket, WebSocketServer } from "ws";
import {
  STREAM_AGENT_TTL_MS,
  STREAM_HEARTBEAT_MS,
  STREAM_PING_INTERVAL_MS,
  agentNameKey,
  liveAgentConflict,
  parseStreamAck,
  parseStreamAgentHello,
  parseStreamFramesBatch,
  parseStreamViewerInput,
  type StreamAgentStatus,
  type StreamCloseReason,
} from "@vibeflow-tools/shared";
import { StreamStore } from "../core/stream-store.js";
import { addAgent, findAgentByName } from "../core/agents/registry.js";

const AGENT_PATH = "/api/stream/agent";

/**
 * A dropped viewer socket gets this long to come back with `?since=`. An
 * EXPLICIT `{t:"close"}` (the human closed the panel) ends the chat at once —
 * the grace window exists only for a transport flap, which is exactly what the
 * per-chat ring is for. Three seconds: longer than any real reload's handshake,
 * short enough that an abandoned chat does not hold an agent session open.
 */
const STREAM_VIEWER_GRACE_MS = 10_000;
const CHAT_PREFIX = "/api/stream/chats/";

/** The server's own refusal helper, typed exactly as `server.ts` declares it. */
type Refuser = (res: Response, status: number, code: string, message: string) => void;

export interface StreamSocketOptions {
  /** The board's refusal helper, so the envelope matches every other route. */
  refuse: Refuser;
  /**
   * The project whose `.vibeflow/agents.json` receives an auto-registered row
   * when an agent attaches (registry reconciliation, ticket
   * xfa97qigae8um1hkqrmsz9b5). Absent in unit fixtures with no project.
   */
  projectDir?: string;
}

export interface StreamSockets {
  store: StreamStore;
  /** Returns true when this connection belongs to a stream path. */
  handleConnection(ws: WebSocket, req: IncomingMessage): boolean;
  /** Stop the TTL sweep (tests / server shutdown). */
  dispose(): void;
}

function pathOf(req: IncomingMessage): { path: string; query: URLSearchParams } {
  const url = req.url ?? "/";
  const q = url.indexOf("?");
  const path = q === -1 ? url : url.slice(0, q);
  return { path, query: new URLSearchParams(q === -1 ? "" : url.slice(q + 1)) };
}

function send(ws: WebSocket, body: unknown): void {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(body));
  } catch {
    /* the socket died between the check and the send — drop this frame */
  }
}

/** The process's store (one server per process) — the roster route reads it. */
let activeStore: StreamStore | null = null;
export function getStreamStore(): StreamStore | null {
  return activeStore;
}

/**
 * The process's LIVE agent sockets — the roster route reads it so
 * `streaming` follows the socket, not the registration (a registration
 * outlives its socket by up to a heartbeat TTL, and a row that claims
 * `streaming` for a dead socket is exactly the clickable-404 this flag
 * exists to prevent; ticket dtndhf173pcw5udosqcsxwse). Same module-level
 * pattern as `activeStore` because the roster route lives outside this
 * factory's scope.
 */
let activeAgentSockets: Map<string, WebSocket> | null = null;
export function isAgentSocketLive(agentId: string): boolean {
  return activeAgentSockets?.has(agentId) ?? false;
}

/** Per-agent names → status for the board that owns the sockets, or null. */
export function getInProcessAgentStatuses(now = Date.now()): Map<string, StreamAgentStatus> | null {
  if (activeStore === null || activeAgentSockets === null) return null;
  const store = activeStore;
  const sockets = activeAgentSockets;
  const out = new Map<string, StreamAgentStatus>();
  for (const agent of store.listAgents()) {
    out.set(agent.agent, store.agentStatus(agent.agentId, sockets.has(agent.agentId), now));
  }
  return out;
}

export function createStreamSockets(
  app: Express,
  // The sockets are mounted by the CALLER, which owns `wss`'s connection event;
  // it passes the server in deliberately (a single authority for upgrades) and
  // this factory only wires routes + per-connection handling.
  _wss: WebSocketServer,
  options: StreamSocketOptions,
): StreamSockets {
  const store = new StreamStore();
  activeStore = store;
  /**
   * Live agent sockets, keyed by the registration's agent id.
   *
   * NOT "the newest wins" (S12.2): a second registration for a name that is
   * already live is REFUSED, so this map can only ever be written by the
   * session that holds the name. See the `liveAgentConflict` guard in
   * `attachAgent` — the rule lives in `@vibeflow-tools/shared` so the hosted
   * twin cannot answer it differently.
   */
  const agentSockets = new Map<string, WebSocket>();
  activeAgentSockets = agentSockets;
  /** Viewer sockets per chat, so a close can reach every reader. */
  const viewerSockets = new Map<string, Set<WebSocket>>();
  /** Pending "the viewer did not come back" timers, cancelled on re-attach. */
  const graceTimers = new Map<string, NodeJS.Timeout>();
  /** Board → agent ping timers, one per attached socket (cleared on close). */
  const pingTimers = new Map<string, NodeJS.Timeout>();
  const clearPing = (agentId: string): void => {
    const timer = pingTimers.get(agentId);
    if (timer !== undefined) clearTimeout(timer);
    pingTimers.delete(agentId);
  };
  const schedulePing = (agentId: string, ws: WebSocket): void => {
    clearPing(agentId);
    // Jittered ~10-15 s so attached agents do not answer in lockstep.
    const jitter = Math.floor((Math.random() * 2 - 1) * 3000);
    const delay = Math.max(1000, STREAM_PING_INTERVAL_MS + jitter);
    const timer = setTimeout(() => {
      if (agentSockets.get(agentId) !== ws || ws.readyState !== 1) return;
      send(ws, { t: "ping" });
      schedulePing(agentId, ws);
    }, delay);
    timer.unref?.();
    pingTimers.set(agentId, timer);
  };

  const closeReasonText: Record<StreamCloseReason, string> = {
    closed: "closed",
    "agent-gone": "agent-gone",
    "viewer-gone": "viewer-gone",
    forbidden: "forbidden",
  };

  /** Tell every viewer of a chat that it is over (last frame they ever get). */
  const broadcastClose = (chatId: string, reason: StreamCloseReason): void => {
    const viewers = viewerSockets.get(chatId);
    if (!viewers) return;
    for (const viewer of viewers) {
      send(viewer, { t: "close", chatId, reason: closeReasonText[reason] });
      try {
        viewer.close();
      } catch {
        /* already gone */
      }
    }
    viewerSockets.delete(chatId);
  };

  /** Push newly stored frames to the viewers that are currently attached. */
  const fanOutFrames = (
    chatId: string,
    frames: unknown[],
    nextSeq: number,
    open: boolean,
  ): void => {
    const viewers = viewerSockets.get(chatId);
    if (!viewers) return;
    for (const viewer of viewers) {
      send(viewer, { t: "frames", chatId, frames, nextSeq, open });
    }
  };

  // ---- the click -----------------------------------------------------------
  app.post("/api/stream/agents/:agentId/chats", (req, res) => {
    const agentIdOrName = String((req.params as Record<string, string>).agentId ?? "");
    const wanted = decodeURIComponent(agentIdOrName);
    const byId = store.agentById(wanted);
    const byName = store
      .listAgents()
      .filter((record) => record.agent === wanted)
      // Prefer the one that can actually answer: a registration whose socket is
      // gone must never shadow the live one.
      .sort((a, b) => Number(agentSockets.has(b.agentId)) - Number(agentSockets.has(a.agentId)));
    const agent = byId ?? byName[0];
    if (!agent) {
      options.refuse(res, 404, "STREAM_AGENT_UNKNOWN", "no such streaming agent");
      return;
    }
    const agentSocket = agentSockets.get(agent.agentId);
    if (!agentSocket) {
      // Registered but not connected: the click cannot start a session, and
      // pretending otherwise would open a chat nobody can answer.
      options.refuse(res, 409, "STREAM_AGENT_OFFLINE", "that agent is not connected");
      return;
    }
    const result = store.openChat(agent.agentId);
    if (!result.ok) {
      const status = result.error.code === "STREAM_AGENT_UNKNOWN" ? 404 : 403;
      options.refuse(res, status, result.error.code, result.error.message);
      return;
    }
    // THE POINT OF THE WHOLE FEATURE: an idle agent learns, right here, that a
    // human opened its chat — that frame is what starts a fresh session.
    // Idempotent re-clicks re-send it, which the adapter treats as "already
    // open" rather than as a second session.
    send(agentSocket, { t: "open", chatId: result.value.chatId });
    res.json(result.value);
  });

  // ---- the supervisor steer ------------------------------------------------
  /**
   * `POST /api/stream/agents/:agentId/steer` — an AGENT's correction delivered
   * into a turn that is running right now (ADR-0008 item 7; ticket
   * kr4dkgqumwwfegvmacq2w7tx).
   *
   * Deliberately a separate route from the viewer's `input`: the viewer route
   * exists only while a human is attached, and a viewer that leaves starts the
   * grace timer that ENDS the chat — right for a browser tab, wrong for a
   * supervisor that only wanted to say one line.
   *
   * WHAT IT REFUSES, because a silent drop is worse than a refusal:
   *  - no socket for that agent → `STREAM_AGENT_OFFLINE` (409): the answer is a
   *    board act, not a queue;
   *  - a live socket with no running chat → `STREAM_NO_LIVE_TURN` (409): nothing
   *    is executing, so there is nothing to correct;
   *  - an agent that did not declare `input` → `STREAM_INPUT_NOT_ALLOWED`;
   *  - a second steer in the same turn → `STEER_ALREADY_THIS_TURN`.
   *
   * Authorization: the local board's documented loopback rule covers this route
   * exactly like every other `/api` path (parity gap, unchanged). The POLICY —
   * who is above whom, whether this project even enables input — is decided in
   * the CLI operation that calls it, because that is where the registry, the
   * config and `$VIBEFLOW_ACTOR` live. This route only relays.
   */
  app.post("/api/stream/agents/:agentId/steer", (req, res) => {
    const wanted = decodeURIComponent(String((req.params as Record<string, string>).agentId ?? ""));
    const body = (req.body ?? {}) as Record<string, unknown>;
    const text = typeof body.text === "string" ? body.text : "";
    const by =
      typeof body.actor === "string" && body.actor.trim() !== "" ? body.actor.trim() : "agent";
    if (text.trim() === "") {
      options.refuse(res, 400, "STREAM_BAD_FRAME", "a steer needs text");
      return;
    }
    const agent =
      store.agentById(wanted) ??
      store
        .listAgents()
        .filter((record) => record.agent === wanted)
        // Same preference as the click: a registration whose socket is gone must
        // never shadow the live one.
        .sort((a, b) => Number(agentSockets.has(b.agentId)) - Number(agentSockets.has(a.agentId)))[0];
    if (!agent) {
      options.refuse(res, 404, "STREAM_AGENT_UNKNOWN", "no such streaming agent");
      return;
    }
    const agentSocket = agentSockets.get(agent.agentId);
    if (!agentSocket) {
      options.refuse(res, 409, "STREAM_AGENT_OFFLINE", "that agent is not connected");
      return;
    }
    const chat = store.getChatsForAgent(agent.agentId).find((record) => record.open);
    if (!chat) {
      options.refuse(
        res,
        409,
        "STREAM_NO_LIVE_TURN",
        "that agent has no running session to steer — assign the work or edit the ticket instead",
      );
      return;
    }
    const steered = store.steerInput(chat.chatId, text, by);
    if (!steered.ok) {
      options.refuse(
        res,
        steered.error.code === "STREAM_CHAT_UNKNOWN" ? 404 : 409,
        steered.error.code,
        steered.error.message,
      );
      return;
    }
    // The `system` echo is what a human watching the panel reads; the correction
    // itself rides the SAME frame the human input path sends, so a harness needs
    // no second code path to receive it.
    const after = store.getChat(chat.chatId);
    const echoed = after?.frames.filter((frame) => frame.seq === steered.value.seq) ?? [];
    fanOutFrames(chat.chatId, echoed, after?.nextSeq ?? 0, after?.open ?? false);
    send(agentSocket, {
      t: "input",
      chatId: chat.chatId,
      seq: steered.value.seq,
      text,
    });
    res.json({ chatId: chat.chatId, seq: steered.value.seq, turn: steered.value.turn });
  });

  // ---- sockets -------------------------------------------------------------
  const attachAgent = (ws: WebSocket): void => {
    let agentId: string | null = null;

    const onRegistered = (raw: unknown): void => {
      const parsed = parseStreamAgentHello(raw);
      if (!parsed.ok) {
        send(ws, { t: "error", code: "STREAM_BAD_HELLO", message: parsed.reason });
        try {
          ws.close();
        } catch {
          /* already gone */
        }
        return;
      }
      const hello = parsed.value;
      // ONE NAME, ONE LIVE SESSION (S12.2). Both maps key on AGENT ID, so a
      // second registration under a name that is already live used to REPLACE
      // the first socket in place: the first machine kept heartbeating into a
      // connection nobody read, believed it was attached, and every click went
      // to the second. The loser was never told. Refuse instead — and refuse
      // BEFORE `registerAgent`, so a loser cannot refresh (or steal the token
      // of) the row the winner is serving. The decision itself is shared code.
      const nameKey = agentNameKey(hello.agent);
      const holder = store.listAgents().find((row) => agentNameKey(row.agent) === nameKey);
      const holderSocket = holder === undefined ? undefined : agentSockets.get(holder.agentId);
      const conflict = liveAgentConflict({
        // The BOARD's spelling: the refusal names the agent as it is listed.
        name: holder?.agent ?? hello.agent,
        holder:
          holder === undefined || holderSocket === undefined
            ? null
            : {
                harness: holder.harness,
                ...(holder.pid !== undefined ? { pid: holder.pid } : {}),
                lastSeen: holder.lastSeen,
                socketOpen: holderSocket.readyState === 1,
              },
        now: Date.now(),
        ttlMs: STREAM_AGENT_TTL_MS,
        sameSocket: holderSocket === ws,
      });
      if (conflict !== null) {
        // Named, not silent: a refusal the loser can act on (stop the other
        // session, or present a different name). Nothing is registered, no chat
        // is touched, and the holder keeps the row.
        send(ws, { t: "error", ...conflict });
        try {
          ws.close();
        } catch {
          /* already gone */
        }
        return;
      }
      const registration = store.registerAgent({
        agent: hello.agent,
        harness: hello.harness,
        ...(hello.pid !== undefined ? { pid: hello.pid } : {}),
        ...(hello.taskId !== undefined ? { taskId: hello.taskId } : {}),
        token: hello.token,
        ...(hello.capabilities !== undefined ? { capabilities: hello.capabilities } : {}),
      });
      agentId = registration.agentId;
      agentSockets.set(registration.agentId, ws);
      // REGISTRY RECONCILIATION: every attach guarantees a Team panel row.
      // Auto-created as a muted worker (never the front door); an existing row
      // is left untouched.
      // A pi-extension attach presents a PROCESS ALIAS (`pi-<pid>`) that dies
      // with the session and registers no row by design (ticket
      // x03nmltjryq2sl5jlntv8mei; pinned by pi-extension-watching). Every other
      // attach (agents chat/run named or cli-*) reconciles a row.
      if (options.projectDir !== undefined && hello.harness !== "pi-extension") {
        try {
          if (findAgentByName(options.projectDir, hello.agent) === null) {
            const harness =
              hello.harness === "pi" || hello.harness === "hosted" || hello.harness === "custom"
                ? hello.harness
                : "custom";
            addAgent(options.projectDir, {
              name: hello.agent,
              role: "worker",
              harness,
              harnessVersion: null,
            });
          }
        } catch {
          /* the board's cap/refusal never blocks the socket attach */
        }
      }
      schedulePing(registration.agentId, ws);
      send(ws, {
        t: "registered",
        agentId: registration.agentId,
        ttlMs: registration.ttlMs,
      });
      // Whatever a previous socket left queued for this agent is NOT replayed:
      // an `open` is a fresh session, so nothing from before it may leak in.
      // Never silent, though (ticket mvsdpw0zdknkh0ocqr4q7gl1): every discarded
      // line is logged and, while its chat is still open, named to the viewer
      // as a refusal instead of vanishing.
      for (const chat of [...store.getChatsForAgent(registration.agentId)]) {
        const drained = store.drainInput(chat.chatId, registration.agentId);
        if (!drained.ok || drained.value.length === 0) continue;
        const dropped = drained.value;
        console.warn(
          `[vibeflow] refused ${dropped.length} undelivered input line(s) for chat ${chat.chatId}: ` +
            "the agent reconnected and its previous session is gone (not replayed)",
        );
        if (!chat.open) continue;
        const frames = dropped.map((item) => ({
          kind: "system" as const,
          role: "system" as const,
          text: `message not delivered: the agent reconnected before line ${item.seq} reached the session`,
        }));
        const appended = store.appendFrames(chat.chatId, registration.agentId, frames);
        if (appended.ok) {
          const after = store.getChat(chat.chatId);
          fanOutFrames(chat.chatId, appended.value, after?.nextSeq ?? 0, after?.open ?? false);
        }
      }
    };

    ws.on("message", (raw) => {
      let body: unknown;
      try {
        body = JSON.parse(String(raw));
      } catch {
        send(ws, { t: "error", code: "STREAM_BAD_FRAME", message: "frames must be JSON" });
        return;
      }
      const type = (body as { t?: unknown }).t;
      if (type === "hello") {
        onRegistered(body);
        return;
      }
      if (agentId === null) {
        send(ws, { t: "error", code: "STREAM_BAD_HELLO", message: "hello first" });
        return;
      }
      if (type === "heartbeat" || type === "pong") {
        // `pong` answers the board's ping; `heartbeat` is the older clients'
        // spelling and shares the same liveness clock (back-compat).
        store.pong(agentId);
        return;
      }
      if (type === "frames") {
        const parsed = parseStreamFramesBatch(body);
        if (!parsed.ok) {
          send(ws, { t: "error", code: "STREAM_BAD_FRAME", message: parsed.reason });
          return;
        }
        const appended = store.appendFrames(parsed.value.chatId, agentId, parsed.value.frames);
        if (!appended.ok) {
          send(ws, { t: "error", code: appended.error.code, message: appended.error.message });
          return;
        }
        const chat = store.getChat(parsed.value.chatId);
        fanOutFrames(parsed.value.chatId, appended.value, chat?.nextSeq ?? 0, chat?.open ?? false);
        return;
      }
      if (type === "ack") {
        // Delivery receipt (ticket n25g60ursjbm10dhoxy9bsgb): the harness saying
        // it took (or has seen) a typed line. The store mints the server-owned
        // `receipt` frame; the viewer sees the transition pushed like any frame.
        const parsed = parseStreamAck(body);
        if (!parsed.ok) {
          send(ws, { t: "error", code: "STREAM_BAD_FRAME", message: parsed.reason });
          return;
        }
        const acked = store.ackInput(
          parsed.value.chatId,
          agentId,
          parsed.value.seq,
          parsed.value.status,
        );
        if (!acked.ok) {
          send(ws, { t: "error", code: acked.error.code, message: acked.error.message });
          return;
        }
        if (acked.value.frames.length > 0) {
          const chat = store.getChat(parsed.value.chatId);
          fanOutFrames(
            parsed.value.chatId,
            acked.value.frames,
            chat?.nextSeq ?? 0,
            chat?.open ?? false,
          );
        }
        return;
      }
      if (type === "end") {
        const chatId = (body as { chatId?: unknown }).chatId;
        if (typeof chatId !== "string") return;
        const reasonRaw = (body as { reason?: unknown }).reason;
        const reason: StreamCloseReason =
          reasonRaw === "agent-gone" || reasonRaw === "viewer-gone" || reasonRaw === "forbidden"
            ? reasonRaw
            : "closed";
        const chat = store.closeChat(chatId, reason);
        if (chat) broadcastClose(chatId, reason);
        return;
      }
      send(ws, { t: "error", code: "STREAM_BAD_FRAME", message: "unknown frame type" });
    });

    ws.on("close", () => {
      if (agentId === null) return;
      if (agentSockets.get(agentId) === ws) {
        agentSockets.delete(agentId);
        clearPing(agentId);
      }
      // The session is over when its socket is: close the chats this agent
      // owned so no viewer keeps waiting on a stream that cannot continue.
      for (const chat of store.closeChatsForAgent(agentId, "agent-gone")) {
        broadcastClose(chat, "agent-gone");
      }
    });
  };

  const attachViewer = (ws: WebSocket, chatId: string, since: number): void => {
    const attached = store.attachViewer(chatId, since);
    if (!attached.ok) {
      // A chat this board does not know (it restarted, or the link is stale)
      // must be ANSWERED, not left hanging: an empty window with `open:false`
      // then a close frame is exactly what the panel renders as "ended".
      send(ws, { t: "frames", chatId, frames: [], nextSeq: 0, open: false });
      send(ws, { t: "close", chatId, reason: "closed" });
      try {
        ws.close();
      } catch {
        /* already gone */
      }
      return;
    }
    const { chat, replay } = attached.value;
    // A viewer that comes back inside the grace window keeps the same session:
    // cancel the pending "nobody came back" close before it fires.
    const pending = graceTimers.get(chatId);
    if (pending) {
      clearTimeout(pending);
      graceTimers.delete(chatId);
    }
    const set = viewerSockets.get(chatId) ?? new Set<WebSocket>();
    set.add(ws);
    viewerSockets.set(chatId, set);
    // Replay first, then live: a reader that reconnects with `?since=` sees a
    // gap-free window, and `open:false` tells it the session already ended.
    send(ws, { t: "frames", chatId, frames: replay, nextSeq: chat.nextSeq - 1, open: chat.open });
    if (!chat.open) {
      send(ws, { t: "close", chatId, reason: chat.closedReason ?? "closed" });
    }

    ws.on("message", (raw) => {
      let body: unknown;
      try {
        body = JSON.parse(String(raw));
      } catch {
        return;
      }
      const type = (body as { t?: unknown }).t;
      if (type === "input") {
        const parsed = parseStreamViewerInput(body);
        if (!parsed.ok) {
          send(ws, { t: "error", code: "STREAM_BAD_FRAME", message: parsed.reason });
          return;
        }
        const pushed = store.pushInput(
          chatId,
          parsed.value.text,
          parsed.value.images,
          parsed.value.clientId,
        );
        if (!pushed.ok) {
          send(ws, { t: "error", code: pushed.error.code, message: pushed.error.message });
          return;
        }
        // The echo comes from the STORE (seq + at assigned there), so the
        // viewer and the agent agree on the order of one conversation. It
        // carries the accepted line AND its `sent` receipt together.
        const after = store.getChat(chatId);
        fanOutFrames(chatId, pushed.value.frames, after?.nextSeq ?? 0, after?.open ?? false);
        const agentSocket = agentSockets.get(pushed.value.agentId);
        if (agentSocket !== undefined && agentSocket.readyState === 1) {
          send(agentSocket, {
            t: "input",
            chatId,
            seq: pushed.value.seq,
            text: parsed.value.text,
            // Straight through, never stored: the harness turns these into pi
            // ImageContent parts on the human's own machine.
            ...(parsed.value.images !== undefined ? { images: parsed.value.images } : {}),
            ...(parsed.value.clientId !== undefined ? { clientId: parsed.value.clientId } : {}),
          });
          // Handed over: no longer pending, so a later `hello` cannot mistake
          // this delivered line for one that was dropped.
          store.removePendingInput(chatId, pushed.value.agentId, pushed.value.seq);
        } else {
          // No live transport: the line cannot be delivered. Refuse it visibly
          // (logged + stored `system` frame) instead of leaving it in
          // pendingInput to be discarded silently at the next `hello`
          // (ticket mvsdpw0zdknkh0ocqr4q7gl1).
          console.warn(
            `[vibeflow] input line ${pushed.value.seq} for chat ${chatId} has no live agent socket — refusing`,
          );
          store.removePendingInput(chatId, pushed.value.agentId, pushed.value.seq);
          const refused = store.appendFrames(chatId, pushed.value.agentId, [
            {
              kind: "system",
              role: "system",
              text: `message not delivered: the agent is not connected (line ${pushed.value.seq})`,
            },
          ]);
          if (refused.ok) {
            const afterRefusal = store.getChat(chatId);
            fanOutFrames(
              chatId,
              refused.value,
              afterRefusal?.nextSeq ?? 0,
              afterRefusal?.open ?? false,
            );
          }
        }
        return;
      }
      if (type === "close") {
        // Explicit: the human closed the panel. No grace — end it now.
        const timer = graceTimers.get(chatId);
        if (timer) {
          clearTimeout(timer);
          graceTimers.delete(chatId);
        }
        endChat(chatId, "viewer-gone");
      }
    });

    ws.on("close", () => {
      const set2 = viewerSockets.get(chatId);
      set2?.delete(ws);
      const detached = store.detachViewer(chatId);
      if (!detached) return;
      if (!detached.lastViewer) return;
      // The transport dropped (no `close` frame). Give the reader a moment to
      // reconnect with `?since=`; if it does not, the session ends.
      const existing = graceTimers.get(chatId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        graceTimers.delete(chatId);
        endChat(chatId, "viewer-gone");
      }, STREAM_VIEWER_GRACE_MS);
      timer.unref?.();
      graceTimers.set(chatId, timer);
    });
  };

  /** One exit for both sides: close in the store, tell viewers and the agent. */
  const endChat = (chatId: string, reason: StreamCloseReason): void => {
    const timer = graceTimers.get(chatId);
    if (timer) {
      clearTimeout(timer);
      graceTimers.delete(chatId);
    }
    const chat = store.closeChat(chatId, reason);
    if (!chat) return;
    const agentSocket = agentSockets.get(chat.agentId);
    if (agentSocket) send(agentSocket, { t: "close", chatId, reason: closeReasonText[reason] });
    broadcastClose(chatId, reason);
  };

  const sweep = setInterval(() => {
    const expired = store.expire();
    for (const chatId of expired.chats) broadcastClose(chatId, "agent-gone");
  }, Math.min(STREAM_HEARTBEAT_MS, STREAM_AGENT_TTL_MS));
  // Never keep the process alive for the sweep (tests, CLI exit).
  sweep.unref?.();

  const handleConnection = (ws: WebSocket, req: IncomingMessage): boolean => {
    const { path, query } = pathOf(req);
    if (path === AGENT_PATH) {
      attachAgent(ws);
      return true;
    }
    if (path.startsWith(CHAT_PREFIX)) {
      const chatId = decodeURIComponent(path.slice(CHAT_PREFIX.length));
      const sinceRaw = query.get("since");
      const since = sinceRaw !== null && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : 0;
      attachViewer(ws, chatId, since);
      return true;
    }
    return false;
  };

  return {
    store,
    handleConnection,
    dispose() {
      clearInterval(sweep);
      for (const timer of pingTimers.values()) clearTimeout(timer);
      pingTimers.clear();
      for (const timer of graceTimers.values()) clearTimeout(timer);
      graceTimers.clear();
      for (const set of viewerSockets.values()) {
        for (const viewer of set) {
          try {
            viewer.close();
          } catch {
            /* already gone */
          }
        }
      }
      viewerSockets.clear();
      agentSockets.clear();
    },
  };
}

/** Exposed for the server's `wss` wiring and for tests. */
export const STREAM_AGENT_SOCKET_PATH = AGENT_PATH;
export const STREAM_CHAT_SOCKET_PREFIX = CHAT_PREFIX;
export type { WebSocketServer };
