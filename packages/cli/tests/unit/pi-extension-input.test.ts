/**
 * The board's typing path into a live pi session (child C).
 *
 * Rule and action are tested separately: the rule without a session double, the
 * action without re-deriving the rule.
 *
 * THE CONTRACT THAT CHANGED TWICE, AND WHY IT IS NOW ONE LINE: the input path
 * used to guess idleness (`pi.isIdle?.()`, which does not exist on pi's API
 * surface — ticket pcfir5slreso7mcw6jiqgo7e) and then to recover from the wrong
 * guess by retrying as `followUp`. The owner's decision (2026-12-10) is
 * **steer always**: pi forwards `deliverAs` as `streamingBehavior` and drops it
 * whenever the session is not streaming, so the same call is safe when idle and
 * injects the human's words into the CURRENT turn when the agent is working.
 * That makes "Agent is already processing" unreachable rather than recoverable.
 */
import { describe, expect, it, vi } from "vitest";
import { deliverInput, inputRefusalCode, planInput } from "../../src/pi-extension/input.js";
import type { PiExtensionApi } from "../../src/pi-extension/pi-api.js";

const fakeApi = (over: Partial<PiExtensionApi> = {}): PiExtensionApi => ({
  on: vi.fn(),
  sendUserMessage: vi.fn(),
  ...over,
});

describe("planInput — the rule", () => {
  it("drops the line when the project is view-only", () => {
    expect(planInput({ text: "hi", inputMode: "off" })).toEqual({
      action: "ignore",
      refusal: "view-only",
    });
  });

  it("drops empty and whitespace-only lines", () => {
    expect(planInput({ text: "   ", inputMode: "on" })).toEqual({
      action: "ignore",
      refusal: "empty",
    });
    expect(planInput({ text: undefined, inputMode: "on" })).toEqual({
      action: "ignore",
      refusal: "empty",
    });
  });

  it("always sends as steer — pi drops it when the session is idle", () => {
    // agent-session.js: `streamingBehavior` is forwarded and then discarded when
    // `!isStreaming`, and the "already processing" throw is gated on
    // `isStreaming` too. So one unconditional mode is both safe when idle and
    // correct mid-turn.
    expect(planInput({ text: "hi", inputMode: "on" })).toEqual({
      action: "send",
      deliverAs: "steer",
    });
  });

  it("decides view-only BEFORE emptiness, so the reason is the real one", () => {
    expect(planInput({ text: "", inputMode: "off" }).action).toBe("ignore");
    expect(planInput({ text: "", inputMode: "off" })).toMatchObject({
      refusal: "view-only",
    });
  });
});

describe("deliverInput — the action", () => {
  it("sends the text as steer, without template expansion", () => {
    const api = fakeApi();
    const outcome = deliverInput(api, { text: "hello", inputMode: "on" });
    expect(outcome).toEqual({ delivered: true, mode: "steer" });
    expect(api.sendUserMessage).toHaveBeenCalledTimes(1);
    // Never expand prompt templates: a chat line is prose, and
    // `expandPromptTemplates` would turn an innocent "$skill" into a command
    // the human never ran.
    expect(api.sendUserMessage).toHaveBeenCalledWith("hello", {
      deliverAs: "steer",
      expandPromptTemplates: false,
    });
  });

  it("never calls into the session when the project is view-only", () => {
    const api = fakeApi();
    const outcome = deliverInput(api, { text: "hello", inputMode: "off" });
    expect(outcome).toEqual({ delivered: false, refusal: "view-only" });
    expect(api.sendUserMessage).not.toHaveBeenCalled();
  });

  it("turns a throw into a named refusal instead of propagating into pi", () => {
    const api = fakeApi({
      sendUserMessage: vi.fn(() => {
        throw new Error("compaction in progress");
      }),
    });
    const outcome = deliverInput(api, { text: "hello", inputMode: "on" });
    expect(outcome).toEqual({
      delivered: false,
      refusal: "error",
      detail: "compaction in progress",
    });
  });

  it("does not retry: one attempt, reported honestly", () => {
    const api = fakeApi({
      sendUserMessage: vi.fn(() => {
        throw new Error(
          "Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message.",
        );
      }),
    });
    const outcome = deliverInput(api, { text: "hello", inputMode: "on" });
    // Unreachable on pi 1.5.0 (steer is always forwarded). If a future pi
    // regresses, the panel SAYS so instead of looping or silently dropping.
    expect(api.sendUserMessage).toHaveBeenCalledTimes(1);
    expect(outcome.refusal).toBe("error");
  });

  it("survives a non-Error throw", () => {
    const api = fakeApi({
      sendUserMessage: vi.fn(() => {
        throw "nope";
      }),
    });
    expect(deliverInput(api, { text: "hello", inputMode: "on" }).detail).toBe("nope");
  });
});

describe("inputRefusalCode — the viewer reads a code, not prose", () => {
  it("maps each refusal to its wire code", () => {
    expect(inputRefusalCode({ delivered: false, refusal: "view-only" })).toBe("STREAM_CHAT_VIEW_ONLY");
    expect(inputRefusalCode({ delivered: false, refusal: "empty" })).toBe("STREAM_CHAT_EMPTY_INPUT");
    expect(inputRefusalCode({ delivered: false, refusal: "error" })).toBe("STREAM_CHAT_INPUT_FAILED");
  });

  it("returns null when the line was delivered", () => {
    expect(inputRefusalCode({ delivered: true, mode: "steer" })).toBeNull();
  });
});

describe("deliverInput with images (ticket vtpvatqpwnpy57usd6l9zga7)", () => {
  it("sends pi a content array so the agent can SEE the screenshot", () => {
    const api = fakeApi();
    const outcome = deliverInput(api, {
      text: "what is wrong here?",
      inputMode: "on",
      images: [{ mimeType: "image/png", data: "AAAA" }],
    });
    expect(outcome).toEqual({ delivered: true, mode: "steer" });
    expect(api.sendUserMessage).toHaveBeenCalledWith(
      [
        { type: "text", text: "what is wrong here?" },
        { type: "image", data: "AAAA", mimeType: "image/png" },
      ],
      { deliverAs: "steer", expandPromptTemplates: false },
    );
  });

  it("stays a plain string when there are no images", () => {
    const api = fakeApi();
    deliverInput(api, { text: "just words", inputMode: "on" });
    expect(api.sendUserMessage).toHaveBeenCalledWith("just words", {
      deliverAs: "steer",
      expandPromptTemplates: false,
    });
  });
});
