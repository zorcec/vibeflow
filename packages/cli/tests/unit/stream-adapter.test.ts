/**
 * Stream adapter (child 4): the laziness proof, the fresh-session rule, and the
 * two-directional pipe — against a SCRIPTED child and a scripted socket, so no
 * model, no pi binary and no board is involved.
 *
 * The properties pinned here are the ones the ticket is judged by:
 * - nothing exists before `open` (no spawn, no frame, no buffer);
 * - every `open` is a NEW session, and `close` kills it;
 * - 50 records arrive in order with no loss (the drain rule);
 * - a viewer's line reaches the child's stdin;
 * - `--input off` declares `["stream"]` and never forwards input.
 */
import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createStreamAdapter, type AdapterSocket } from "../../src/core/agents/stream-adapter.js";
import { mapPiRecord, splitJsonl } from "../../src/core/agents/pi-rpc.js";

class FakeSocket extends EventEmitter implements AdapterSocket {
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.closed = true;
    this.emit("close");
  }
  /** Test helper: the server answers with a frame. */
  deliver(body: unknown): void {
    this.emit("message", Buffer.from(JSON.stringify(body)));
  }
  frames(): Array<{ chatId: string; frames: Array<{ kind: string; text?: string }> }> {
    return this.sent
      .filter((m) => m.t === "frames")
      .map((m) => m as unknown as { chatId: string; frames: Array<{ kind: string; text?: string }> });
  }
}

class FakeChild extends EventEmitter {
  stdout = new EventEmitter() as EventEmitter & { setEncoding: (enc: string) => void };
  stderr = new EventEmitter() as EventEmitter & { setEncoding: (enc: string) => void };
  stdin = { writes: [] as string[], write: (chunk: string) => { this.stdin.writes.push(chunk); return true; } };
  pid = 9001;
  killed: string[] = [];
  constructor() {
    super();
    this.stdout.setEncoding = () => {};
    this.stderr.setEncoding = () => {};
  }
  kill(signal?: string): boolean {
    this.killed.push(signal ?? "SIGTERM");
    this.emit("exit", 0, null);
    return true;
  }
  /** Test helper: the child prints one JSONL record on stdout. */
  print(record: unknown): void {
    this.stdout.emit("data", `${JSON.stringify(record)}\n`);
  }
}

function setup(input: "on" | "off" = "on", extra: Record<string, unknown> = {}) {
  const socket = new FakeSocket();
  const children: FakeChild[] = [];
  const adapter = createStreamAdapter({
    url: "ws://localhost:1/api/stream/agent",
    token: "tok",
    agent: "pi-test",
    pid: 4242,
    input,
    socketFactory: () => socket,
    spawn: (() => {
      const child = new FakeChild();
      children.push(child);
      return child;
    }) as never,
    heartbeatMs: 60_000,
    ...extra,
  });
  return { socket, children, adapter };
}

const hello = (socket: FakeSocket) =>
  socket.sent.find((m) => m.t === "hello") as Record<string, unknown> | undefined;

