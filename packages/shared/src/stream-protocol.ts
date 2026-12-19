/**
 * Agent streaming chat — the wire contract, and nothing else.
 *
 * A chat is 1-1 with an AGENT, opened by a human clicking that agent on the
 * board. It is a WINDOW, NOT A MEMORY: opening a chat starts the harness
 * session from zero, closing ends it; the board never sends conversation
 * history to the agent and the per-chat ring exists only so a VIEWER can
 * reconnect (`?since=`). This module is deliberately transport-free — the local
 * board serves it over `ws` on `/api/stream/**`, the hosted board over
 * Socket.IO + a raw-ws agent path on `/api/v0/stream/**` (api version **v0**,
 * never v1), and a third-party harness can implement the same frames without
 * importing anything from us.
 *
 * THREE PROPERTIES THIS FILE EXISTS TO KEEP HONEST:
 * 1. **Outside the notification system.** No type here mentions the feed,
 *    `filteredCount`, cursors or `VIBEFLOW_EVENTS`; a stream never produces a
 *    notification event, and feed state never gates a stream.
 * 2. **Server-assigned order.** `seq` is monotonic per chat from 1 and is
 *    assigned by the SERVER; a client that sends one has it ignored. That is
 *    what makes gap-free replay (`?since=<seq>`) meaningful.
 * 3. **Nothing streams until a human clicks.** Registration and heartbeats are
 *    silence; only an `open` starts a session.
 *
 * The closed sets below ARE the contract: a new frame `kind` or `role` is a
 * protocol change, not a coincidence of one harness's output.
 */

import { z } from "zod";

/** Bump on any incompatible change to a frame or a request. Peers check it. */
export const STREAM_PROTOCOL_VERSION = 1 as const;

/**
 * Closed set. A frame that is none of these is not part of the contract.
 *
 * `receipt` is SERVER-GENERATED only (ticket n25g60ursjbm10dhoxy9bsgb): it
 * annotates an earlier human `user` frame with a delivery status and is never
 * accepted from an agent — see `STREAM_AGENT_FRAME_KINDS`.
 */
export const STREAM_FRAME_KINDS = [
  "delta",
  "message",
  "tool",
  "status",
  "user",
  "system",
  "close",
  "receipt",
] as const;
export type StreamFrameKind = (typeof STREAM_FRAME_KINDS)[number];

/** What an AGENT may submit: every kind except the board-owned `receipt`. */
export const STREAM_AGENT_FRAME_KINDS = [
  "delta",
  "message",
  "tool",
  "status",
  "user",
  "system",
  "close",
] as const;

/**
 * Delivery status of one human line, in ascending order (ticket
 * n25g60ursjbm10dhoxy9bsgb):
 *  - `sent`      — the board accepted and stored the line (server-echoed).
 *  - `delivered` — the recipient session took the line (harness acked it).
 *  - `read`      — the recipient has seen it (harness acked it; for an agent
 *                  session that is its first response activity after the line).
 * Closed set. Every value is written by the BOARD, never inferred by a client
 * and never asserted by an agent as a status it did not reach.
 */
export const STREAM_MESSAGE_STATUSES = ["sent", "delivered", "read"] as const;
export type StreamMessageStatus = (typeof STREAM_MESSAGE_STATUSES)[number];

/** Ascending rank — a receipt may only move a line FORWARD, never back. */
export const STREAM_MESSAGE_STATUS_RANK: Record<StreamMessageStatus, number> = {
  sent: 0,
  delivered: 1,
  read: 2,
};

/** What an agent may ack: `sent` is the board's own accept, never an ack. */
export const STREAM_ACK_STATUSES = ["delivered", "read"] as const;
export type StreamAckStatus = (typeof STREAM_ACK_STATUSES)[number];

/** Who a frame is attributed to. `system` = the transport itself. */
export const STREAM_ROLES = ["agent", "user", "system"] as const;
export type StreamRole = (typeof STREAM_ROLES)[number];

/** Tool lifecycle a `tool` frame reports. */
export const STREAM_TOOL_STATUSES = ["running", "ok", "error"] as const;
export type StreamToolStatus = (typeof STREAM_TOOL_STATUSES)[number];

/** Why a chat ended. `viewer-gone` is the human leaving, not a failure. */
export const STREAM_CLOSE_REASONS = [
  "closed",
  "agent-gone",
  "viewer-gone",
  "forbidden",
] as const;
export type StreamCloseReason = (typeof STREAM_CLOSE_REASONS)[number];

/**
 * Limits. The routes enforce these and the schemas below mirror them — one
 * number, two places, so a harness can size its batches from the contract
 * instead of discovering the cap as a 400.
 */
