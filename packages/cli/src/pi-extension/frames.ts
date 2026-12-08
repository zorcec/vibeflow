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
): FrameDraft {
  return { kind: "tool", role: "agent", tool: { name, status, detail } };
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
 * The assistant text so far → the NEW text only.
 *
 * `message_update` is cumulative, so the delta is the suffix. A text that does
 * not extend the previous one means the harness reset the message (retry,
 * edit, provider switch): the honest answer is to send the whole text rather
 * than a nonsense suffix sliced out of the middle of two different messages.
 */
export function nextDelta(previous: string, event: MessageUpdateEvent): { previous: string; frame?: FrameDraft } {
  // Incremental form first: pi emits `assistantMessageEvent.delta` chunks. They
  // are appended, never diffed — see MessageUpdateEvent for why.
  const chunk = event.assistantMessageEvent?.delta;
  if (typeof chunk === "string" && chunk.length > 0) {
    return { previous: previous + chunk, frame: deltaFrame(chunk) };
  }

  // No cumulative text at all (a tool event, a status update): nothing to diff.
  if (event.text === undefined) return { previous };

  const full = event.text;
  if (full === previous) return { previous };
  if (!full.startsWith(previous)) {
    return { previous: full, frame: deltaFrame(full) };
  }
  const added = full.slice(previous.length);
  if (added.length === 0) return { previous: full };
  return { previous: full, frame: deltaFrame(added) };
}

/** A tool call starting; the name is the only thing the viewer needs this early. */
export function callFrame(event: ToolCallEvent): FrameDraft {
  return toolFrame(event.toolName, "running");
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
  return toolFrame(event.toolName, failed ? "error" : "ok", detail || undefined);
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
