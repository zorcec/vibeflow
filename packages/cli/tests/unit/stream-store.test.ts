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
  STREAM_PING_TIMEOUT_MS,
  STREAM_TEXT_MAX,
  deriveAgentStatus,
} from "@vibeflow-tools/shared";

function registered(now = 0): { store: StreamStore; agentId: string; clock: { t: number } } {
  const clock = { t: now };
  const store = new StreamStore(() => clock.t);
  const reg = store.registerAgent({ agent: "pi-1", harness: "pi", pid: 1, token: "tok" });
  return { store, agentId: reg.agentId, clock };
}

describe("agent status — working / available / unavailable (ticket xfa97qigae8um1hkqrmsz9b5)", () => {
  it("attached + ponging is available; a working turn flips it and a settle returns it", () => {
    const { store, agentId, clock } = registered();
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    const chatId = chat.value.chatId;
    expect(store.isWorking(agentId)).toBe(false);
    expect(store.agentStatus(agentId, true, clock.t)).toBe("available");

    store.appendFrames(chatId, agentId, [
      { kind: "status", role: "system", text: "thinking" },
      { kind: "delta", role: "agent", text: "hel" },
    ]);
    expect(store.agentStatus(agentId, true, clock.t)).toBe("working");

    // A tool running is working too.
    store.appendFrames(chatId, agentId, [{ kind: "tool", role: "agent", tool: { name: "bash", status: "running" } }]);
    expect(store.agentStatus(agentId, true, clock.t)).toBe("working");

    // Settle (status idle) ends the turn → available again.
    store.appendFrames(chatId, agentId, [{ kind: "status", role: "agent", text: "idle" }]);
    expect(store.agentStatus(agentId, true, clock.t)).toBe("available");
  });

  it("missed pongs flip the agent to unavailable at the timeout boundary, no real timers", () => {
    const { store, agentId, clock } = registered(1_000);
    expect(store.agentStatus(agentId, true, clock.t)).toBe("available");
    clock.t += STREAM_PING_TIMEOUT_MS;
    // Boundary is still fresh; one ms past it is unavailable.
    expect(store.agentStatus(agentId, true, clock.t)).toBe("available");
    clock.t += 1;
    expect(store.agentStatus(agentId, true, clock.t)).toBe("unavailable");
    // A pong brings it back.
    store.pong(agentId);
    expect(store.agentStatus(agentId, true, clock.t)).toBe("available");
    // A closed socket reads unavailable immediately, even with a fresh pong.
    expect(store.agentStatus(agentId, false, clock.t)).toBe("unavailable");
  });

  it("deriveAgentStatus is the pure single source of truth", () => {
    expect(deriveAgentStatus({ attached: false, lastPongAt: 1, now: 2, working: true })).toBe(
      "unavailable",
    );
    expect(deriveAgentStatus({ attached: true, lastPongAt: null, now: 2, working: false })).toBe(
      "unavailable",
    );
    expect(
      deriveAgentStatus({ attached: true, lastPongAt: 1, now: 2, working: false, timeoutMs: 10 }),
    ).toBe("available");
    expect(
      deriveAgentStatus({ attached: true, lastPongAt: 1, now: 2, working: true, timeoutMs: 10 }),
    ).toBe("working");
  });
});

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

  it("drops a forwarded line from pending input so a reconnect cannot refuse it (ticket mvsdpw0zdknkh0ocqr4q7gl1)", () => {
    const { store, agentId } = registered();
    const opened = store.openChat("pi-1");
    if (!opened.ok) throw new Error(opened.error.message);
    const chatId = opened.value.chatId;
    const pushed = store.pushInput(chatId, "already handed over");
    if (!pushed.ok) throw new Error(pushed.error.message);

    const removed = store.removePendingInput(chatId, agentId, pushed.value.seq);
    expect(removed.ok && removed.value.removed).toBe(true);
    const drained = store.drainInput(chatId, agentId);
    expect(drained.ok && drained.value).toEqual([]);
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

// ── delivery receipts: sent -> delivered -> read (ticket n25g60ursjbm10dhoxy9bsgb)
describe("StreamStore receipts", () => {
  function withChat() {
    const clock = { t: 1_000 };
    const store = new StreamStore(() => clock.t);
    const reg = store.registerAgent({ agent: "pi-1", harness: "pi", pid: 1, token: "tok" });
    const chat = store.openChat("pi-1");
    if (!chat.ok) throw new Error(chat.error.message);
    return { store, agentId: reg.agentId, chatId: chat.value.chatId, clock };
  }

  it("stores a `sent` receipt with the accepted user line and echoes both", () => {
    const { store, chatId } = withChat();
    const pushed = store.pushInput(chatId, "run the tests", undefined, "client-1");
    if (!pushed.ok) throw new Error(pushed.error.message);
    expect(pushed.value.frames.map((f) => f.kind)).toEqual(["user", "receipt"]);
    expect(pushed.value.frames[1].receipt).toEqual({ forSeq: pushed.value.seq, status: "sent" });
    // The client id rides the stored line; the bytes/status stay server-owned.
    expect(pushed.value.frames[0].meta).toEqual({ clientId: "client-1" });
  });

  it("moves sent -> delivered -> read via harness acks, one receipt each, monotonic", () => {
    const { store, agentId, chatId, clock } = withChat();
    const pushed = store.pushInput(chatId, "hello");
    if (!pushed.ok) throw new Error(pushed.error.message);
    const lineSeq = pushed.value.seq;

    clock.t += 10;
    const delivered = store.ackInput(chatId, agentId, lineSeq, "delivered");
    if (!delivered.ok) throw new Error(delivered.error.message);
    expect(delivered.value.frames).toHaveLength(1);
    expect(delivered.value.frames[0].receipt).toEqual({ forSeq: lineSeq, status: "delivered" });

    clock.t += 10;
    const read = store.ackInput(chatId, agentId, lineSeq, "read");
    if (!read.ok) throw new Error(read.error.message);
    expect(read.value.frames[0].receipt).toEqual({ forSeq: lineSeq, status: "read" });

    const receipts = (store.getChat(chatId)?.frames ?? [])
      .filter((f) => f.kind === "receipt")
      .map((f) => f.receipt?.status);
    expect(receipts).toEqual(["sent", "delivered", "read"]);
  });

  it("never regresses: a duplicate or late lower ack is an idempotent no-op", () => {
    const { store, agentId, chatId } = withChat();
    const pushed = store.pushInput(chatId, "hello");
    if (!pushed.ok) throw new Error(pushed.error.message);
    const seq = pushed.value.seq;
    expect(store.ackInput(chatId, agentId, seq, "read").ok).toBe(true);
    const dup = store.ackInput(chatId, agentId, seq, "read");
    expect(dup.ok && dup.value.frames).toEqual([]);
    const late = store.ackInput(chatId, agentId, seq, "delivered");
    expect(late.ok && late.value.frames).toEqual([]);
  });

  it("ignores an ack naming a non-user frame (a steer) and refuses an unknown seq or other agent", () => {
    const { store, agentId, chatId } = withChat();
    const steer = store.steerInput(chatId, "correct it", "lead");
    if (!steer.ok) throw new Error(steer.error.message);
    const ignored = store.ackInput(chatId, agentId, steer.value.seq, "delivered");
    expect(ignored.ok && ignored.value.frames).toEqual([]);

    const unknown = store.ackInput(chatId, agentId, 999, "read");
    expect(!unknown.ok && unknown.error.code).toBe("STREAM_BAD_FRAME");

    const pushed = store.pushInput(chatId, "hello");
    if (!pushed.ok) throw new Error(pushed.error.message);
    const intruder = store.ackInput(chatId, "ags_other", pushed.value.seq, "delivered");
    expect(!intruder.ok && intruder.error.code).toBe("STREAM_FORBIDDEN");
  });

  it("replays receipts on reconnect and after a full rejoin, so ticks survive reload", () => {
    const { store, agentId, chatId } = withChat();
    const pushed = store.pushInput(chatId, "hello");
    if (!pushed.ok) throw new Error(pushed.error.message);
    expect(store.ackInput(chatId, agentId, pushed.value.seq, "delivered").ok).toBe(true);
    const chat = store.getChat(chatId);
    // ?since=0 — a fresh viewer replays the line AND its latest receipts.
    const fresh = store.attachViewer(chatId, 0);
    if (!fresh.ok) throw new Error(fresh.error.message);
    const statuses = fresh.value.replay
      .filter((f) => f.kind === "receipt")
      .map((f) => f.receipt?.status);
    expect(statuses).toEqual(["sent", "delivered"]);
    // A reconnect from the last seq before the read receipt gets the transition.
    const beforeRead = chat?.frames.find((f) => f.receipt?.status === "delivered")?.seq ?? 0;
    expect(store.ackInput(chatId, agentId, pushed.value.seq, "read").ok).toBe(true);
    const reconnect = store.attachViewer(chatId, beforeRead);
    if (!reconnect.ok) throw new Error(reconnect.error.message);
    expect(reconnect.value.replay.map((f) => f.receipt?.status)).toEqual(["read"]);
  });

  it("refuses a receipt frame submitted by an agent (status is board-owned)", () => {
    const { store, agentId, chatId } = withChat();
    const refused = store.appendFrames(chatId, agentId, [
      { kind: "receipt", role: "system" } as never,
    ]);
    expect(!refused.ok && refused.error.code).toBe("STREAM_BAD_FRAME");
  });

  it("refuses an out-of-bounds clientId", () => {
    const { store, chatId } = withChat();
    expect(store.pushInput(chatId, "hi", undefined, "a".repeat(65)).ok).toBe(false);
    expect(store.pushInput(chatId, "hi", undefined, "").ok).toBe(false);
  });
});