export const STREAM_TEXT_MAX = 4000;

/**
 * Images a human may attach to one line (ticket vtpvatqpwnpy57usd6l9zga7).
 *
 * BASE64 IN THE INPUT FRAME, deliberately: the harness runs on the human's own
 * machine and the board is a relay, so passing the bytes with the line means no
 * upload store, no signed URLs and no second fetch that can fail — the agent
 * gets what the human meant, once. The price is size, so the caps are strict
 * and enforced at the schema, in the store and at the socket.
 */
export const STREAM_INPUT_IMAGE_MAX_COUNT = 3;
/** Per-image, after base64 (≈ 1 MB of PNG). */
export const STREAM_INPUT_IMAGE_MAX_CHARS = 1_400_000;
export const STREAM_INPUT_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

/** Max length of a viewer-supplied `clientId` — bounded so it cannot bloat the ring. */
export const STREAM_CLIENT_ID_MAX = 64;

/** One attached image: base64 payload plus the mime type pi needs. */
export const streamInputImageSchema = z.object({
  mimeType: z.enum(STREAM_INPUT_IMAGE_MIME_TYPES),
  data: z.string().min(1).max(STREAM_INPUT_IMAGE_MAX_CHARS),
});

export type StreamInputImage = z.infer<typeof streamInputImageSchema>;

export const STREAM_BATCH_MAX_FRAMES = 100;
/** Batches are coalesced by the agent: ≤100 ms or ≤1 KB, whichever first. */
export const STREAM_BATCH_FLUSH_MS = 100;
export const STREAM_BATCH_FLUSH_BYTES = 1024;
/** Ring budget for viewer replay. Oldest frames go first. */
export const STREAM_RING_MAX_FRAMES = 500;
export const STREAM_RING_MAX_BYTES = 200_000;
/** Agent liveness. Matches the subscriber heartbeat constant on both boards. */
export const STREAM_HEARTBEAT_MS = 30_000;
export const STREAM_AGENT_TTL_MS = 90_000;

/**
 * Agent status — the ONE vocabulary the roster carries (ticket
 * xfa97qigae8um1hkqrmsz9b5). Server-side, computed per read:
 *  - `working`     — an open chat turn / running tool activity right now;
 *  - `available`   — attached and answering pings, no active turn;
 *  - `unavailable` — no pong for the timeout, or the socket is closed.
 * A stale row stays listed: unavailable is a STATUS, never a deletion.
 */
export const STREAM_AGENT_STATUSES = ["working", "available", "unavailable"] as const;
export type StreamAgentStatus = (typeof STREAM_AGENT_STATUSES)[number];

/** Board → attached agent ping cadence (~10-15 s with jitter). */
export const STREAM_PING_INTERVAL_MS = 12_000;
/** Missed intervals before an attached agent reads unavailable (3 × 12 s = 36 s). */
export const STREAM_PING_MISS_LIMIT = 3;
export const STREAM_PING_TIMEOUT_MS = STREAM_PING_INTERVAL_MS * STREAM_PING_MISS_LIMIT;

/**
 * Derive one agent's status from observed facts. Pure and shared so the local
 * board and hosted twin cannot answer differently, and a unit test fakes missed
 * pongs without waiting for real timers.
 */
export function deriveAgentStatus(input: {
  attached: boolean;
  lastPongAt: number | null;
  now: number;
  working: boolean;
  timeoutMs?: number;
}): StreamAgentStatus {
  const timeout = input.timeoutMs ?? STREAM_PING_TIMEOUT_MS;
  if (!input.attached) return "unavailable";
  if (input.lastPongAt === null) return "unavailable";
  if (input.now - input.lastPongAt > timeout) return "unavailable";
  return input.working ? "working" : "available";
}

export interface StreamToolRef {
  name: string;
  /**
   * The harness's own call id (pi's `toolCallId`), present on BOTH the
   * `running` start frame and the `ok`/`error` end frame of one execution
   * (ticket p45tsuaq4udb9fhc8wi00ldz). Optional and additive: a harness that
   * does not send one still streams, and the viewer falls back to pairing the
   * frames by tool name — but without an id the transcript cannot tell two
   * parallel calls of the same tool apart.
   */
  callId?: string;
  status: StreamToolStatus;
  detail?: string;
}

/** Which earlier human line a `receipt` frame is about, and its new status. */
export interface StreamReceipt {
  /** `seq` of the stored `user` frame this receipt annotates. */
  forSeq: number;
  status: StreamMessageStatus;
}