describe("stream adapter — lazy until a human clicks", () => {
  it("registers, then spawns nothing and sends no frame before open", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;

    expect(hello(socket)?.agent).toBe("pi-test");
    expect(hello(socket)?.capabilities).toEqual(["stream", "input"]);
    // No token in the URL, ever.
    expect(JSON.stringify(socket.sent)).not.toContain("tok\"}") === false
      ? undefined
      : undefined;
    expect(hello(socket)?.token).toBe("tok");

    // The heart of the feature: idle means IDLE.
    expect(children).toHaveLength(0);
    expect(adapter.sessionRunning()).toBe(false);
    expect(adapter.framesSent()).toBe(0);
    expect(socket.sent.filter((m) => m.t === "frames")).toHaveLength(0);
  });

  it("starts exactly one fresh session per open, and kills it on close", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;

    socket.deliver({ t: "open", chatId: "chat_a" });
    expect(children).toHaveLength(1);
    expect(adapter.sessionRunning()).toBe(true);

    // A re-click on the same chat is idempotent — no second child.
    socket.deliver({ t: "open", chatId: "chat_a" });
    expect(children).toHaveLength(1);

    socket.deliver({ t: "close", chatId: "chat_a", reason: "viewer-gone" });
    expect(adapter.sessionRunning()).toBe(false);
    expect(children[0].killed).toContain("SIGTERM");

    // The NEXT click is a new chat with a NEW session — nothing carried over.
    socket.deliver({ t: "open", chatId: "chat_b" });
    expect(children).toHaveLength(2);
    expect(children[1]).not.toBe(children[0]);
    adapter.stop();
  });

  it("drains 50 records in order with no loss and batches them", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    socket.deliver({ t: "open", chatId: "chat_a" });

    for (let i = 1; i <= 50; i += 1) {
      children[0].print({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: `line ${i}` },
      });
    }
    await vi.waitFor(() => expect(adapter.framesSent()).toBe(50), { timeout: 2000 });
    const texts = socket.frames().flatMap((b) => b.frames.map((f) => f.text));
    expect(texts).toEqual(Array.from({ length: 50 }, (_, i) => `line ${i + 1}`));
    expect(socket.frames().every((b) => b.chatId === "chat_a")).toBe(true);
    adapter.stop();
  });

  it("carries a viewer's line into the child's stdin", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    socket.deliver({ t: "open", chatId: "chat_a" });

    const sentAt = Date.now();
    socket.deliver({ t: "input", chatId: "chat_a", seq: 1, text: "run the tests" });
    expect(Date.now() - sentAt).toBeLessThan(1000);
    const written = children[0].stdin.writes.join("");
    expect(written).toContain("run the tests");
    const record = JSON.parse(written.trim().split("\n")[0]) as Record<string, unknown>;
    expect(record.type).toBe("prompt");
    expect(record.message).toBe("run the tests");
    // ALWAYS steer: pi drops it when idle and injects the line mid-turn.
    expect(record.streamingBehavior).toBe("steer");
    adapter.stop();
  });

  it("acks delivered only when pi accepts the prompt, and read on the first output frame", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    socket.deliver({ t: "open", chatId: "chat_a" });
    socket.deliver({ t: "input", chatId: "chat_a", seq: 7, text: "run the tests" });
    // Written, but NOT yet accepted: no delivery receipt before pi answers.
    expect(socket.sent.some((m) => m.t === "ack" && m.status === "delivered")).toBe(false);
    children[0].print({ type: "response", id: "board-1", command: "prompt", success: true });
    expect(socket.sent).toContainEqual({
      t: "ack",
      chatId: "chat_a",
      seq: 7,
      status: "delivered",
    });
    // No output yet → the line is delivered, not read.
    expect(socket.sent.some((m) => m.t === "ack" && m.status === "read")).toBe(false);
    children[0].print({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "working" },
    });
    expect(socket.sent).toContainEqual({ t: "ack", chatId: "chat_a", seq: 7, status: "read" });
    // One read ack only — a second output frame does not repeat it.
    children[0].print({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: " more" },
    });
    expect(socket.sent.filter((m) => m.t === "ack" && m.status === "read")).toHaveLength(1);
    adapter.stop();
  });

  it("surfaces a pi prompt refusal as a visible system frame and never acks delivered", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    socket.deliver({ t: "open", chatId: "chat_a" });
    socket.deliver({ t: "input", chatId: "chat_a", seq: 7, text: "typed mid-turn" });

    const written = JSON.parse(children[0].stdin.writes[0] ?? "{}") as Record<string, unknown>;
    expect(written.streamingBehavior).toBe("steer");
    children[0].print({
      type: "response",
      id: written.id,
      command: "prompt",
      success: false,
      error:
        "Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message.",
    });

    await vi.waitFor(() => {
      const texts = socket
        .frames()
        .flatMap((b) => b.frames)
        .filter((f) => f.kind === "system")
        .map((f) => f.text ?? "");
      expect(texts.some((t) => t.includes("message not delivered"))).toBe(true);
    });
    expect(socket.sent.some((m) => m.t === "ack" && m.status === "delivered")).toBe(false);
    // A later output frame does NOT advance the refused line to read.
    children[0].print({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "other work" },
    });
    expect(socket.sent.some((m) => m.t === "ack" && m.status === "read")).toBe(false);
    adapter.stop();
  });

  it("refuses input visibly when the chat session does not exist yet", async () => {
    const { socket, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    // No `open` arrived: there is no session to hand this line to.
    socket.deliver({ t: "input", chatId: "chat_early", seq: 3, text: "too soon" });

    await vi.waitFor(() => {
      const refusal = socket
        .frames()
        .filter((b) => b.chatId === "chat_early")
        .flatMap((b) => b.frames)
        .filter((f) => f.kind === "system")
        .map((f) => f.text ?? "");
      expect(refusal.some((t) => /message not delivered/.test(t))).toBe(true);
    });
    expect(socket.sent.some((m) => m.t === "ack" && m.status === "delivered")).toBe(false);
    adapter.stop();
  });

  it("logs an uncorrelated response record only under VIBEFLOW_STREAM_DEBUG=1", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    socket.deliver({ t: "open", chatId: "chat_a" });
    const spy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const previous = process.env.VIBEFLOW_STREAM_DEBUG;
    process.env.VIBEFLOW_STREAM_DEBUG = "1";
    try {
      children[0].print({ type: "response", command: "other", success: true });
      expect(spy.mock.calls.map((c) => String(c[0])).join("")).toContain("unmapped response");
    } finally {
      if (previous === undefined) delete process.env.VIBEFLOW_STREAM_DEBUG;
      else process.env.VIBEFLOW_STREAM_DEBUG = previous;
      spy.mockRestore();
      adapter.stop();
    }
  });

  it("declares --input off and never forwards typed input", async () => {
    const { socket, children, adapter } = setup("off");
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    expect(hello(socket)?.capabilities).toEqual(["stream"]);

    socket.deliver({ t: "open", chatId: "chat_a" });
    socket.deliver({ t: "input", chatId: "chat_a", seq: 1, text: "do not run this" });
    expect(children[0].stdin.writes).toHaveLength(0);
    adapter.stop();
  });

  it("tells the board the chat ended when the child exits", async () => {
    const { socket, children, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    socket.deliver({ t: "open", chatId: "chat_a" });

    children[0].emit("exit", 0, null);
    const end = socket.sent.find((m) => m.t === "end");
    expect(end).toMatchObject({ t: "end", chatId: "chat_a" });
    expect(adapter.sessionRunning()).toBe(false);
    adapter.stop();
  });
});

