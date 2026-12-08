/**
 * Frame translation + coalescing (child B). Pure functions and an injected
 * scheduler: no socket, no clock, no waiting.
 */
import { describe, expect, it, vi } from "vitest";
import {
  FLUSH_INTERVAL_MS,
  FLUSH_MAX_FRAMES,
  FLUSH_MAX_TEXT,
  approvalResolvedFrame,
  awaitingApprovalFrame,
  callFrame,
  createFrameBatcher,
  deltaFrame,
  messageFrame,
  nextDelta,
  resultFrame,
  settledFrame,
  statusFrame,
} from "../../src/pi-extension/frames.js";

describe("nextDelta — cumulative text becomes the new text only", () => {
  it("sends everything on the first update", () => {
    const { previous, frame } = nextDelta("", { text: "Hel" });
    expect(previous).toBe("Hel");
    expect(frame).toEqual({ kind: "delta", role: "agent", text: "Hel" });
  });

  it("sends only the appended suffix", () => {
    const { frame } = nextDelta("Hello", { text: "Hello wor" });
    expect(frame?.text).toBe(" wor");
  });

  it("sends nothing when the text did not change", () => {
    expect(nextDelta("Hello", { text: "Hello" }).frame).toBeUndefined();
  });

  it("sends nothing when the harness emits an empty update", () => {
    expect(nextDelta("", { text: "" }).frame).toBeUndefined();
  });

  it("sends the WHOLE text when the harness rewrote the message", () => {
    // A retry/edit/regression: a suffix would slice across two messages.
    const { previous, frame } = nextDelta("Hello", { text: "Goodbye" });
    expect(previous).toBe("Goodbye");
    expect(frame?.text).toBe("Goodbye");
  });

  it("treats a missing text field as empty instead of crashing", () => {
    expect(nextDelta("", {}).frame).toBeUndefined();
  });
});

describe("tool frames", () => {
  it("reports a call as running", () => {
    expect(callFrame({ toolName: "read" })).toEqual({
      kind: "tool",
      role: "agent",
      tool: { name: "read", status: "running", detail: undefined },
    });
  });

  it("reports a successful result", () => {
    expect(resultFrame({ toolName: "read", result: "ok" }).tool).toMatchObject({
      name: "read",
      status: "ok",
    });
  });

  it("reports a result carrying an error as a failure", () => {
    expect(resultFrame({ toolName: "read", result: { error: "ENOENT" } }).tool).toEqual({
      name: "read",
      status: "error",
      detail: "ENOENT",
    });
  });

  it("treats an isError result as a failure", () => {
    expect(resultFrame({ toolName: "bash", result: { isError: true } }).tool?.status).toBe("error");
  });

  it("does not read a null result as a failure", () => {
    expect(resultFrame({ toolName: "bash", result: null }).tool?.status).toBe("ok");
  });
});

describe("status frames", () => {
  it("reports the session going idle", () => {
    expect(settledFrame()).toEqual({ kind: "status", role: "agent", text: "idle" });
  });

  it("flags an approval stall so the viewer can explain it", () => {
    expect(awaitingApprovalFrame("confirm")).toEqual({
      kind: "status",
      role: "agent",
      text: "waiting for local approval (confirm)",
      meta: { awaitingApproval: true },
    });
  });

  it("still flags the stall when the prompt kind is unknown", () => {
    const frame = awaitingApprovalFrame(undefined);
    expect(frame.text).toBe("waiting for local approval");
    expect(frame.meta).toEqual({ awaitingApproval: true });
  });

  it("clears the flag when the prompt is answered", () => {
    expect(approvalResolvedFrame().meta).toEqual({ awaitingApproval: false });
  });

  it("carries no meta key at all when none was given", () => {
    const frame = statusFrame("idle");
    expect("meta" in frame).toBe(false);
  });

  it("builds plain delta and message frames", () => {
    expect(deltaFrame("x")).toEqual({ kind: "delta", role: "agent", text: "x" });
    expect(messageFrame("x")).toEqual({ kind: "message", role: "agent", text: "x" });
  });
});

