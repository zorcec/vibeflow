/**
 * `/api/stream/**` end to end over REAL websockets (child 2 of the streaming
 * chat feature). No mocks of the transport: a real server on a scratch port, a
 * real `ws` client standing in for the pi adapter, and a real `ws` client
 * standing in for the board panel.
 *
 * The promises pinned here are the ones the feature is judged by:
 * - LAZY: before a click, the agent receives NOTHING and holds no chat.
 * - 1-1 both ways: frames arrive in `seq` order with no gap, and a viewer's
 *   input reaches the agent socket.
 * - RECONNECT: `?since=<seq>` replays the missed window without a gap.
 * - CLOSE: closing the viewer tells the agent, and the chat is dead after.
 * - ISOLATION: the notification feed file is never touched.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { serve } from "../../src/server/server.js";

const AGENT = "pi-stream-test";

function freePort(): number {
  // Scratch range reserved for this work (never the owner's 3700).
  return 41300 + Math.floor(Math.random() * 90);
}

interface Sink {
  socket: WebSocket;
  /** Resolves with the first message (queued or future) that matches. */
  next<T>(predicate: (msg: Record<string, unknown>) => T | null, timeoutMs?: number): Promise<T>;
  /** Every message seen so far, in arrival order. */
  all(): Array<Record<string, unknown>>;
}

/**
 * Connect and start queueing IMMEDIATELY. The server pushes the initial frame
 * window during the handshake, so a listener attached after `await open` can
 * miss it — a race that would make a replay test pass or fail at random.
 */
function connect(url: string): Promise<Sink> {
  const socket = new WebSocket(url);
  const seen: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (msg: Record<string, unknown>) => unknown;
    resolve: (value: unknown) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  socket.on("message", (raw) => {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    seen.push(body);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i];
      const hit = waiter.predicate(body);
      if (hit === null || hit === undefined) continue;
      clearTimeout(waiter.timer);
      waiters.splice(i, 1);
      waiter.resolve(hit);
    }
  });

  return new Promise((resolve, reject) => {
    socket.once("open", () =>
      resolve({
        socket,
        all: () => [...seen],
        next<T2>(
          predicate: (msg: Record<string, unknown>) => T2 | null,
          timeoutMs = 4000,
        ): Promise<T2> {
          // A message that already arrived satisfies the waiter immediately.
          for (const body of seen) {
            const hit = predicate(body);
            if (hit !== null && hit !== undefined) return Promise.resolve(hit);
          }
          return new Promise<T2>((res, rej) => {
            const timer = setTimeout(() => {
              const index = waiters.findIndex((w) => w.timer === timer);
              if (index !== -1) waiters.splice(index, 1);
              rej(new Error("timed out waiting for a frame"));
            }, timeoutMs);
            waiters.push({
              predicate: predicate as (msg: Record<string, unknown>) => unknown,
              resolve: res as (value: unknown) => void,
              reject: rej,
              timer,
            });
          });
        },
      }),
    );
    socket.once("error", reject);
  });
}