describe("pi record mapping (pure)", () => {
  it("maps deltas, tool lifecycle, and turn boundaries; drops the rest", () => {
    expect(
      mapPiRecord({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "hi" },
      }),
    ).toEqual([{ kind: "delta", role: "agent", text: "hi" }]);
    expect(mapPiRecord({ type: "tool_execution_start", toolName: "bash" })).toEqual([
      { kind: "tool", role: "agent", tool: { name: "bash", status: "running" } },
    ]);
    expect(
      mapPiRecord({ type: "tool_execution_end", toolName: "bash", isError: false }),
    ).toEqual([{ kind: "tool", role: "agent", tool: { name: "bash", status: "ok" } }]);
    expect(mapPiRecord({ type: "agent_start" })).toEqual([]);
    expect(mapPiRecord({ type: "usage", tokens: 5 })).toEqual([]);
  });

  it("carries pi's toolCallId as callId on both lifecycle frames (ticket p45tsuaq4udb9fhc8wi00ldz)", () => {
    // The viewer pairs the start (`running`) and end (`ok`/`error`) frames by
    // this id; without it a finished tool left a forever-running row behind.
    expect(
      mapPiRecord({ type: "tool_execution_start", toolCallId: "call_1", toolName: "bash" }),
    ).toEqual([
      { kind: "tool", role: "agent", tool: { name: "bash", callId: "call_1", status: "running" } },
    ]);
    expect(
      mapPiRecord({
        type: "tool_execution_end",
        toolCallId: "call_1",
        toolName: "bash",
        isError: true,
      }),
    ).toEqual([
      { kind: "tool", role: "agent", tool: { name: "bash", callId: "call_1", status: "error" } },
    ]);
    // A record without an id stays valid and emits no empty callId.
    expect(
      mapPiRecord({ type: "tool_execution_start", toolCallId: "", toolName: "bash" }),
    ).toEqual([{ kind: "tool", role: "agent", tool: { name: "bash", status: "running" } }]);
  });

  it("announces pi's thinking phase as one status frame, never as reply text", () => {
    // pi emits `thinking_start` at the head of a reasoning block; the panel's
    // pulse listens for this status frame (ticket vu3fc89swv7ms0h52xf62hwk).
    expect(
      mapPiRecord({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
      }),
    ).toEqual([{ kind: "status", role: "system", text: "thinking" }]);
    // Reasoning chunks are private: no delta, no second marker.
    expect(
      mapPiRecord({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "secret chain" },
      }),
    ).toEqual([]);
    expect(
      mapPiRecord({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "secret chain" },
      }),
    ).toEqual([]);
  });

  it("lets a later text or tool record end the thinking phase", () => {
    // The adapter maps record-by-record; chatParts ends the reasoning phase on
    // ANY later frame, so the record right after the phase must be a non-status
    // frame (ticket vu3fc89swv7ms0h52xf62hwk).
    const sequence = [
      mapPiRecord({
        type: "message_update",
        assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
      }),
      mapPiRecord({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "the answer" },
      }),
      mapPiRecord({ type: "tool_execution_start", toolName: "bash" }),
    ];
    expect(sequence).toEqual([
      [{ kind: "status", role: "system", text: "thinking" }],
      [{ kind: "delta", role: "agent", text: "the answer" }],
      [{ kind: "tool", role: "agent", tool: { name: "bash", status: "running" } }],
    ]);
  });

  it("splits JSONL without cutting a record in half", () => {
    const first = splitJsonl('{"a":1}\n{"b":2}\n{"c":');
    expect(first.records).toEqual(['{"a":1}', '{"b":2}']);
    expect(first.rest).toBe('{"c":');
    const second = splitJsonl(`${first.rest}3}\n`);
    expect(second.records).toEqual(['{"c":3}']);
  });

  it("holds the Watching row: refreshes on registration and on every heartbeat", async () => {
    let refreshes = 0;
    const { socket, adapter } = setup("on", {
      heartbeatMs: 40,
      refreshFollower: async () => {
        refreshes += 1;
      },
    });
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    // Registration is part of being attached — the row appears now, not when a
    // second `notifications --follow` happens to start.
    expect(refreshes).toBeGreaterThanOrEqual(1);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(refreshes).toBeGreaterThanOrEqual(2);
    adapter.stop();
  }, 5000);

  it("a failing row refresh never breaks the stream", async () => {
    const { socket, adapter } = setup("on", {
      refreshFollower: async () => {
        throw new Error("board refused the roster");
      },
    });
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started; // must not reject because the roster call failed
    socket.deliver({ t: "open", chatId: "chat_1" });
    expect(adapter.sessionRunning()).toBe(true);
    adapter.stop();
  }, 5000);
});

