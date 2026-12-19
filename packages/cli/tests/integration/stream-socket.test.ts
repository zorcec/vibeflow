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
import { bootOnFreePort } from "../ports.js";

const AGENT = "pi-stream-test";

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
    // Not a fixed port and not a bare getFreePort(): the probe releases the
    // port before `serve()` binds it, so a sibling file (or a server from the
    // previous lane) can take it in the gap. A NEW port is asked for on every
    // attempt and only EADDRINUSE is retried (ticket o870o58w).
    const booted = await bootOnFreePort((p) =>
      serve(undefined, { port: p, open: false, projectDir: tempDir }),
    );
    port = booted.port;
    instance = booted.value;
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

  it("reconciles attach into the registry and reports working/available/unavailable", async () => {
    const agentId = await register();

    // Attaching guarantees a Team panel row (registry reconciliation).
    const first = (await (await fetch(`${base}/api/v0/agents`)).json()) as {
      agents: Array<{ name: string; live: boolean; status: string }>;
    };
    const row = first.agents.find((a) => a.name === AGENT);
    expect(row).toBeDefined();
    expect(row?.live).toBe(true);
    expect(row?.status).toBe("available");

    // A live turn shows `working`.
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string };
    await agentNext((m) => (m.t === "open" ? m : null));
    agent.send(
      JSON.stringify({
        t: "frames",
        chatId: opened.chatId,
        frames: [{ kind: "status", role: "system", text: "thinking" }],
      }),
    );
    // Wait for the store to apply the frame by polling the route briefly.
    let working: string | undefined;
    for (let i = 0; i < 20 && working !== "working"; i += 1) {
      const body = (await (await fetch(`${base}/api/v0/agents`)).json()) as {
        agents: Array<{ name: string; status: string }>;
      };
      working = body.agents.find((a) => a.name === AGENT)?.status;
      if (working !== "working") await new Promise((r) => setTimeout(r, 25));
    }
    expect(working).toBe("working");

    // Settle ends the turn → available again (pong already answered? no ping yet;
    // closing the socket flips immediately to unavailable while the row stays).
    agent.close();
    let after: { status?: string; live?: boolean } | undefined;
    for (let i = 0; i < 40; i += 1) {
      const body = (await (await fetch(`${base}/api/v0/agents`)).json()) as {
        agents: Array<{ name: string; status: string; live: boolean }>;
      };
      after = body.agents.find((a) => a.name === AGENT);
      if (after?.status === "unavailable") break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(after?.status).toBe("unavailable");
    expect(after?.live).toBe(false);
  });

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

  it("confirms delivery status: sent receipt, harness acks delivered then read, replay preserves it", async () => {
    const agentId = await register();
    const opened = (await (
      await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
    ).json()) as { chatId: string; since: number };

    const viewerSink = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    const viewer = viewerSink.socket;
    await viewerSink.next((m) => (m.t === "frames" ? m : null));

    const inputArrived = agentNext((m) => (m.t === "input" ? m : null));
    viewer.send(
      JSON.stringify({ t: "input", text: "status-receipts", clientId: "client-42" }),
    );
    const input = await inputArrived;
    const lineSeq = Number(input.seq);
    expect(input.clientId).toBe("client-42");

    // The echo carries the stored user line AND the server-generated `sent`
    // receipt in one push — the viewer never guesses the first tick.
    const echoed = await viewerSink.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      const frames = m.frames as Array<Record<string, unknown>>;
      return frames.some((f) => f.kind === "user") ? m : null;
    });
    const echoFrames = echoed.frames as Array<Record<string, unknown>>;
    expect(echoFrames.map((f) => f.kind)).toEqual(["user", "receipt"]);
    expect(echoFrames[0].meta).toEqual({ clientId: "client-42" });
    expect(echoFrames[1].receipt).toEqual({ forSeq: lineSeq, status: "sent" });

    // Harness acks delivered → the viewer is pushed the transition.
    agent.send(
      JSON.stringify({ t: "ack", chatId: opened.chatId, seq: lineSeq, status: "delivered" }),
    );
    const delivered = await viewerSink.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      return (m.frames as Array<Record<string, unknown>>).some(
        (f) => f.kind === "receipt" && (f.receipt as { status?: string })?.status === "delivered",
      )
        ? m
        : null;
    });
    expect(delivered).toBeTruthy();

    agent.send(JSON.stringify({ t: "ack", chatId: opened.chatId, seq: lineSeq, status: "read" }));
    await viewerSink.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      return (m.frames as Array<Record<string, unknown>>).some(
        (f) => f.kind === "receipt" && (f.receipt as { status?: string })?.status === "read",
      )
        ? m
        : null;
    });

    // A fresh viewer (reload) replaying from since=0 sees the line and every
    // receipt in order, so the final tick state is server state, not client state.
    const freshSink = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    const replay = await freshSink.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      return (m.frames as Array<Record<string, unknown>>).length > 0 ? m : null;
    });
    const statuses = (replay.frames as Array<Record<string, unknown>>)
      .filter((f) => f.kind === "receipt")
      .map((f) => (f.receipt as { status?: string }).status);
    expect(statuses).toEqual(["sent", "delivered", "read"]);
    // The agent's extra `ack` never fanned out to a viewer as a transcript row.
    const kinds = (replay.frames as Array<Record<string, unknown>>).map((f) => f.kind);
    expect(kinds).not.toContain("delta");
    freshSink.socket.close();
    viewer.close();
  });

  /**
   * The supervisor steer (ADR-0008 item 7; ticket kr4dkgqumwwfegvmacq2w7tx).
   *
   * These four cases are the LIVE half of the ticket's acceptance: a real
   * socket, a real chat, the real route. The policy half (who is above whom,
   * the input permission) is `tests/unit/agent-steer.test.ts` — it is decided in
   * the CLI, where the registry and the config live, not here.
   */
  describe("POST /api/stream/agents/:agentId/steer", () => {
    const steer = (agentIdOrName: string, text: string): Promise<Response> =>
      fetch(`${base}/api/stream/agents/${agentIdOrName}/steer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, actor: "Orchestrator" }),
      });

    it("refuses STREAM_AGENT_OFFLINE for an agent with no socket — nothing is queued", async () => {
      const agentId = await register();
      agent.close();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const res = await steer(agentId, "drop the nav fix");
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("STREAM_AGENT_OFFLINE");
    });

    it("refuses STREAM_NO_LIVE_TURN while the agent is connected but no human started a session", async () => {
      const agentId = await register();
      const res = await steer(agentId, "drop the nav fix");
      expect(res.status).toBe(409);
      const body = (await res.json()) as { code: string; error: string };
      expect(body.code).toBe("STREAM_NO_LIVE_TURN");
      // The refusal points at the board acts instead of promising a queue.
      expect(body.error).toContain("ticket");
    });

    it("delivers into the running turn and refuses a SECOND steer in the same turn", async () => {
      const agentId = await register();
      const opened = (await (
        await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
      ).json()) as { chatId: string };
      await agentNext((m) => (m.t === "open" ? m : null));

      const first = await steer(agentId, "drop the nav fix, take the login bug");
      expect(first.status).toBe(200);
      const accepted = (await first.json()) as { chatId: string; seq: number; turn: number };
      expect(accepted.chatId).toBe(opened.chatId);
      expect(accepted.turn).toBe(0);

      // The AGENT receives it on the same frame the human path uses — one code
      // path, so a harness needs no second implementation to be steerable.
      const delivered = await agentNext((m) => (m.t === "input" ? m : null));
      expect(delivered.text).toBe("drop the nav fix, take the login bug");
      expect(delivered.seq).toBe(accepted.seq);

      // ONE PER TURN: the second correction is refused, never queued.
      const second = await steer(agentId, "and the header too");
      expect(second.status).toBe(409);
      const refusal = (await second.json()) as { code: string };
      expect(refusal.code).toBe("STEER_ALREADY_THIS_TURN");
    });

    it("allows exactly one more after the worker SETTLES (the turn boundary is the harness's own frame)", async () => {
      const agentId = await register();
      const opened = (await (
        await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
      ).json()) as { chatId: string };
      await agentNext((m) => (m.t === "open" ? m : null));

      expect((await steer(agentId, "first")).status).toBe(200);
      expect((await steer(agentId, "second")).status).toBe(409);

      // `agent_settled` in both shipped harnesses: status/agent/idle.
      agent.send(
        JSON.stringify({
          t: "frames",
          chatId: opened.chatId,
          frames: [{ kind: "status", role: "agent", text: "idle" }],
        }),
      );

      const afterSettle = await steer(agentId, "second try");
      expect(afterSettle.status).toBe(200);
      const body = (await afterSettle.json()) as { turn: number };
      expect(body.turn).toBe(1);
      // The second line really reached the agent (matched by TEXT: the first
      // steer's input frame is still in this sink's history).
      const delivered = await agentNext((m) =>
        m.t === "input" && m.text === "second try" ? m : null,
      );
      expect(delivered.text).toBe("second try");
    });

    it("records the steer as a SYSTEM frame in the transcript, naming the caller", async () => {
      const agentId = await register();
      const opened = (await (
        await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })
      ).json()) as { chatId: string };
      await agentNext((m) => (m.t === "open" ? m : null));
      const viewerSink = await connect(
        `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
      );
      await viewerSink.next((m) => (m.t === "frames" ? m : null));

      await steer(agentId, "take the login bug");
      const pushed = await viewerSink.next(
        (m) =>
          m.t === "frames" &&
          Array.isArray(m.frames) &&
          (m.frames as Array<Record<string, unknown>>).some((f) => f.kind === "system")
            ? m
            : null,
      );
      const frame = (pushed.frames as Array<Record<string, unknown>>).find(
        (f) => f.kind === "system",
      );
      expect(frame?.text).toBe("steer from Orchestrator: take the login bug");
      expect(frame?.meta).toEqual({ steer: true, by: "Orchestrator" });
      viewerSink.socket.close();
    });
  });
});
