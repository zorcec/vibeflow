/**
 * pi extension events → the board's frame vocabulary (child B).
 *
 * WHY A TABLE AND NOT "A RENAME": pi's extension events are not the RPC events
 * `stream-adapter.ts` consumes. The two harnesses describe the same things with
 * different names and different shapes (`message_update` carries the whole
 * assistant text so far, not a delta; tool calls arrive as separate
 * call/result events, not one object with a status), so a translation layer is
 * required and it has to be explicit. An event this table does not know
 * produces **no frame** — silence is honest, a guessed frame is a lie the
 * viewer will read.
 *
 * `seq` and `at` are NOT set here: the board assigns them (`StreamFrame`), so
 * the extension's payloads are `Omit<StreamFrame, "seq" | "at">`.
 */
import type { StreamFrame } from "@vibeflow-tools/shared";
import type { MessageUpdateEvent, ToolCallEvent } from "./pi-api.js";

/** What the extension hands the socket: a frame before the board stamps it. */
export type FrameDraft = Omit<StreamFrame, "seq" | "at">;

/** Assistant text as emitted by the harness. */
export function deltaFrame(text: string): FrameDraft {
  return { kind: "delta", role: "agent", text };
}

/** A finished assistant message — the same text, marked as complete. */
export function messageFrame(text: string): FrameDraft {
  return { kind: "message", role: "agent", text };
}

export function toolFrame(
  name: string,
  status: "running" | "ok" | "error",
  detail?: string,
  callId?: string,
): FrameDraft {
  return {
    kind: "tool",
    role: "agent",
    tool: { name, status, detail, ...(callId ? { callId } : {}) },
  };
}

/**
 * One line about the transport/session state, not about the work.
 * `meta.awaitingApproval` is how a viewer learns the session is blocked on a
 * LOCAL prompt it cannot answer (plan §6.1) — an actionable hint, not silence.
 */
export function statusFrame(
  text: string,
  meta?: Record<string, unknown>,
): FrameDraft {
  return { kind: "status", role: "agent", text, ...(meta === undefined ? {} : { meta }) };
}

/**
 * Which stream the current assistant chunks belong to — the phase `nextDelta`
 * carries between calls so a thinking run announces itself once, not per chunk.
 */
export type DeltaPhase = "text" | "thinking" | "toolcall";

/** The running text plus the phase it left behind (see `nextDelta`). */
export interface DeltaStep {
  previous: string;
  frame?: FrameDraft;
  /** `undefined` until a delta or cumulative update names the stream. */
  phase: DeltaPhase | undefined;
}

/**
 * The assistant text so far → the NEW text only, and the stream it came from.
 *
 * TYPE-FIRST (ticket lfet6oktymbs6hj1hpwb3w2h): pi's chunk carries a `type`
 * and only `text_delta` is reply text. A `thinking_delta` chunk is the model's
 * REASONING — streaming it as a delta showed a human the agent's private
 * reasoning as the reply, and appending it poisoned the settled message. So:
 *
 *   `text_delta`     → delta frame, appended to `previous`
 *   `thinking_delta` → a `status "thinking"` frame ONCE per thinking phase
 *                      (the first chunk after a non-thinking phase; the rest
 *                      are silent), NEVER appended
 *   `toolcall_delta` → no frame, NEVER appended (argument JSON is not prose)
 *   anything else    → no frame, NEVER appended — this file's honesty rule:
 *                      an event the table does not know produces silence,
 *                      never a guessed frame a viewer would read as text.
 *
 * `type` IS AUTHORITATIVE WHEN PRESENT: pi's `AssistantMessageEvent` union
 * (pi-ai `types.d.ts`) puts it on every variant, and both transports — the
 * in-process extension event and pi's JSON serialization — preserve it. This
 * file's history only ever knew typed deltas (the docstring in pi-api.ts has
 * always quoted `type: "text_delta"`), so a delta WITHOUT a type is not an
 * older pi shape to keep supporting: it is an event this mapping does not
 * know, and it stays silent. The cumulative `event.text` path below is the
 * fallback for harnesses that predate chunks entirely.
 *
 * `message_update` is cumulative there, so the delta is the suffix. A text
 * that does not extend the previous one means the harness reset the message
 * (retry, edit, provider switch): the honest answer is to send the whole text
 * rather than a nonsense suffix sliced out of the middle of two messages.
 */
export function nextDelta(
  previous: string,
  event: MessageUpdateEvent,
  phase?: DeltaPhase,
): DeltaStep {
  const assistant = event.assistantMessageEvent;
  if (assistant !== undefined) {
    switch (assistant.type) {
      case "text_delta": {
        const chunk = assistant.delta;
        if (typeof chunk !== "string" || chunk.length === 0) return { previous, phase: "text" };
        return { previous: previous + chunk, frame: deltaFrame(chunk), phase: "text" };
      }
      case "thinking_delta": {
        // Once per phase: a hundred reasoning chunks must not become a hundred
        // status lines. NEVER appended — reasoning is not the reply.
        if (phase === "thinking") return { previous, phase };
        return { previous, frame: statusFrame("thinking"), phase: "thinking" };
      }
      case "toolcall_delta":
        return { previous, phase: "toolcall" };
      default:
        // Unknown OR absent type: no frame, never appended (see the docstring).
        return { previous, phase };
    }
  }

  // No cumulative text at all (a tool event, a status update): nothing to diff.
  if (event.text === undefined) return { previous, phase };

  const full = event.text;
  if (full === previous) return { previous, phase: "text" };
  if (!full.startsWith(previous)) {
    return { previous: full, frame: deltaFrame(full), phase: "text" };
  }
  const added = full.slice(previous.length);
  if (added.length === 0) return { previous: full, phase: "text" };
  return { previous: full, frame: deltaFrame(added), phase: "text" };
}