describe("createFrameBatcher — coalescing rules", () => {
  type FakeTimers = { handlers: Array<() => void>; fire: () => void; cleared: number };

  const fakeTimers = (): { scheduler: { setTimeout: (h: () => void) => number; clearTimeout: (h: number) => void }; state: FakeTimers } => {
    const state: FakeTimers = {
      handlers: [],
      fire: () => {
        const pending = state.handlers.shift();
        pending?.();
      },
      cleared: 0,
    };
    return {
      state,
      scheduler: {
        setTimeout: (handler) => {
          state.handlers.push(handler);
          return state.handlers.length;
        },
        clearTimeout: () => {
          state.cleared += 1;
        },
      },
    };
  };

  it("holds frames until the interval, then flushes them together", () => {
    const { scheduler, state } = fakeTimers();
    const batcher = createFrameBatcher(scheduler);
    const flush = vi.fn();
    batcher.push(deltaFrame("a"), flush);
    batcher.push(deltaFrame("b"), flush);
    expect(flush).not.toHaveBeenCalled();
    expect(batcher.pending()).toBe(2);
    state.fire();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(flush.mock.calls[0][0]).toHaveLength(2);
    expect(batcher.pending()).toBe(0);
  });

  it("schedules only one timer for many pushes", () => {
    const { scheduler, state } = fakeTimers();
    const batcher = createFrameBatcher(scheduler);
    for (let i = 0; i < 5; i += 1) batcher.push(deltaFrame("x"), vi.fn());
    expect(state.handlers).toHaveLength(1);
  });

  it("flushes immediately at the frame cap", () => {
    const { scheduler } = fakeTimers();
    const batcher = createFrameBatcher(scheduler);
    const flush = vi.fn();
    for (let i = 0; i < FLUSH_MAX_FRAMES; i += 1) batcher.push(deltaFrame("x"), flush);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(batcher.pending()).toBe(0);
  });

  it("flushes immediately at the text cap", () => {
    const { scheduler } = fakeTimers();
    const batcher = createFrameBatcher(scheduler);
    const flush = vi.fn();
    batcher.push(deltaFrame("x".repeat(FLUSH_MAX_TEXT)), flush);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("drains on demand so nothing is stranded when a chat closes", () => {
    const { scheduler } = fakeTimers();
    const batcher = createFrameBatcher(scheduler);
    const flush = vi.fn();
    batcher.push(deltaFrame("a"), flush);
    batcher.drain(flush);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(batcher.pending()).toBe(0);
  });

  it("does not call the sink for an empty drain", () => {
    const { scheduler } = fakeTimers();
    const flush = vi.fn();
    createFrameBatcher(scheduler).drain(flush);
    expect(flush).not.toHaveBeenCalled();
  });

  it("uses a 100 ms window — named, not magic", () => {
    expect(FLUSH_INTERVAL_MS).toBe(100);
  });
});

describe("nextDelta — the incremental shape pi actually emits", () => {
  it("appends a text_delta chunk and streams it as-is", () => {
    const first = nextDelta("", { assistantMessageEvent: { type: "text_delta", delta: "hello " } });
    expect(first.frame?.text).toBe("hello ");
    expect(first.previous).toBe("hello ");
    const second = nextDelta(first.previous, {
      assistantMessageEvent: { type: "text_delta", delta: "world" },
    });
    expect(second.frame?.text).toBe("world");
    expect(second.previous).toBe("hello world");
  });

  it("emits nothing for a non-text event or an empty chunk", () => {
    expect(nextDelta("x", { assistantMessageEvent: { type: "tool_delta" } }).frame).toBeUndefined();
    expect(nextDelta("x", { assistantMessageEvent: { type: "text_delta", delta: "" } }).frame).toBeUndefined();
  });
});
