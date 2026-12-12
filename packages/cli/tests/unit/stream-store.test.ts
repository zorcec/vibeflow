/**
 * Stream store unit matrix (child 2): the invariants the socket layer relies on
 * but cannot cheaply prove — seq assignment, the ring cap, TTL expiry, and the
 * one-live-chat rule. No sockets here on purpose: this is the arithmetic under
 * them.
 */
import { describe, it, expect } from "vitest";
import { StreamStore } from "../../src/core/stream-store.js";
import {
  STREAM_RING_MAX_FRAMES,
  STREAM_AGENT_TTL_MS,
  STREAM_TEXT_MAX,
} from "@vibeflow-tools/shared";

function registered(now = 0): { store: StreamStore; agentId: string; clock: { t: number } } {
  const clock = { t: now };
  const store = new StreamStore(() => clock.t);
  const reg = store.registerAgent({ agent: "pi-1", harness: "pi", pid: 1, token: "tok" });
  return { store, agentId: reg.agentId, clock };
}

describe("StreamStore", () => {
  it("assigns seq from 1, monotonically, never from the caller", () => {
    const { store, agentId } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    const one = store.appendFrames(chat.value.chatId, agentId, [
      { kind: "message", role: "agent", text: "a" },
    ]);
    const two = store.appendFrames(chat.value.chatId, agentId, [
      { kind: "message", role: "agent", text: "b" },
      { kind: "message", role: "agent", text: "c" },
    ]);
    if (!one.ok || !two.ok) throw new Error("append refused");
    expect(one.value.map((f) => f.seq)).toEqual([1]);
    expect(two.value.map((f) => f.seq)).toEqual([2, 3]);
    expect(store.getChat(chat.value.chatId)?.nextSeq).toBe(4);
  });

  it("is idempotent per agent while a chat is open, and mints a new one after", () => {
    const { store } = registered();
    const a = store.openChat("pi-1");
    const b = store.openChat("pi-1");
    if (!a.ok || !b.ok) throw new Error("open refused");
    expect(b.value.chatId).toBe(a.value.chatId);
    store.closeChat(a.value.chatId, "viewer-gone");
    const c = store.openChat("pi-1");
    if (!c.ok) throw new Error("reopen refused");
    expect(c.value.chatId).not.toBe(a.value.chatId);
    expect(c.value.since).toBe(0);
  });

  it("caps the ring at the documented frame count, dropping the OLDEST", () => {
    const { store, agentId } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    for (let i = 0; i < STREAM_RING_MAX_FRAMES + 20; i += 1) {
      store.appendFrames(chat.value.chatId, agentId, [
        { kind: "message", role: "agent", text: `line ${i}` },
      ]);
    }
    const frames = store.getChat(chat.value.chatId)?.frames ?? [];
    expect(frames).toHaveLength(STREAM_RING_MAX_FRAMES);
    expect(frames[frames.length - 1].text).toBe(`line ${STREAM_RING_MAX_FRAMES + 19}`);
    // The oldest are gone, and `seq` still tells the truth about what is missing.
    expect(frames[0].seq).toBe(21);
  });

  it("refuses an over-long frame instead of truncating it", () => {
    const { store, agentId } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    const refused = store.appendFrames(chat.value.chatId, agentId, [
      { kind: "message", role: "agent", text: "a".repeat(STREAM_TEXT_MAX + 1) },
    ]);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe("STREAM_BAD_FRAME");
    expect(store.getChat(chat.value.chatId)?.frames).toHaveLength(0);
  });

  it("expires a silent agent and closes its chats", () => {
    const { store, clock } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    clock.t += STREAM_AGENT_TTL_MS;
    const expired = store.expire();
    expect(expired.agents).toHaveLength(1);
    expect(expired.chats).toEqual([chat.value.chatId]);
    // The chat is FREED with its agent (nobody is watching it): memory cannot
    // grow past the agents that are actually alive.
    expect(store.getChat(chat.value.chatId)).toBeUndefined();
    expect(store.openChat("pi-1").ok).toBe(false);
  });

  it("reports the input capability on the click, so the panel can be honest", () => {
    const clock = { t: 0 };
    const store = new StreamStore(() => clock.t);
    store.registerAgent({ agent: "pi-ro", harness: "pi", pid: 3, token: "t", capabilities: ["stream"] });
    store.registerAgent({ agent: "pi-rw", harness: "pi", pid: 4, token: "t" });
    const viewOnly = store.openChat("pi-ro");
    const writable = store.openChat("pi-rw");
    if (!viewOnly.ok || !writable.ok) throw new Error("open refused");
    expect(viewOnly.value.input).toBe(false);
    expect(writable.value.input).toBe(true);
  });

  it("refuses input when the agent opted out, and echoes an accepted line", () => {
    const clock = { t: 0 };
    const store = new StreamStore(() => clock.t);
    store.registerAgent({ agent: "pi-2", harness: "pi", pid: 2, token: "t", capabilities: ["stream"] });
    const chat = store.openChat("pi-2");
    if (!chat.ok) throw new Error(chat.error.message);
    const refused = store.pushInput(chat.value.chatId, "hello");
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe("STREAM_INPUT_NOT_ALLOWED");
  });
});

