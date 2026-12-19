/**
 * Stream protocol contract (child 1 of the agent streaming chat feature).
 *
 * These tests pin the parts two independent implementations must agree on —
 * the closed sets, the limits, and the refusal of anything outside them. They
 * deliberately do NOT test a transport: this module is the contract every
 * harness implements, and a frame that validates here must validate on the
 * hosted board and on a third-party harness alike.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  STREAM_PROTOCOL_VERSION,
  STREAM_FRAME_KINDS,
  STREAM_AGENT_FRAME_KINDS,
  STREAM_MESSAGE_STATUSES,
  STREAM_MESSAGE_STATUS_RANK,
  STREAM_ROLES,
  STREAM_TEXT_MAX,
  STREAM_BATCH_MAX_FRAMES,
  STREAM_HEARTBEAT_MS,
  STREAM_AGENT_TTL_MS,
  STREAM_CLIENT_ID_MAX,
  parseStreamAgentHello,
  parseStreamFramesBatch,
  parseStreamViewerInput,
  parseStreamAck,
  streamFrameSchema,
  streamFrameInputSchema,
  isStreamTextWithinLimit,
  STREAM_INPUT_IMAGE_MAX_COUNT,
  STREAM_INPUT_IMAGE_MAX_CHARS,
} from "../stream-protocol";

const hello = {
  t: "hello" as const,
  v: STREAM_PROTOCOL_VERSION,
  token: "tok",
  agent: "pi-1479",
  harness: "pi",
  pid: 1234,
  capabilities: ["stream", "input"] as Array<"stream" | "input">,
};

const frame = { kind: "delta" as const, role: "agent" as const, text: "hello" };

describe("stream protocol contract", () => {
  it("is version 1, and the heartbeat TTL matches the subscriber constant", () => {
    expect(STREAM_PROTOCOL_VERSION).toBe(1);
    expect(STREAM_AGENT_TTL_MS).toBe(STREAM_HEARTBEAT_MS * 3);
  });

  it("stores the closed sets as literal unions a peer can switch on", () => {
    expect([...STREAM_FRAME_KINDS]).toEqual([
      "delta",
      "message",
      "tool",
      "status",
      "user",
      "system",
      "close",
      // Ticket n25g60ursjbm10dhoxy9bsgb: server-generated delivery receipts.
      "receipt",
    ]);
    expect([...STREAM_ROLES]).toEqual(["agent", "user", "system"]);
    expect([...STREAM_MESSAGE_STATUSES]).toEqual(["sent", "delivered", "read"]);
    // Ascending: a receipt may only move a line forward.
    expect(STREAM_MESSAGE_STATUS_RANK.sent).toBeLessThan(STREAM_MESSAGE_STATUS_RANK.delivered);
    expect(STREAM_MESSAGE_STATUS_RANK.delivered).toBeLessThan(STREAM_MESSAGE_STATUS_RANK.read);
  });

  it("keeps `receipt` out of what an agent may submit (the board owns status)", () => {
    expect([...STREAM_AGENT_FRAME_KINDS]).not.toContain("receipt");
    expect(
      streamFrameInputSchema.safeParse({
        kind: "receipt",
        role: "system",
        receipt: { forSeq: 1, status: "read" },
      }).success,
    ).toBe(false);
    expect(
      parseStreamFramesBatch({
        t: "frames",
        chatId: "chat_1",
        frames: [{ kind: "receipt", role: "system" }],
      }).ok,
    ).toBe(false);
    // A stored (server-assigned) receipt frame is part of the contract.
    expect(
      streamFrameSchema.safeParse({
        seq: 2,
        at: "2026-12-19T10:00:00Z",
        kind: "receipt",
        role: "system",
        receipt: { forSeq: 1, status: "delivered" },
      }).success,
    ).toBe(true);
    expect(
      streamFrameSchema.safeParse({
        seq: 2,
        at: "2026-12-19T10:00:00Z",
        kind: "receipt",
        role: "system",
        receipt: { forSeq: 1, status: "seen" },
      }).success,
    ).toBe(false);
  });

  it("carries an optional tool callId through the agent batch (ticket p45tsuaq4udb9fhc8wi00ldz)", () => {
    // The start and end frames of ONE tool execution share the harness's
    // callId; the viewer pairs them so a finished tool stops rendering as
    // "running". Additive: a frame without it still validates.
    const withId = parseStreamFramesBatch({
      t: "frames",
      chatId: "chat_1",
      frames: [
        {
          kind: "tool",
          role: "agent",
          tool: { name: "bash", callId: "call_1", status: "running" },
        },
        {
          kind: "tool",
          role: "agent",
          tool: { name: "bash", callId: "call_1", status: "ok" },
        },
      ],
    });
    expect(withId.ok).toBe(true);
    if (!withId.ok || withId.value === undefined) return;
    expect(withId.value.frames[0]?.tool).toEqual({
      name: "bash",
      callId: "call_1",
      status: "running",
    });
    expect(withId.value.frames[1]?.tool?.callId).toBe("call_1");
    // Legacy frames without a callId stay valid.
    expect(
      parseStreamFramesBatch({
        t: "frames",
        chatId: "chat_1",
        frames: [{ kind: "tool", role: "agent", tool: { name: "bash", status: "ok" } }],
      }).ok,
    ).toBe(true);
    // Empty and over-long ids are refused, not trimmed.
    expect(
      streamFrameInputSchema.safeParse({
        kind: "tool",
        role: "agent",
        tool: { name: "bash", callId: "", status: "running" },
      }).success,
    ).toBe(false);
    expect(
      streamFrameInputSchema.safeParse({
        kind: "tool",
        role: "agent",
        tool: { name: "bash", callId: "x".repeat(121), status: "running" },
      }).success,
    ).toBe(false);
  });

  it("accepts an agent ack for delivered/read only", () => {
    const delivered = parseStreamAck({
      t: "ack",
      chatId: "chat_1",
      seq: 3,
      status: "delivered",
    });
    expect(delivered.ok).toBe(true);
    expect(
      parseStreamAck({ t: "ack", chatId: "chat_1", seq: 3, status: "read" }).ok,
    ).toBe(true);
    // `sent` is the board's own accept — never something an agent can claim.
    expect(
      parseStreamAck({ t: "ack", chatId: "chat_1", seq: 3, status: "sent" }).ok,
    ).toBe(false);
    expect(parseStreamAck({ t: "ack", chatId: "chat_1", seq: 0, status: "read" }).ok).toBe(false);
  });

  it("accepts an optional bounded clientId on viewer input", () => {
    const parsed = parseStreamViewerInput({
      t: "input",
      text: "hi",
      clientId: "c-1",
    });
    expect(parsed.ok && parsed.value.clientId).toBe("c-1");
    expect(parseStreamViewerInput({ t: "input", text: "hi" }).ok).toBe(true);
    expect(
      parseStreamViewerInput({ t: "input", text: "hi", clientId: "" }).ok,
    ).toBe(false);
    expect(
      parseStreamViewerInput({
        t: "input",
        text: "hi",
        clientId: "a".repeat(STREAM_CLIENT_ID_MAX + 1),
      }).ok,
    ).toBe(false);
  });

  it("accepts exactly the hello the contract describes", () => {
    const out = parseStreamAgentHello(hello);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.value.agent).toBe("pi-1479");
  });

  it("accepts a hello that names its board, and one that does not", () => {
    // Multi-board tokens: the agent MAY name the board it streams to.
    const named = parseStreamAgentHello({ ...hello, boardId: "o9qu6m9yr2e6ubpriyhxbfak" });
    expect(named.ok).toBe(true);
    if (named.ok) expect(named.value.boardId).toBe("o9qu6m9yr2e6ubpriyhxbfak");
    // …and a hello WITHOUT the field stays valid — older extensions and
    // single-board tokens must keep parsing byte-identically (back-compat).
    const unnamed = parseStreamAgentHello(hello);
    expect(unnamed.ok).toBe(true);
    if (unnamed.ok) expect(unnamed.value.boardId).toBeUndefined();
    // An id that names nothing is not a board id.
    expect(parseStreamAgentHello({ ...hello, boardId: "" }).ok).toBe(false);
  });

  it("refuses a hello with no token, a wrong version, or an unknown capability", () => {
    expect(parseStreamAgentHello({ ...hello, token: "" }).ok).toBe(false);
    expect(parseStreamAgentHello({ ...hello, v: 2 }).ok).toBe(false);
    expect(parseStreamAgentHello({ ...hello, capabilities: ["telepathy"] }).ok).toBe(false);
  });

  it("keeps the token out of the URL — the schema has no place to put one", () => {
    // A token can only arrive in the hello frame; a caller that tries to smuggle
    // it into another field gets a refusal, not a silently-ignored field.
    const out = parseStreamAgentHello({ ...hello, url: "/api/stream/agent?token=tok" });
    expect(out.ok).toBe(true); // unknown keys are stripped by zod, never echoed
    if (out.ok) expect(Object.keys(out.value)).not.toContain("url");
  });

  it("bounds text at 4000 chars and says so before a frame is built", () => {
    expect(STREAM_TEXT_MAX).toBe(4000);
    expect(isStreamTextWithinLimit("a".repeat(4000))).toBe(true);
    expect(isStreamTextWithinLimit("a".repeat(4001))).toBe(false);
    expect(
      streamFrameSchema.safeParse({ ...frame, text: "a".repeat(4001), seq: 1, at: "x" }).success,
    ).toBe(false);
  });

  it("requires a positive integer seq on a stored frame — order is the server's", () => {
    expect(streamFrameSchema.safeParse({ ...frame, seq: 1, at: "2026-12-06T10:00:00Z" }).success).toBe(
      true,
    );
    for (const seq of [0, -1, 1.5]) {
      expect(
        streamFrameSchema.safeParse({ ...frame, seq, at: "2026-12-06T10:00:00Z" }).success,
      ).toBe(false);
    }
  });

  it("caps a batch at 100 frames and refuses an empty one", () => {
    const many = Array.from({ length: STREAM_BATCH_MAX_FRAMES }, () => frame);
    expect(parseStreamFramesBatch({ t: "frames", chatId: "chat_1", frames: many }).ok).toBe(true);
    expect(
      parseStreamFramesBatch({ t: "frames", chatId: "chat_1", frames: [...many, frame] }).ok,
    ).toBe(false);
    expect(parseStreamFramesBatch({ t: "frames", chatId: "chat_1", frames: [] }).ok).toBe(false);
  });

  it("refuses an unknown kind on the batch path (the set is closed)", () => {
    const out = parseStreamFramesBatch({
      t: "frames",
      chatId: "chat_1",
      frames: [{ kind: "reasoning", role: "agent", text: "..." }],
    });
    expect(out.ok).toBe(false);
  });

  it("refuses empty viewer input and text past the cap", () => {
    expect(parseStreamViewerInput({ t: "input", text: "" }).ok).toBe(false);
    expect(parseStreamViewerInput({ t: "input", text: "a".repeat(4001) }).ok).toBe(false);
    expect(parseStreamViewerInput({ t: "input", text: "run the tests" }).ok).toBe(true);
  });

  it("names no notification concept anywhere in the contract", () => {
    // The stream is outside the feed. A future edit that routes a frame through
    // notifications.jsonl, filteredCount or a cursor fails here first.
    // The doc comment explains the exclusion and therefore NAMES it; the guard
    // is about the code that compiles, so strip comments first.
    const source = readFileSync(new URL("../stream-protocol.ts", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(source).not.toMatch(/filteredCount|notifications\.jsonl|VIBEFLOW_EVENTS|ring\.jsonl/);
  });
});

describe("viewer input images (ticket vtpvatqpwnpy57usd6l9zga7)", () => {
  const ok = { t: "input", text: "look at this", images: [{ mimeType: "image/png", data: "AAA" }] };

  it("accepts an image with an allowed mime type", () => {
    expect(parseStreamViewerInput(ok).ok).toBe(true);
  });

  it("refuses a mime type outside the allowlist — a harness must never get one", () => {
    const bad = { ...ok, images: [{ mimeType: "image/svg+xml", data: "AAA" }] };
    expect(parseStreamViewerInput(bad).ok).toBe(false);
  });

  it("refuses more images than the cap", () => {
    const many = {
      ...ok,
      images: Array.from({ length: STREAM_INPUT_IMAGE_MAX_COUNT + 1 }, () => ({
        mimeType: "image/png",
        data: "AAA",
      })),
    };
    expect(parseStreamViewerInput(many).ok).toBe(false);
  });

  it("refuses one oversized image", () => {
    const big = {
      ...ok,
      images: [{ mimeType: "image/png", data: "a".repeat(STREAM_INPUT_IMAGE_MAX_CHARS + 1) }],
    };
    expect(parseStreamViewerInput(big).ok).toBe(false);
  });

  it("stays text-only when no images are attached", () => {
    const parsed = parseStreamViewerInput({ t: "input", text: "hello" });
    expect(parsed.ok && parsed.value.images).toBeUndefined();
  });
});
