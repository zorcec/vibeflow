/**
 * In-memory store for agent streaming chats (child 2 of the streaming-chat
 * feature; contract in `packages/shared/src/stream-protocol.ts`).
 *
 * NOTHING HERE TOUCHES DISK. No task mutation, no `.vibeflow/notifications.jsonl`,
 * no notification ring, no event bus: a chat is a window between one human and
 * one agent, and when it closes the only trace is gone. That is the point of the
 * feature, not an omission.
 *
 * LIFETIME: an agent lives while it heartbeats (TTL, same constant as the
 * notification subscribers). A chat lives while its viewer is attached and its
 * agent is alive; `seq` starts at 1 for every chat, so a re-opened chat is a new
 * chatId with a fresh ring. The ring exists for a VIEWER RECONNECT only — it is
 * not a transcript and it is not served after the chat ends.
 *
 * ORDER: `seq` is assigned here, monotonically, and never by a client. That is
 * what makes `?since=` meaningful: replay is a filter over a sequence the
 * server owns.
 */

import { randomUUID } from "node:crypto";
import {
  STREAM_AGENT_TTL_MS,
  STREAM_BATCH_MAX_FRAMES,
  deriveAgentStatus,
  type StreamAgentStatus,
  STREAM_CLIENT_ID_MAX,
  STREAM_MESSAGE_STATUS_RANK,
  STREAM_RING_MAX_BYTES,
  STREAM_INPUT_IMAGE_MAX_CHARS,
  STREAM_INPUT_IMAGE_MAX_COUNT,
  STREAM_INPUT_IMAGE_MIME_TYPES,
  STREAM_RING_MAX_FRAMES,
  STREAM_TEXT_MAX,
  type StreamAckStatus,
  type StreamCloseReason,
  type StreamFrame,
  type StreamFrameKind,
  type StreamInputImage,
  type StreamMessageStatus,
  type StreamRole,
} from "@vibeflow-tools/shared";

/** A frame body as an agent submits it: no `seq`, no `at`. */
export interface StreamFrameInput {
  kind: StreamFrameKind;
  role: StreamRole;
  text?: string;
  tool?: { name: string; status: "running" | "ok" | "error"; detail?: string };
  meta?: Record<string, unknown>;
}

export interface StreamAgentRecord {
  agentId: string;
  /** The agent's own name (`pi-1479`) — what a human clicks. */
  agent: string;
  harness: string;
  pid?: number;
  taskId?: string;
  /** The credential the agent presented; a chat write must present the same. */
  token: string;
  lastSeen: number;
  /** Last pong (or legacy heartbeat) — the ping-pong liveness clock. */
  lastPongAt: number;
  /** Declared by the adapter: `stream` always, `input` unless opted out. */
  capabilities: Array<"stream" | "input">;
}

export interface StreamChatRecord {
  chatId: string;
  agentId: string;
  agent: string;
  open: boolean;
  createdAt: number;
  nextSeq: number;
  frames: StreamFrame[];
  bytes: number;
  /** Frames the agent has not collected yet (the ring is for the viewer). */
  pendingInput: Array<{ seq: number; text: string; images?: StreamInputImage[] }>;
  viewers: number;
  closedReason?: StreamCloseReason;
  /**
   * How many TURNS this chat has had. A turn starts when the chat opens and
   * every settle frame (`status`/`agent`/`idle` — the harness's own "the
   * session went quiet") starts the next one. It exists so `steer_agent` can
   * enforce ONE steer per turn instead of stacking corrections nobody asked
   * for (ticket kr4dkgqumwwfegvmacq2w7tx).
   */
  turn: number;
  /** The turn a steer was last delivered in; `null` = none yet. */
  steerTurn: number | null;
}

export interface OpenChatResult {
  chatId: string;
  /** Last seq already in the ring, so a viewer subscribes from `since`. */
  since: number;
  /**
   * Whether the agent declared it accepts typed input. The panel disables its
   * composer when this is false (opt-out ticket e8y6imlsgzqd9ni27x5wqh56): a
   * chat that LOOKS editable but silently drops every line is worse than one
   * that says "view only".
   */
  input: boolean;
}

export type StreamStoreError =
  | { code: "STREAM_AGENT_UNKNOWN"; message: string }
  | { code: "STREAM_CHAT_UNKNOWN"; message: string }
  | { code: "STREAM_CHAT_CLOSED"; message: string }
  | { code: "STREAM_NO_LIVE_TURN"; message: string }
  | { code: "STREAM_FORBIDDEN"; message: string }
  | { code: "STREAM_BAD_FRAME"; message: string }
  | { code: "STREAM_INPUT_NOT_ALLOWED"; message: string }
  | { code: "STEER_ALREADY_THIS_TURN"; message: string };

