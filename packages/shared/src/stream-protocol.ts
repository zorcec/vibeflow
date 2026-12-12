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

/** Closed set. A frame that is none of these is not part of the contract. */
export const STREAM_FRAME_KINDS = [
  "delta",
  "message",
  "tool",
  "status",
  "user",
  "system",
  "close",
] as const;
export type StreamFrameKind = (typeof STREAM_FRAME_KINDS)[number];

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

export interface StreamToolRef {
  name: string;
  status: StreamToolStatus;
  detail?: string;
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
}

/** Agent → server: batched frames for one chat. */
export interface StreamFramesBatch {
  t: "frames";
  chatId: string;
  frames: Array<Omit<StreamFrame, "seq" | "at">>;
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
  | StreamFramesBatch
  | StreamEnd;
export type StreamAgentOutbound =
  | StreamRegistered
  | StreamOpen
  | StreamInputRequest
  | StreamClose
  | { t: "error"; code: string; message: string };
export type StreamViewerOutbound = StreamFramesPush | StreamClose;
export type StreamViewerInbound = StreamViewerInput;

// ---------------------------------------------------------------------------
// Schemas — the same limits the routes enforce, in one place
// ---------------------------------------------------------------------------

const frameText = z.string().max(STREAM_TEXT_MAX);

export const streamToolRefSchema = z.object({
  name: z.string().min(1).max(120),
  status: z.enum(STREAM_TOOL_STATUSES),
  detail: frameText.optional(),
});

/** Agent-supplied frame body: `seq`/`at` are the server's to assign. */
export const streamFrameInputSchema = z.object({
  kind: z.enum(STREAM_FRAME_KINDS),
  role: z.enum(STREAM_ROLES),
  text: frameText.optional(),
  tool: streamToolRefSchema.optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export const streamFrameSchema = streamFrameInputSchema.extend({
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

/** Is this text small enough to become one frame? Used before batching. */
export function isStreamTextWithinLimit(text: string): boolean {
  return text.length <= STREAM_TEXT_MAX;
}