/** A tool call starting; the name is the only thing the viewer needs this early. */
export function callFrame(event: ToolCallEvent): FrameDraft {
  // The call id rides on start AND result so the viewer pairs the two frames
  // into one call (ticket p45tsuaq4udb9fhc8wi00ldz).
  return toolFrame(event.toolName, "running", undefined, event.toolCallId);
}

/**
 * A tool result. The harness reports success by absence of an error field, so
 * an explicit `ok: false` OR a thrown/flagged `result` reads as `error`.
 */
export function resultFrame(event: ToolCallEvent): FrameDraft {
  const failed =
    typeof event.result === "object" &&
    event.result !== null &&
    ("error" in event.result || "isError" in event.result);
  const detail =
    failed && typeof event.result === "object" && event.result !== null
      ? String((event.result as { error?: unknown }).error ?? "")
      : undefined;
  return toolFrame(event.toolName, failed ? "error" : "ok", detail || undefined, event.toolCallId);
}

/** The session went quiet: the viewer stops waiting for the next token. */
export function settledFrame(): FrameDraft {
  return statusFrame("idle");
}

/** The session is blocked on a prompt only the local human can answer. */
export function awaitingApprovalFrame(kind: string | undefined): FrameDraft {
  return statusFrame(
    `waiting for local approval${kind === undefined ? "" : ` (${kind})`}`,
    { awaitingApproval: true },
  );
}

/** The prompt was answered: the stall is over. */
export function approvalResolvedFrame(): FrameDraft {
  return statusFrame("approval resolved", { awaitingApproval: false });
}

/**
 * Coalescing: the harness emits a delta per token-ish chunk, and one WebSocket
 * frame per token is both wasteful and unreadable. Frames are flushed at 100 ms,
 * 1 KB of text, or 100 frames — whichever comes first. The rules are constants
 * with names because a "feels fast enough" number in a call site is how these
 * things drift.
 */
export const FLUSH_INTERVAL_MS = 100;
export const FLUSH_MAX_TEXT = 1024;
export const FLUSH_MAX_FRAMES = 100;

/** A timer handle from this platform (`setTimeout`'s own return type). */
export type TimerHandle = ReturnType<typeof setTimeout>;

/**
 * Injectable, and generic over the handle so a test double can hand back its
 * own opaque token instead of pretending to be a platform timer.
 */
export interface FrameScheduler<Handle = TimerHandle> {
  setTimeout(handler: () => void, ms: number): Handle;
  clearTimeout(handle: Handle): void;
}

export interface FrameBatcher {
  /** Queue one frame; schedules a flush if none is pending. */
  push(frame: FrameDraft, flush: (frames: FrameDraft[]) => void): void;
  /** Flush now (also used on close, so nothing is stranded in the buffer). */
  drain(flush: (frames: FrameDraft[]) => void): void;
  /** Pending count, for tests and for the "nothing stranded" assertion. */
  pending(): number;
}

const REAL_SCHEDULER: FrameScheduler = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

export function createFrameBatcher<Handle = TimerHandle>(
  schedulerIn?: FrameScheduler<Handle>,
): FrameBatcher {
  // SAFETY: the default is the platform's own scheduler, and `Handle` defaults to
  // `TimerHandle`, so the two describe the same value; the cast exists only
  // because a caller may pass its own `Handle` while we keep one default.
  const scheduler: FrameScheduler<Handle> =
    schedulerIn ?? (REAL_SCHEDULER as unknown as FrameScheduler<Handle>);
  let buffer: FrameDraft[] = [];
  let text = 0;
  let timer: Handle | null = null;
  let sink: ((frames: FrameDraft[]) => void) | null = null;

  const clear = (): void => {
    if (timer !== null) {
      scheduler.clearTimeout(timer);
      timer = null;
    }
  };

  const flushNow = (): void => {
    clear();
    if (buffer.length === 0) return;
    const out = buffer;
    buffer = [];
    text = 0;
    sink?.(out);
  };

  return {
    push(frame, flush) {
      sink = flush;
      buffer.push(frame);
      text += frame.text?.length ?? 0;
      if (buffer.length >= FLUSH_MAX_FRAMES || text >= FLUSH_MAX_TEXT) {
        flushNow();
        return;
      }
      if (timer === null) {
        timer = scheduler.setTimeout(() => {
          timer = null;
          flushNow();
        }, FLUSH_INTERVAL_MS);
      }
    },
    drain(flush) {
      sink = flush;
      flushNow();
    },
    pending() {
      return buffer.length;
    },
  };
}