export type StreamResult<T> = { ok: true; value: T } | { ok: false; error: StreamStoreError };

const ok = <T>(value: T): StreamResult<T> => ({ ok: true, value });
const fail = (error: StreamStoreError): StreamResult<never> => ({ ok: false, error });

/** Bounded text: an over-long frame is refused, never silently truncated. */
function frameBytes(frame: StreamFrame): number {
  return JSON.stringify(frame).length;
}

/**
 * The harness's own turn boundary: `status`/`agent`/`idle` is the frame both
 * shipped adapters emit when the session goes quiet (`settledFrame` in the pi
 * extension, `agent_settled` in `agents chat`). Anything else — a delta, a tool,
 * a status "thinking" — is still the SAME turn.
 */
function isSettleFrame(frame: StreamFrameInput): boolean {
  return frame.kind === "status" && frame.role === "agent" && frame.text === "idle";
}

export class StreamStore {
  private agents = new Map<string, StreamAgentRecord>();
  private chats = new Map<string, StreamChatRecord>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /**
   * Register (or refresh) an agent. Idempotent per `(agent, pid)` — a restart
   * of the adapter with the same pid is the same registration, while a second
   * process with a different pid is a second agent (two chats, two sessions).
   */
  registerAgent(input: {
    agent: string;
    harness: string;
    pid?: number;
    taskId?: string;
    token: string;
    capabilities?: Array<"stream" | "input">;
  }): { agentId: string; ttlMs: number } {
    // A name identifies ONE agent on a board: `pi-manual` restarting with a new
    // pid is the same agent coming back, not a second one. Keeping ghosts by
    // (name, pid) made a click resolve to the dead record and answer 409 while a
    // live socket sat right next to it (found by hand, 2026-12-06).
    const sameName = [...this.agents.values()].filter((record) => record.agent === input.agent);
    const existing =
      input.pid === undefined
        ? sameName[0]
        : (sameName.find((record) => record.pid === input.pid) ?? sameName[0]);
    for (const ghost of sameName) {
      if (ghost === existing) continue;
      this.agents.delete(ghost.agentId);
      for (const chat of this.getChatsForAgent(ghost.agentId)) {
        chat.open = false;
        chat.closedReason = chat.closedReason ?? "agent-gone";
      }
    }
    const capabilities = input.capabilities ?? ["stream", "input"];
    if (existing) {
      existing.lastSeen = this.now();
      existing.lastPongAt = this.now();
      existing.token = input.token;
      existing.harness = input.harness;
      existing.taskId = input.taskId;
      existing.capabilities = capabilities;
      // THE PROCESS HOLDING THE NAME IS THE ONE THAT JUST SAID HELLO. Without
      // this, a restart with a new pid kept the OLD pid on the row for ever —
      // and the pid is what the `AGENT_ALREADY_LIVE` refusal names, so the
      // second machine would be told to stop a process that no longer exists
      // (S12.2).
      if (input.pid !== undefined) existing.pid = input.pid;
      return { agentId: existing.agentId, ttlMs: STREAM_AGENT_TTL_MS };
    }
    const agentId = `ags_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    this.agents.set(agentId, {
      agentId,
      agent: input.agent,
      harness: input.harness,
      ...(input.pid !== undefined ? { pid: input.pid } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      token: input.token,
      lastSeen: this.now(),
      lastPongAt: this.now(),
      capabilities,
    });
    return { agentId, ttlMs: STREAM_AGENT_TTL_MS };
  }

  private findAgentByName(agent: string, pid?: number): StreamAgentRecord | undefined {
    for (const record of this.agents.values()) {
      if (record.agent !== agent) continue;
      // Same name, no pids on either side → same agent (a harness that does not
      // report a pid). Differing pids → different processes, different agents.
      if (pid === undefined || record.pid === undefined) return record;
      if (record.pid === pid) return record;
    }
    return undefined;
  }

  heartbeat(agentId: string): boolean {
    const record = this.agents.get(agentId);
    if (!record) return false;
    record.lastSeen = this.now();
    record.lastPongAt = this.now();
    return true;
  }

  /** A ping answer: refreshes both the TTL clock and the liveness clock. */
  pong(agentId: string): boolean {
    return this.heartbeat(agentId);
  }

  /**
   * Is this agent in an active turn right now? Derived from stored stream
   * events, never guessed by a client: an open chat with agent output after the
   * newest settle (`status idle`) frame. Opening a chat alone is not working.
   */
  isWorking(agentId: string): boolean {
    for (const chat of this.chats.values()) {
      if (chat.agentId !== agentId || !chat.open) continue;
      let working = false;
      for (const frame of chat.frames) {
        if (frame.kind === "status" && frame.role === "agent" && frame.text === "idle") {
          working = false;
          continue;
        }
        if (
          frame.kind === "delta" ||
          frame.kind === "message" ||
          frame.kind === "tool" ||
          (frame.kind === "status" && frame.text === "thinking")
        ) {
          working = true;
        }
      }
      if (working) return true;
    }
    return false;
  }

  /** One agent's status at `now`, with attachment passed in by the socket map. */
  agentStatus(agentId: string, attached: boolean, now: number = this.now()): StreamAgentStatus {
    const record = this.agents.get(agentId);
    return deriveAgentStatus({
      attached,
      lastPongAt: record?.lastPongAt ?? null,
      now,
      working: attached && this.isWorking(agentId),
    });
  }

  /**
   * The click: `agentId` OR the agent's own name, idempotent while open.
   *
   * Autorization splits by SIDE, which is the whole point of the two sockets:
   * this is a VIEWER action and, on the local board, the localhost rule covers
   * it (exactly like every other `/api` read — documented parity gap, unchanged).
   * The agent's token guards the AGENT side: only the socket that registered as
   * that agent can append frames to its chat (`appendFrames` checks `agentId`).
   * Asking the browser for an agent token here would mean shipping agent
   * credentials to every board viewer.
   */
  openChat(agentIdOrName: string): StreamResult<OpenChatResult> {
    const agent = this.agents.get(agentIdOrName) ?? this.findAgentByName(agentIdOrName);
    if (!agent) return fail({ code: "STREAM_AGENT_UNKNOWN", message: "no such streaming agent" });
    this.expire();
    const acceptsInput = agent.capabilities.includes("input");
    for (const chat of this.chats.values()) {
      if (chat.agentId === agent.agentId && chat.open) {
        return ok({ chatId: chat.chatId, since: chat.nextSeq - 1, input: acceptsInput });
      }
    }
    const chatId = `chat_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    this.chats.set(chatId, {
      chatId,
      agentId: agent.agentId,
      agent: agent.agent,
      open: true,
      createdAt: this.now(),
      nextSeq: 1,
      frames: [],
      bytes: 0,
      pendingInput: [],
      viewers: 0,
      turn: 0,
      steerTurn: null,
    });
    return ok({ chatId, since: 0, input: acceptsInput });
  }