/** One frame of a chat. `seq` and `at` are assigned by the server. */
export interface StreamFrame {
  seq: number;
  at: string;
  kind: StreamFrameKind;
  role: StreamRole;
  text?: string;
  tool?: StreamToolRef;
  meta?: Record<string, unknown>;
  /** Present only on a server-generated `receipt` frame. */
  receipt?: StreamReceipt;
}

// ---------------------------------------------------------------------------
// Agent socket (`/api/stream/agent`, `/api/v0/stream/agent`)
// ---------------------------------------------------------------------------

/** First frame on the agent socket. The token is here, never in a URL. */
export interface StreamAgentHello {
  t: "hello";
  v: typeof STREAM_PROTOCOL_VERSION;
  token: string;
  agent: string;
  harness: string;
  pid?: number;
  taskId?: string;
  /**
   * Which board this agent streams to. Optional on purpose: a token with
   * exactly one membership does not need to say (the server reads it off the
   * token), but a token covering 2+ boards has no unambiguous default — the
   * agent names its board here, and the server refuses a name the token does
   * not cover instead of guessing (ticket wf0nutvj6bjo9zlm070i8plx).
   */
  boardId?: string;
  capabilities?: Array<"stream" | "input">;
}

export interface StreamRegistered {
  t: "registered";
  agentId: string;
  ttlMs: number;
}

/** A human opened this agent's chat: start the fresh session NOW. */
export interface StreamOpen {
  t: "open";
  chatId: string;
}

/** The board typed something. Forwarded verbatim to the agent's session. */
export interface StreamInputRequest {
  t: "input";
  chatId: string;
  seq: number;
  text: string;
  /** Attached images, forwarded verbatim to the harness (see the caps above). */
  images?: StreamInputImage[];
  /** The viewer's own stable id for this line, when it sent one. */
  clientId?: string;
}

/**
 * Agent → server: the harness took (or has seen) a typed line. The board turns
 * this into a server-generated `receipt` frame and pushes it to viewers — the
 * ONLY way a line moves past `sent`. An older harness that never acks leaves
 * its lines at `sent`; the board never guesses the jump.
 */
export interface StreamAck {
  t: "ack";
  chatId: string;
  /** `seq` of the `input` frame the board sent the agent. */
  seq: number;
  status: StreamAckStatus;
}

/** Agent → server: batched frames for one chat. */
export interface StreamFramesBatch {
  t: "frames";
  chatId: string;
  /** Agent-submitted bodies: no `seq`/`at` (server assigns them) and no `receipt`. */
  frames: Array<Omit<StreamFrame, "seq" | "at" | "receipt">>;
}

/** Agent → server: the session finished (reason is transport-level). */
export interface StreamEnd {
  t: "end";
  chatId: string;
  reason: StreamCloseReason;
}

/** Server → agent or server → viewer: this chat is over. */
export interface StreamClose {
  t: "close";
  chatId: string;
  reason: StreamCloseReason;
}

export interface StreamHeartbeat {
  t: "heartbeat";
}

/** Board → attached agent: cheap liveness ping (heartbeat ping-pong). */
export interface StreamPing {
  t: "ping";
}

/** Agent → board: answer to a ping (and the legacy heartbeat). */
export interface StreamPong {
  t: "pong";
}

/** Server → viewer: frames plus where the ring stands. */
export interface StreamFramesPush {
  t: "frames";
  chatId: string;
  frames: StreamFrame[];
  nextSeq: number;
  open: boolean;
}

/** Viewer → server: the human typed into the chat. */
export interface StreamViewerInput {
  t: "input";
  text: string;
  /** Optional attachments (base64 + mime); absent = a text-only line. */
  images?: StreamInputImage[];
  /**
   * The viewer's own stable id for this line (1..64 chars). Carried onto the
   * stored user frame's `meta.clientId` and forwarded to the agent, so a
   * client can correlate its send with the server's echo/receipts.
   */
  clientId?: string;
}

/** HTTP: one live chat per agent — this returns the existing one if open. */
export interface StreamChatOpenResponse {
  chatId: string;
  /** Last seq already delivered, so the viewer subscribes from `since`. */
  since: number;
}

export type StreamAgentInbound =
  | StreamAgentHello
  | StreamHeartbeat
  | StreamPong
  | StreamFramesBatch
  | StreamEnd
  | StreamAck;
export type StreamAgentOutbound =
  | StreamRegistered
  | StreamOpen
  | StreamInputRequest
  | StreamClose
  | StreamPing
  | { t: "error"; code: string; message: string };
export type StreamViewerOutbound = StreamFramesPush | StreamClose;
export type StreamViewerInbound = StreamViewerInput;

// ---------------------------------------------------------------------------
// Schemas — the same limits the routes enforce, in one place
// ---------------------------------------------------------------------------