describe("/api/stream — local board websockets", () => {
  let tempDir: string;
  let port: number;
  let instance: Awaited<ReturnType<typeof serve>>;
  let agent: WebSocket;
  let agentNext: Sink["next"];
  let base: string;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "stream-e2e-"));
    port = freePort();
    instance = await serve(undefined, { port, open: false, projectDir: tempDir });
    base = `http://127.0.0.1:${port}`;
    const agentSink = await connect(`ws://127.0.0.1:${port}/api/stream/agent`);
    agent = agentSink.socket;
    agentNext = agentSink.next;
  });

  afterEach(async () => {
    try {
      agent.close();
    } catch {
      /* already closed */
    }
    await instance.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function register(): Promise<string> {
    agent.send(
      JSON.stringify({
        t: "hello",
        v: 1,
        token: "tok-agent",
        agent: AGENT,
        harness: "pi",
        pid: 4242,
        capabilities: ["stream", "input"],
      }),
    );
    const registered = await agentNext((m) => (m.t === "registered" ? m : null));
    return String(registered.agentId);
  }

  it("is lazy: nothing is streamed, and no chat exists, until the click", async () => {
    const agentId = await register();
    // The agent is registered and idle. A frame posted now cannot land anywhere,
    // because no chat exists — laziness is a server property, not adapter trust.
    agent.send(
      JSON.stringify({
        t: "frames",
        chatId: "chat_made_up",
        frames: [{ kind: "delta", role: "agent", text: "pre-roll" }],
      }),
    );
    const refusal = await agentNext((m) => (m.t === "error" ? m : null));
    // The refusal IS the proof: a frame cannot land because no chat exists.
    expect(refusal.code).toBe("STREAM_CHAT_UNKNOWN");

    // And the click is what creates one.
    const res = await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { chatId: string; since: number };
    expect(body.chatId).toMatch(/^chat_/);
    expect(body.since).toBe(0);
  });

  it("delivers frames in seq order and carries viewer input to the agent", async () => {
    const agentId = await register();
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string; since: number };

    const viewerSink = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    const viewer = viewerSink.socket;
    const first = await viewerSink.next((m) => (m.t === "frames" ? m : null));
    expect(first.frames).toEqual([]);
    expect(first.open).toBe(true);

    // The adapter prints 50 events; every one must arrive, in order, once.
    for (let i = 1; i <= 50; i += 1) {
      agent.send(
        JSON.stringify({
          t: "frames",
          chatId: opened.chatId,
          frames: [{ kind: "message", role: "agent", text: `line ${i}` }],
        }),
      );
    }
    const seen: number[] = [];
    const texts: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`only saw ${seen.length} frames`)), 6000);
      viewer.on("message", (raw) => {
        const body = JSON.parse(String(raw)) as { t?: string; frames?: Array<Record<string, unknown>> };
        if (body.t !== "frames" || !body.frames) return;
        for (const frame of body.frames) {
          seen.push(Number(frame.seq));
          texts.push(String(frame.text ?? ""));
        }
        if (seen.length >= 50) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    expect(seen).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(texts[0]).toBe("line 1");
    expect(texts[49]).toBe("line 50");

    // Both directions: the human types, the agent's socket receives it.
    const inputArrived = agentNext((m) => (m.t === "input" ? m : null));
    viewer.send(JSON.stringify({ t: "input", text: "run the tests" }));
    const input = await inputArrived;
    expect(input.text).toBe("run the tests");
    expect(typeof input.seq).toBe("number");
    viewer.close();
  });

  it("replays the missed window on ?since= without a gap", async () => {
    const agentId = await register();
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string; since: number };

    const firstSink = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    await firstSink.next((m) => (m.t === "frames" ? m : null));

    // Deterministic ordering: the frames we will "miss" are SENT AFTER the
    // reader is gone, so the close can never race the store write.
    for (let i = 1; i <= 3; i += 1) {
      agent.send(
        JSON.stringify({
          t: "frames",
          chatId: opened.chatId,
          frames: [{ kind: "message", role: "agent", text: `e${i}` }],
        }),
      );
    }
    await firstSink.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      return (m.frames as Array<Record<string, unknown>>).some((f) => Number(f.seq) === 3) ? m : null;
    });
    // A transport drop (not an explicit close): the chat stays open for the
    // grace window, which is exactly when `?since=` is meaningful.
    firstSink.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 150));

    for (let i = 4; i <= 5; i += 1) {
      agent.send(
        JSON.stringify({
          t: "frames",
          chatId: opened.chatId,
          frames: [{ kind: "message", role: "agent", text: `e${i}` }],
        }),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 150));

    // Reconnect from the last seq seen: the replay must start at +1 and be
    // contiguous, which is the whole reason the ring is keyed by seq.
    const secondSink = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=3`,
    );
    const replayed = await secondSink.next((m) =>
      m.t === "frames" && Array.isArray(m.frames) && m.frames.length > 0 ? m : null,
    );
    const seqs = (replayed.frames as Array<Record<string, unknown>>).map((f) => Number(f.seq));
    expect(seqs[0]).toBe(4);
    for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]).toBe(seqs[i - 1] + 1);
    secondSink.socket.close();
  });

  it("ends the chat when the viewer leaves, and the agent is told", async () => {
    const agentId = await register();
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string; since: number };

    const viewerSink2 = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    const viewer = viewerSink2.socket;
    await viewerSink2.next((m) => (m.t === "frames" ? m : null));

    const closed = agentNext((m) => (m.t === "close" ? m : null));
    // The panel's own close gesture — immediate, no grace window.
    viewer.send(JSON.stringify({ t: "close" }));
    const notice = await closed;
    expect(notice.reason).toBe("viewer-gone");
    const viewerSaw = await viewerSink2.next((m) => (m.t === "close" ? m : null));
    expect(viewerSaw.reason).toBe("viewer-gone");

    // A chat that ended is not re-openable: the click mints a NEW chatId.
    const reopened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string; since: number };
    expect(reopened.chatId).not.toBe(opened.chatId);
    expect(reopened.since).toBe(0);
  });

  it("answers a viewer of a chat that a board restart forgot, instead of leaving it frozen", async () => {
    const agentId = await register();
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string; since: number };

    const viewer = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    await viewer.next((m) => (m.t === "frames" ? m : null));

    // Restart the board on the same port: the store is in-memory, so the chat
    // is gone. A reader that re-attaches must be TOLD, not left waiting.
    agent.close();
    await instance.close();
    instance = await serve(undefined, { port, open: false, projectDir: tempDir });
    base = `http://127.0.0.1:${port}`;

    const after = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    const first = await after.next((m) => (m.t === "frames" ? m : null));
    expect(first.open).toBe(false);
    expect(first.frames).toEqual([]);
    const closed = await after.next((m) => (m.t === "close" ? m : null));
    expect(["closed", "agent-gone"]).toContain(String(closed.reason));
    after.socket.close();
    viewer.socket.close();
  });

  it("keeps the notification feed untouched and refuses another agent's chat", async () => {
    const agentId = await register();
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string };

    // Isolation: the feed file does not exist after a whole chat lifecycle,
    // because a stream is not a notification.
    expect(existsSync(join(tempDir, ".vibeflow", "notifications.jsonl"))).toBe(false);

    // A SECOND agent must not be able to append to the first one's chat.
    const intruderSink = await connect(`ws://127.0.0.1:${port}/api/stream/agent`);
    const intruder = intruderSink.socket;
    intruder.send(
      JSON.stringify({
        t: "hello",
        v: 1,
        token: "tok-intruder",
        agent: "pi-intruder",
        harness: "pi",
        pid: 999,
      }),
    );
    await intruderSink.next((m) => (m.t === "registered" ? m : null));
    intruder.send(
      JSON.stringify({
        t: "frames",
        chatId: opened.chatId,
        frames: [{ kind: "delta", role: "agent", text: "not mine" }],
      }),
    );
    const refusal = await intruderSink.next((m) => (m.t === "error" ? m : null));
    expect(refusal.code).toBe("STREAM_FORBIDDEN");
    intruder.close();

    // And the feed is still absent.
    const feedPath = join(tempDir, ".vibeflow", "notifications.jsonl");
    if (existsSync(feedPath)) expect(readFileSync(feedPath, "utf8")).toBe("");
  });
});
