/**
 * The board's typing path into a live pi session (child C). Rule and action
 * are tested separately: the rule without a session double, the action without
 * re-deriving the rule.
 */
import { describe, expect, it, vi } from "vitest";
import {
  deliverInput,
  inputRefusalCode,
  isSessionIdle,
  planInput,
} from "../../src/pi-extension/input.js";
import type { PiExtensionApi } from "../../src/pi-extension/pi-api.js";

const fakeApi = (over: Partial<PiExtensionApi> = {}): PiExtensionApi => ({
  on: vi.fn(),
  sendUserMessage: vi.fn(),
  ...over,
});

describe("planInput — the rule", () => {
  it("drops the line when the project is view-only", () => {
    expect(planInput({ text: "hi", inputMode: "off", idle: true })).toEqual({
      action: "ignore",
      refusal: "view-only",
    });
  });

  it("drops empty and whitespace-only lines", () => {
    expect(planInput({ text: "   ", inputMode: "on", idle: true })).toEqual({
      action: "ignore",
      refusal: "empty",
    });
    expect(planInput({ text: undefined, inputMode: "on", idle: true })).toEqual({
      action: "ignore",
      refusal: "empty",
    });
  });

  it("sends plainly when the session is idle", () => {
    expect(planInput({ text: "hi", inputMode: "on", idle: true })).toEqual({ action: "send" });
  });

  it("queues as followUp when the session is busy — never steers", () => {
    expect(planInput({ text: "hi", inputMode: "on", idle: false })).toEqual({
      action: "send",
      deliverAs: "followUp",
    });
  });

  it("decides view-only BEFORE emptiness, so the reason is the real one", () => {
    expect(planInput({ text: "", inputMode: "off", idle: true }).action).toBe("ignore");
    expect(planInput({ text: "", inputMode: "off", idle: true })).toMatchObject({
      refusal: "view-only",
    });
  });
});

describe("isSessionIdle — a missing probe reads as idle", () => {
  it("uses the harness probe when it exists", () => {
    expect(isSessionIdle(fakeApi({ isIdle: () => false }))).toBe(false);
    expect(isSessionIdle(fakeApi({ isIdle: () => true }))).toBe(true);
  });

  it("assumes idle when the harness exposes no probe", () => {
    expect(isSessionIdle(fakeApi())).toBe(true);
  });

  it("assumes idle when the probe throws instead of taking the session down", () => {
    expect(
      isSessionIdle(
        fakeApi({
          isIdle: () => {
            throw new Error("boom");
          },
        }),
      ),
    ).toBe(true);
  });
});

describe("deliverInput — the action", () => {
  it("sends the text without template expansion on an idle session", () => {
    const api = fakeApi();
    const outcome = deliverInput(api, { text: "hello", inputMode: "on", idle: true });
    expect(outcome).toEqual({ delivered: true, mode: "now" });
    expect(api.sendUserMessage).toHaveBeenCalledWith("hello", { expandPromptTemplates: false });
  });

  it("passes followUp when busy", () => {
    const api = fakeApi();
    const outcome = deliverInput(api, { text: "hello", inputMode: "on", idle: false });
    expect(outcome).toEqual({ delivered: true, mode: "followUp" });
    expect(api.sendUserMessage).toHaveBeenCalledWith("hello", {
      deliverAs: "followUp",
      expandPromptTemplates: false,
    });
  });

  it("never calls into the session when the project is view-only", () => {
    const api = fakeApi();
    const outcome = deliverInput(api, { text: "hello", inputMode: "off", idle: true });
    expect(outcome).toEqual({ delivered: false, refusal: "view-only" });
    expect(api.sendUserMessage).not.toHaveBeenCalled();
  });

  it("turns a throw into a named refusal instead of propagating into pi", () => {
    const api = fakeApi({
      sendUserMessage: vi.fn(() => {
        throw new Error("compaction in progress");
      }),
    });
    const outcome = deliverInput(api, { text: "hello", inputMode: "on", idle: true });
    expect(outcome).toEqual({
      delivered: false,
      refusal: "error",
      detail: "compaction in progress",
    });
  });

  it("survives a non-Error throw", () => {
    const api = fakeApi({
      sendUserMessage: vi.fn(() => {
        throw "nope";
      }),
    });
    expect(deliverInput(api, { text: "hello", inputMode: "on", idle: true }).detail).toBe("nope");
  });
});

describe("inputRefusalCode — the viewer reads a code, not prose", () => {
  it("maps each refusal to its wire code", () => {
    expect(inputRefusalCode({ delivered: false, refusal: "view-only" })).toBe("STREAM_CHAT_VIEW_ONLY");
    expect(inputRefusalCode({ delivered: false, refusal: "empty" })).toBe("STREAM_CHAT_EMPTY_INPUT");
    expect(inputRefusalCode({ delivered: false, refusal: "error" })).toBe("STREAM_CHAT_INPUT_FAILED");
  });

  it("returns null when the line was delivered", () => {
    expect(inputRefusalCode({ delivered: true, mode: "now" })).toBeNull();
  });
});