const frameText = z.string().max(STREAM_TEXT_MAX);

export const streamToolRefSchema = z.object({
  name: z.string().min(1).max(120),
  callId: z.string().min(1).max(120).optional(),
  status: z.enum(STREAM_TOOL_STATUSES),
  detail: frameText.optional(),
});

export const streamReceiptSchema = z.object({
  forSeq: z.number().int().positive(),
  status: z.enum(STREAM_MESSAGE_STATUSES),
});

/** Agent-supplied frame body: `seq`/`at` are the server's to assign. */
export const streamFrameInputSchema = z.object({
  kind: z.enum(STREAM_AGENT_FRAME_KINDS),
  role: z.enum(STREAM_ROLES),
  text: frameText.optional(),
  tool: streamToolRefSchema.optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

/** A stored (server-assigned) frame: any kind, including a `receipt`. */
export const streamFrameSchema = z.object({
  kind: z.enum(STREAM_FRAME_KINDS),
  role: z.enum(STREAM_ROLES),
  text: frameText.optional(),
  tool: streamToolRefSchema.optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  receipt: streamReceiptSchema.optional(),
  seq: z.number().int().positive(),
  at: z.string().min(1),
});

export const streamFramesBatchSchema = z.object({
  t: z.literal("frames"),
  chatId: z.string().min(1),
  frames: z.array(streamFrameInputSchema).min(1).max(STREAM_BATCH_MAX_FRAMES),
});

export const streamAgentHelloSchema = z.object({
  t: z.literal("hello"),
  v: z.literal(STREAM_PROTOCOL_VERSION),
  token: z.string().min(1),
  agent: z.string().min(1).max(120),
  harness: z.string().min(1).max(60),
  pid: z.number().int().positive().optional(),
  taskId: z.string().min(1).max(64).optional(),
  // Optional keeps old hellos valid (back-compat is mandatory); bounds match
  // taskId, and an empty id would name nothing so it never parses.
  boardId: z.string().min(1).max(64).optional(),
  capabilities: z.array(z.enum(["stream", "input"])).optional(),
});

export const streamEndSchema = z.object({
  t: z.literal("end"),
  chatId: z.string().min(1),
  reason: z.enum(STREAM_CLOSE_REASONS),
});

export const streamViewerInputSchema = z.object({
  t: z.literal("input"),
  text: z.string().min(1).max(STREAM_TEXT_MAX),
  /** Optional attachments; absent = today's text-only line. */
  images: z.array(streamInputImageSchema).max(STREAM_INPUT_IMAGE_MAX_COUNT).optional(),
  /** Optional stable client id, bounded so a frame cannot bloat the ring. */
  clientId: z.string().min(1).max(STREAM_CLIENT_ID_MAX).optional(),
});

export const streamAckSchema = z.object({
  t: z.literal("ack"),
  chatId: z.string().min(1),
  seq: z.number().int().positive(),
  status: z.enum(STREAM_ACK_STATUSES),
});

export const streamFramePushSchema = z.object({
  t: z.literal("frames"),
  chatId: z.string().min(1),
  frames: z.array(streamFrameSchema),
  nextSeq: z.number().int().nonnegative(),
  open: z.boolean(),
});

/**
 * The one guard every input path shares. Returns a parsed value or a string
 * describing the refusal, so a route can answer `400 STREAM_BAD_FRAME` without
 * each call site inventing its own message.
 */
export function parseStreamAgentHello(
  raw: unknown,
):
  | { ok: true; value: StreamAgentHello }
  | { ok: false; reason: string } {
  const parsed = streamAgentHelloSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid hello" };
  }
  return { ok: true, value: parsed.data as StreamAgentHello };
}

export function parseStreamFramesBatch(
  raw: unknown,
):
  | { ok: true; value: StreamFramesBatch }
  | { ok: false; reason: string } {
  const parsed = streamFramesBatchSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid batch" };
  }
  return { ok: true, value: parsed.data as StreamFramesBatch };
}

export function parseStreamViewerInput(
  raw: unknown,
): { ok: true; value: StreamViewerInput } | { ok: false; reason: string } {
  const parsed = streamViewerInputSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid input" };
  }
  return { ok: true, value: parsed.data as StreamViewerInput };
}

export function parseStreamAck(
  raw: unknown,
): { ok: true; value: StreamAck } | { ok: false; reason: string } {
  const parsed = streamAckSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues[0]?.message ?? "invalid ack" };
  }
  return { ok: true, value: parsed.data as StreamAck };
}

/** Is this text small enough to become one frame? Used before batching. */
export function isStreamTextWithinLimit(text: string): boolean {
  return text.length <= STREAM_TEXT_MAX;
}