  /** Agent-side: append a batch, assigning `seq` and `at` here. */
  appendFrames(
    chatId: string,
    agentId: string,
    frames: StreamFrameInput[],
  ): StreamResult<StreamFrame[]> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    if (chat.agentId !== agentId) {
      return fail({ code: "STREAM_FORBIDDEN", message: "chat belongs to another agent" });
    }
    if (!chat.open) return fail({ code: "STREAM_CHAT_CLOSED", message: "chat is closed" });
    if (frames.length === 0 || frames.length > STREAM_BATCH_MAX_FRAMES) {
      return fail({
        code: "STREAM_BAD_FRAME",
        message: `a batch carries 1..${STREAM_BATCH_MAX_FRAMES} frames`,
      });
    }
    for (const frame of frames) {
      if (frame.kind === "receipt") {
        // Receipts are board-owned (ticket n25g60ursjbm10dhoxy9bsgb): an agent
        // cannot mint a status it did not reach.
        return fail({ code: "STREAM_BAD_FRAME", message: "receipt frames are server-generated" });
      }
      if (frame.text !== undefined && frame.text.length > STREAM_TEXT_MAX) {
        return fail({
          code: "STREAM_BAD_FRAME",
          message: `frame text exceeds ${STREAM_TEXT_MAX} characters`,
        });
      }
    }
    const at = new Date(this.now()).toISOString();
    const stored = frames.map((frame) => ({
      ...frame,
      seq: chat.nextSeq++,
      at,
    })) as StreamFrame[];
    for (const frame of stored) {
      chat.frames.push(frame);
      chat.bytes += frameBytes(frame);
      // A settle frame is the harness saying "this turn is over": the next
      // turn starts here, and the one-steer-per-turn allowance with it.
      if (isSettleFrame(frame)) chat.turn += 1;
    }
    this.trimRing(chat);
    return ok(stored);
  }

  /** Ring cap: oldest frames go first, and the drop is never silent. */
  private trimRing(chat: StreamChatRecord): void {
    while (
      chat.frames.length > STREAM_RING_MAX_FRAMES ||
      (chat.bytes > STREAM_RING_MAX_BYTES && chat.frames.length > 1)
    ) {
      const dropped = chat.frames.shift();
      if (!dropped) break;
      chat.bytes -= frameBytes(dropped);
    }
  }

  /** Viewer attaches; returns the replayable window from `since` (exclusive). */
  attachViewer(chatId: string, since: number): StreamResult<{
    chat: StreamChatRecord;
    replay: StreamFrame[];
  }> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    chat.viewers += 1;
    const replay = chat.frames.filter((frame) => frame.seq > since);
    return ok({ chat, replay });
  }

  detachViewer(chatId: string): { agentId: string; lastViewer: boolean } | null {
    const chat = this.chats.get(chatId);
    if (!chat) return null;
    chat.viewers = Math.max(0, chat.viewers - 1);
    return { agentId: chat.agentId, lastViewer: chat.viewers === 0 };
  }

  /** Human typed: queue it for the agent, echoing an accepted `user` frame. */
  pushInput(
    chatId: string,
    text: string,
    images?: StreamInputImage[],
    clientId?: string,
  ): StreamResult<{ agentId: string; seq: number; frames: StreamFrame[] }> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    if (!chat.open) return fail({ code: "STREAM_CHAT_CLOSED", message: "chat is closed" });
    if (text.length > STREAM_TEXT_MAX) {
      return fail({ code: "STREAM_BAD_FRAME", message: "input is too long" });
    }
    if (clientId !== undefined && (clientId.length === 0 || clientId.length > STREAM_CLIENT_ID_MAX)) {
      return fail({ code: "STREAM_BAD_FRAME", message: "clientId is out of bounds" });
    }
    // Images are validated ONCE here, where every relay path meets: the store is
    // the only thing that decides what the agent will be handed.
    if (images !== undefined) {
      if (images.length > STREAM_INPUT_IMAGE_MAX_COUNT) {
        return fail({ code: "STREAM_BAD_FRAME", message: "too many images" });
      }
      for (const image of images) {
        if (!STREAM_INPUT_IMAGE_MIME_TYPES.includes(image.mimeType)) {
          return fail({ code: "STREAM_BAD_FRAME", message: "unsupported image type" });
        }
        if (image.data.length > STREAM_INPUT_IMAGE_MAX_CHARS) {
          return fail({ code: "STREAM_BAD_FRAME", message: "image is too large" });
        }
      }
    }
    const agent = this.agents.get(chat.agentId);
    if (agent && !agent.capabilities.includes("input")) {
      return fail({
        code: "STREAM_INPUT_NOT_ALLOWED",
        message: "this agent does not accept input",
      });
    }
    const seq = chat.nextSeq++;
    const meta: Record<string, unknown> = {
      ...(images !== undefined && images.length > 0
        ? { images: images.map((image) => ({ mimeType: image.mimeType })) }
        : {}),
      ...(clientId !== undefined ? { clientId } : {}),
    };
    const at = new Date(this.now()).toISOString();
    const frame: StreamFrame = {
      seq,
      at,
      kind: "user",
      role: "user",
      text,
      // The ring is capped at 200 KB, so the FRAME records only that images
      // were attached — the bytes ride to the agent on the pending input and
      // never enter the replay window.
      ...(Object.keys(meta).length > 0 ? { meta } : {}),
    };
    // `sent` is the board's own acceptance of the line (ticket
    // n25g60ursjbm10dhoxy9bsgb). It is a stored RECEIPT frame, not a client
    // guess, so replaying the ring after a reload reproduces the tick state.
    const sentReceipt: StreamFrame = {
      seq: chat.nextSeq++,
      at,
      kind: "receipt",
      role: "system",
      receipt: { forSeq: seq, status: "sent" },
    };
    chat.frames.push(frame, sentReceipt);
    chat.bytes += frameBytes(frame) + frameBytes(sentReceipt);
    this.trimRing(chat);
    chat.pendingInput.push({ seq, text, ...(images !== undefined ? { images } : {}) });
    return ok({ agentId: chat.agentId, seq, frames: [frame, sentReceipt] });
  }

  /** Latest delivery status of a human line, read off its stored receipts. */
  private messageStatus(chat: StreamChatRecord, forSeq: number): StreamMessageStatus {
    for (let i = chat.frames.length - 1; i >= 0; i -= 1) {
      const frame = chat.frames[i];
      if (frame?.kind === "receipt" && frame.receipt?.forSeq === forSeq) {
        return frame.receipt.status;
      }
    }
    return "sent";
  }

  /**
   * Agent asked to move a typed line FORWARD (ticket n25g60ursjbm10dhoxy9bsgb).
   *
   * The board is the only writer of delivery status: a harness acks what it did
   * (`delivered` when it handed the line to its session, `read` once it has seen
   * it), and the store appends a server-generated `receipt` frame — so viewers,
   * reconnect replay and reload all read the same server-confirmed answer.
   *
   * Monotonic: a status never regresses, and a repeated or late ack is a no-op
   * (idempotent on reconnect, never an error the harness has to handle). Acks
   * for a `system` frame (a supervisor steer) are ignored — receipts annotate
   * a human's line only.
   */
  ackInput(
    chatId: string,
    agentId: string,
    forSeq: number,
    status: StreamAckStatus,
  ): StreamResult<{ frames: StreamFrame[] }> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    if (chat.agentId !== agentId) {
      return fail({ code: "STREAM_FORBIDDEN", message: "chat belongs to another agent" });
    }
    const target = chat.frames.find((frame) => frame.seq === forSeq);
    if (target === undefined) {
      return fail({ code: "STREAM_BAD_FRAME", message: "ack names no stored frame" });
    }
    if (target.kind !== "user") return ok({ frames: [] });
    const current = this.messageStatus(chat, forSeq);
    if (STREAM_MESSAGE_STATUS_RANK[status] <= STREAM_MESSAGE_STATUS_RANK[current]) {
      return ok({ frames: [] });
    }
    const receipt: StreamFrame = {
      seq: chat.nextSeq++,
      at: new Date(this.now()).toISOString(),
      kind: "receipt",
      role: "system",
      receipt: { forSeq, status },
    };
    chat.frames.push(receipt);
    chat.bytes += frameBytes(receipt);
    this.trimRing(chat);
    return ok({ frames: [receipt] });
  }

  /**
   * A SUPERVISOR STEER: a correction injected into the turn that is running
   * NOW (ADR-0008 item 7; ticket kr4dkgqumwwfegvmacq2w7tx).
   *
   * Three things this is not, and the difference is the whole feature:
   *  - not a message store: the steer is handed to the agent on the same
   *    pending-input path a human line takes, and if nothing is running there is
   *    no chat to write into (`STREAM_NO_LIVE_TURN`) — the caller's answer names
   *    `delegate_task` / a ticket edit instead of queuing anything;
   *  - not a second channel for a view-only agent: an agent that did not declare
   *    `input` refuses here exactly like the human path (`STREAM_INPUT_NOT_ALLOWED`);
   *  - not a pile: ONE steer per turn (`STEER_ALREADY_THIS_TURN`), because a
   *    running turn cannot act on three contradicting corrections and the second
   *    one would only be remembered by accident.
   *
   * The transcript shows it as a `system` frame naming the caller, so a human
   * reading the panel can see that the correction came from an agent — never as
   * a line they typed.
   */
  steerInput(
    chatId: string,
    text: string,
    by: string,
  ): StreamResult<{ agentId: string; seq: number; turn: number }> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    if (!chat.open) return fail({ code: "STREAM_CHAT_CLOSED", message: "chat is closed" });
    if (text.length > STREAM_TEXT_MAX) {
      return fail({ code: "STREAM_BAD_FRAME", message: "input is too long" });
    }
    const agent = this.agents.get(chat.agentId);
    if (agent && !agent.capabilities.includes("input")) {
      return fail({
        code: "STREAM_INPUT_NOT_ALLOWED",
        message: "this agent does not accept input",
      });
    }
    if (chat.steerTurn === chat.turn) {
      return fail({
        code: "STEER_ALREADY_THIS_TURN",
        message: "this turn already carries a steer — one per turn, no queue",
      });
    }
    const seq = chat.nextSeq++;
    chat.frames.push({
      seq,
      at: new Date(this.now()).toISOString(),
      kind: "system",
      role: "system",
      text: `steer from ${by}: ${text}`,
      meta: { steer: true, by },
    });
    chat.bytes += frameBytes(chat.frames[chat.frames.length - 1]);
    this.trimRing(chat);
    chat.pendingInput.push({ seq, text });
    chat.steerTurn = chat.turn;
    return ok({ agentId: chat.agentId, seq, turn: chat.turn });
  }

  /**
   * A queued line WAS handed to the live agent socket, so it is no longer
   * pending. The viewer-input route calls this after a successful forward —
   * without it the queue kept delivered lines and the next agent `hello`
   * could not tell them apart from lines that were never delivered
   * (ticket mvsdpw0zdknkh0ocqr4q7gl1).
   */
  removePendingInput(
    chatId: string,
    agentId: string,
    seq: number,
  ): StreamResult<{ removed: boolean }> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    if (chat.agentId !== agentId) {
      return fail({ code: "STREAM_FORBIDDEN", message: "chat belongs to another agent" });
    }
    const before = chat.pendingInput.length;
    chat.pendingInput = chat.pendingInput.filter((item) => item.seq !== seq);
    return ok({ removed: chat.pendingInput.length !== before });
  }

  /** Everything the agent has not yet been handed (and clears the queue). */
  drainInput(
    chatId: string,
    agentId: string,
  ): StreamResult<Array<{ seq: number; text: string; images?: StreamInputImage[] }>> {
    const chat = this.chats.get(chatId);
    if (!chat) return fail({ code: "STREAM_CHAT_UNKNOWN", message: "no such chat" });
    if (chat.agentId !== agentId) {
      return fail({ code: "STREAM_FORBIDDEN", message: "chat belongs to another agent" });
    }
    const queued = chat.pendingInput.splice(0);
    return ok(queued);
  }

  /**
   * Close a chat. Returns null when it was ALREADY closed, so a second caller
   * (`viewer close` after `agent end`, a socket close after an explicit close)
   * cannot produce a duplicate close frame on either side. Idempotence here is
   * what keeps "one chat, one ending" true across three independent triggers.
   */
  closeChat(chatId: string, reason: StreamCloseReason): StreamChatRecord | null {
    const chat = this.chats.get(chatId);
    if (!chat) return null;
    if (!chat.open) return null;
    chat.open = false;
    chat.closedReason = reason;
    return chat;
  }

  /** Every chat an agent owns (open or not) — used when its socket dies. */
  getChatsForAgent(agentId: string): StreamChatRecord[] {
    return [...this.chats.values()].filter((chat) => chat.agentId === agentId);
  }

  /**
   * Close every open chat of an agent that is gone, and return their ids so the
   * caller can tell the viewers. Idempotent: an already-closed chat is skipped,
   * so a socket close after an `end` does not double-notify.
   */
  closeChatsForAgent(agentId: string, reason: StreamCloseReason): string[] {
    const closed: string[] = [];
    for (const chat of this.chats.values()) {
      if (chat.agentId !== agentId || !chat.open) continue;
      chat.open = false;
      chat.closedReason = reason;
      closed.push(chat.chatId);
    }
    return closed;
  }

  getChat(chatId: string): StreamChatRecord | undefined {
    return this.chats.get(chatId);
  }

  agentById(agentId: string): StreamAgentRecord | undefined {
    return this.agents.get(agentId);
  }

  listAgents(): StreamAgentRecord[] {
    this.expire();
    return [...this.agents.values()];
  }

  /**
   * Drop agents whose heartbeat lapsed and close their chats. Called on every
   * read and on a timer — an agent that vanishes must not leave a viewer
   * staring at a chat that will never produce another frame.
   */
  expire(): { agents: string[]; chats: string[] } {
    const now = this.now();
    const deadAgents = [...this.agents.values()]
      .filter((agent) => now - agent.lastSeen >= STREAM_AGENT_TTL_MS)
      .map((agent) => agent.agentId);
    const deadChats: string[] = [];
    for (const agentId of deadAgents) {
      this.agents.delete(agentId);
      for (const chat of this.chats.values()) {
        if (chat.agentId !== agentId) continue;
        chat.open = false;
        chat.closedReason = chat.closedReason ?? "agent-gone";
        deadChats.push(chat.chatId);
      }
    }
    // A chat whose agent is gone is freed with it; a closed chat nobody is
    // watching is freed too, so memory cannot grow without a live pair.
    for (const [id, chat] of this.chats) {
      if (chat.open) continue;
      if (chat.viewers > 0) continue;
      if (!this.agents.has(chat.agentId)) this.chats.delete(id);
    }
    return { agents: deadAgents, chats: deadChats };
  }

  /** Test/introspection: total live chats (open or awaiting their viewer). */
  chatCount(): number {
    return this.chats.size;
  }
}