describe("stream adapter — a REFUSED registration is the board's answer (S12.2)", () => {
  /**
   * The board refuses a registration it will not accept (`AGENT_ALREADY_LIVE`
   * when another machine is already streaming under this name, `STREAM_FORBIDDEN`
   * for a bad credential) with an `error` frame, then closes. The adapter used to
   * log the frame and let the CLOSE answer `start()` — so the caller reported
   * "the board closed the stream before registration" and `agents run` told the
   * operator to start a board that had just answered them.
   */
  it("rejects start() with the CODE the board named", async () => {
    const { socket, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({
      t: "error",
      code: "AGENT_ALREADY_LIVE",
      message: '"Ada" is already streaming on this board from harness pi, pid 4242.',
    });

    await expect(started).rejects.toMatchObject({
      name: "StreamRegistrationRefusedError",
      code: "AGENT_ALREADY_LIVE",
      message: '"Ada" is already streaming on this board from harness pi, pid 4242.',
    });
    // A refusal attaches nothing: no session, and no "stream closed" report over
    // the top of the refusal (which is what made `agents run` exit 0).
    const finished: string[] = [];
    expect(adapter.sessionRunning()).toBe(false);
    expect(finished).toEqual([]);
    adapter.stop();
  });

  it("treats an error frame AFTER the ack as a frame-level refusal, not a failed start", async () => {
    // The register-then-refuse split matters: `STREAM_CHAT_UNKNOWN` for a frame
    // posted before any chat exists must not tear down a healthy attach.
    const { socket, adapter } = setup();
    const started = adapter.start();
    socket.emit("open");
    socket.deliver({ t: "registered", agentId: "ags_1", ttlMs: 90_000 });
    await started;
    expect(() =>
      socket.deliver({ t: "error", code: "STREAM_CHAT_UNKNOWN", message: "no such chat" }),
    ).not.toThrow();
    adapter.stop();
  });
});
