/**
 * Playwright/CLI e2e — feature `agents-team.stream-socket-and-replay`:
 * a clicked agent opens one live chat stream on the real board, relays viewer
 * input to the agent, replays missed frames from ?since=, and closes cleanly
 * without writing the notification feed.
 */
import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { bootBoard } from "./boot.js";

interface Sink {
  socket: WebSocket;
  frames: Array<Record<string, unknown>>;
  wait: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>;
}

function connect(url: string): Promise<Sink> {
  const socket = new WebSocket(url);
  const frames: Array<Record<string, unknown>> = [];
  const waiters: Array<{ predicate: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void; timer: NodeJS.Timeout }> = [];
  socket.on("message", (raw) => {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    frames.push(body);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i]!;
      if (!waiter.predicate(body)) continue;
      clearTimeout(waiter.timer);
      waiters.splice(i, 1);
      waiter.resolve(body);
    }
  });
  return new Promise((resolve, reject) => {
    socket.once("open", () =>
      resolve({
        socket,
        frames,
        wait: (predicate, timeoutMs = 8000) => {
          const seen = frames.find(predicate);
          if (seen) return Promise.resolve(seen);
          return new Promise((resolveWait, rejectWait) => {
            const timer = setTimeout(() => rejectWait(new Error(`timed out waiting for frame; saw ${JSON.stringify(frames)}`)), timeoutMs);
            waiters.push({ predicate, resolve: resolveWait, timer });
          });
        },
      }),
    );
    socket.once("error", reject);
  });
}

describe("agent stream socket and replay", () => {
  it("is lazy until the chat opens, replays missed frames from ?since=, relays input and closes without feed writes", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "stream-socket-pw-"));
    const instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    const base = `http://127.0.0.1:${instance.port}`;
    const wsBase = `ws://127.0.0.1:${instance.port}`;
    let agentSocket: WebSocket | null = null;
    let firstViewer: WebSocket | null = null;
    let secondViewer: WebSocket | null = null;
    let closingViewer: WebSocket | null = null;
    try {
      const agent = await connect(`${wsBase}/api/stream/agent`);
      agentSocket = agent.socket;
      agent.socket.send(JSON.stringify({ t: "hello", v: 1, token: "stream-token", agent: "pi-stream-test", harness: "pi", pid: 4242, capabilities: ["stream", "input"] }));
      const registered = await agent.wait((m) => m.t === "registered");
      const agentId = String(registered.agentId);

      agent.socket.send(JSON.stringify({ t: "frames", chatId: "chat_made_up", frames: [{ kind: "message", role: "agent", text: "pre-roll" }] }));
      const lazyRefusal = await agent.wait((m) => m.t === "error");
      expect(lazyRefusal.code).toBe("STREAM_CHAT_UNKNOWN");

      const opened = (await (await fetch(`${base}/api/stream/agents/${agentId}/chats`, { method: "POST" })).json()) as { chatId: string; since: number };
      await agent.wait((m) => m.t === "open");

      const viewer = await connect(`${wsBase}/api/stream/chats/${opened.chatId}?since=0`);
      firstViewer = viewer.socket;
      const initial = await viewer.wait((m) => m.t === "frames");
      expect(initial.frames).toEqual([]);

      const inputArrived = agent.wait((m) => m.t === "input");
      viewer.socket.send(JSON.stringify({ t: "input", text: "look at the header" }));
      const input = await inputArrived;
      expect(input.text).toBe("look at the header");

      for (let i = 1; i <= 3; i += 1) {
        agent.socket.send(JSON.stringify({ t: "frames", chatId: opened.chatId, frames: [{ kind: "message", role: "agent", text: `e${i}` }] }));
      }
      await viewer.wait((m) => m.t === "frames" && Array.isArray(m.frames) && (m.frames as Array<Record<string, unknown>>).some((f) => Number(f.seq) === 3));

      viewer.socket.close();
      await new Promise((resolve) => setTimeout(resolve, 150));
      for (let i = 4; i <= 5; i += 1) {
        agent.socket.send(JSON.stringify({ t: "frames", chatId: opened.chatId, frames: [{ kind: "message", role: "agent", text: `e${i}` }] }));
      }
      await new Promise((resolve) => setTimeout(resolve, 150));

      const replay = await connect(`${wsBase}/api/stream/chats/${opened.chatId}?since=3`);
      secondViewer = replay.socket;
      const missed = await replay.wait((m) => m.t === "frames" && Array.isArray(m.frames) && m.frames.length > 0);
      const seqs = (missed.frames as Array<Record<string, unknown>>).map((f) => Number(f.seq));
      expect(seqs[0]).toBe(4);
      for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]).toBe(seqs[i - 1]! + 1);

      const closing = await connect(`${wsBase}/api/stream/chats/${opened.chatId}?since=0`);
      closingViewer = closing.socket;
      await closing.wait((m) => m.t === "frames");
      const closedNotice = agent.wait((m) => m.t === "close");
      closing.socket.send(JSON.stringify({ t: "close" }));
      expect((await closedNotice).reason).toBe("viewer-gone");

      expect(existsSync(join(tempDir, ".vibeflow", "notifications.jsonl"))).toBe(false);
    } finally {
      agentSocket?.close();
      firstViewer?.close();
      secondViewer?.close();
      closingViewer?.close();
      await instance.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  }, 60_000);
});