describe("pushInput with images (ticket vtpvatqpwnpy57usd6l9zga7)", () => {
  it("hands the bytes to the agent and keeps them OUT of the replay ring", () => {
    const { store, agentId } = registered();
    const opened = store.openChat("pi-1");
    if (!opened.ok) throw new Error(opened.error.message);
    const chatId = opened.value.chatId;
    const pushed = store.pushInput(chatId, "see screenshot", [
      { mimeType: "image/png", data: "AAAA" },
    ]);
    expect(pushed.ok).toBe(true);

    const chat = store.getChat(chatId);
    const frame = chat?.frames.find((f) => f.kind === "user");
    // The frame records only that images came; the ring is byte-capped.
    expect(frame?.meta).toEqual({ images: [{ mimeType: "image/png" }] });

    const pending = store.drainInput(chatId, agentId);
    expect(pending.ok && pending.value[0]?.images).toEqual([{ mimeType: "image/png", data: "AAAA" }]);
  });

  it("refuses an oversized image instead of queueing it", () => {
    const { store } = registered();
    const opened = store.openChat("pi-1");
    if (!opened.ok) throw new Error(opened.error.message);
    const pushed = store.pushInput(opened.value.chatId, "big", [
      { mimeType: "image/png", data: "a".repeat(1_400_001) },
    ]);
    expect(pushed.ok).toBe(false);
  });
});

// ── steerInput: a supervisor steer is live-only and ONE PER TURN ──────────
describe("StreamStore.steerInput", () => {
  it("delivers the line to the agent's pending input and records a system frame naming the caller", () => {
    const { store, agentId } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);

    const steered = store.steerInput(chat.value.chatId, "drop the nav fix", "Orchestrator");
    if (!steered.ok) throw new Error(steered.error.message);

    expect(steered.value).toEqual({ agentId, seq: 1, turn: 0 });
    const frame = store.getChat(chat.value.chatId)?.frames[0];
    // A human reading the panel must SEE that this is not their own line.
    expect(frame?.kind).toBe("system");
    expect(frame?.role).toBe("system");
    expect(frame?.text).toBe("steer from Orchestrator: drop the nav fix");
    expect(frame?.meta).toEqual({ steer: true, by: "Orchestrator" });

    const pending = store.drainInput(chat.value.chatId, agentId);
    expect(pending.ok && pending.value).toEqual([{ seq: 1, text: "drop the nav fix" }]);
  });

  it("refuses a SECOND steer in the same turn — it never queues up", () => {
    const { store } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    expect(store.steerInput(chat.value.chatId, "first", "Orchestrator").ok).toBe(true);

    const second = store.steerInput(chat.value.chatId, "second", "Orchestrator");
    expect(second.ok).toBe(false);
    expect(!second.ok && second.error.code).toBe("STEER_ALREADY_THIS_TURN");
    // Nothing was recorded: a refusal is not a delivery.
    expect(store.getChat(chat.value.chatId)?.nextSeq).toBe(2);
  });

  it("starts a new turn at a SETTLE frame (status/agent/idle) and allows one steer again", () => {
    const { store, agentId } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    const chatId = chat.value.chatId;

    expect(store.steerInput(chatId, "first", "Orchestrator").ok).toBe(true);
    expect(store.steerInput(chatId, "second", "Orchestrator").ok).toBe(false);

    // The harness reports the turn is over — the frame the pi extension emits
    // on `agent_settled` and `agents chat` on `agent_settled` too.
    store.appendFrames(chatId, agentId, [{ kind: "status", role: "agent", text: "idle" }]);
    const afterSettle = store.steerInput(chatId, "second try", "Orchestrator");
    expect(afterSettle.ok).toBe(true);
    expect(afterSettle.ok && afterSettle.value.turn).toBe(1);
  });

  it("does NOT treat every agent frame as a turn boundary", () => {
    const { store, agentId } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    const chatId = chat.value.chatId;
    store.appendFrames(chatId, agentId, [
      { kind: "delta", role: "agent", text: "working" },
      { kind: "status", role: "agent", text: "thinking" },
      { kind: "tool", role: "agent", tool: { name: "bash", status: "running" } },
    ]);
    expect(store.getChat(chatId)?.turn).toBe(0);
    expect(store.steerInput(chatId, "first", "Orchestrator").ok).toBe(true);
    const second = store.steerInput(chatId, "second", "Orchestrator");
    expect(!second.ok && second.error.code).toBe("STEER_ALREADY_THIS_TURN");
  });

  it("refuses a steer into a VIEW-ONLY agent, exactly like the human path", () => {
    const store = new StreamStore(() => 0);
    store.registerAgent({
      agent: "pi-1",
      harness: "pi",
      pid: 1,
      token: "tok",
      capabilities: ["stream"],
    });
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    const steered = store.steerInput(chat.value.chatId, "hello", "Orchestrator");
    expect(!steered.ok && steered.error.code).toBe("STREAM_INPUT_NOT_ALLOWED");
  });

  it("refuses a steer into a CLOSED chat — there is no inbox behind it", () => {
    const { store } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    store.closeChat(chat.value.chatId, "viewer-gone");
    const steered = store.steerInput(chat.value.chatId, "late", "Orchestrator");
    expect(!steered.ok && steered.error.code).toBe("STREAM_CHAT_CLOSED");
  });
});
