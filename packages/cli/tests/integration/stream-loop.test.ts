/**
 * The adapter leg, end to end (child 6): a scratch board, the SHIPPED adapter,
 * a real websocket and a scripted `pi` on PATH. Real store, real sockets, real
 * child process — only the model is fake.
 *
 * This file exists because the manual run proved the loop but nothing kept it
 * true: idle → click → session → frames → typing reaches pi → close kills the
 * session → the notification feed stays empty.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn as nodeSpawn } from "node:child_process";
import { WebSocket } from "ws";
import { serve } from "../../src/server/server.js";
import { createStreamAdapter } from "../../src/core/agents/stream-adapter.js";
import { isolatedCliEnv } from "../e2e/spawn-isolated.js";
import { bootOnFreePort } from "../ports.js";

const STUB = `#!/usr/bin/env bash
# Scripted "pi --mode rpc": strict JSONL out, one ack per command in, no model.
# The JSON sits inside SINGLE quotes so bash passes the double quotes through
# verbatim (escaping them printed invalid JSON — measured).
echo '{"type":"agent_start"}'
echo '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"stub ready"}}'
echo '{"type":"tool_execution_start","toolCallId":"c1","toolName":"bash","args":{"command":"ls"}}'
echo '{"type":"tool_execution_end","toolCallId":"c1","toolName":"bash","result":{},"isError":false}'
echo '{"type":"agent_settled"}'
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":"\\([^"]*\\)".*/\\1/p')
  case "$line" in
    *reject-this-line*)
      echo "{\\"type\\":\\"response\\",\\"id\\":\\"$id\\",\\"command\\":\\"prompt\\",\\"success\\":false,\\"error\\":\\"Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message.\\"}"
      ;;
    *)
      echo "{\\"type\\":\\"response\\",\\"id\\":\\"$id\\",\\"command\\":\\"prompt\\",\\"success\\":true}"
      echo '{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"ack"}}'
      ;;
  esac
done
`;

interface Sink {
  socket: WebSocket;
  frames: Array<Record<string, unknown>>;
  next<T>(predicate: (m: Record<string, unknown>) => T | null, timeoutMs?: number): Promise<T>;
}

async function connect(url: string): Promise<Sink> {
  const socket = new WebSocket(url);
  const seen: Array<Record<string, unknown>> = [];
  const frames: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (m: Record<string, unknown>) => unknown;
    resolve: (v: unknown) => void;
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
    if (body.t === "frames" && Array.isArray(body.frames)) {
      frames.push(...(body.frames as Array<Record<string, unknown>>));
    }
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const hit = waiters[i].predicate(body);
      if (hit === null || hit === undefined) continue;
      clearTimeout(waiters[i].timer);
      waiters.splice(i, 1)[0].resolve(hit);
    }
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  return {
    socket,
    frames,
    next<T>(predicate: (m: Record<string, unknown>) => T | null, timeoutMs = 5000): Promise<T> {
      for (const m of seen) {
        const hit = predicate(m);
        if (hit !== null && hit !== undefined) return Promise.resolve(hit);
      }
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timed out waiting for a frame")), timeoutMs);
        waiters.push({
          predicate: predicate as (m: Record<string, unknown>) => unknown,
          resolve: resolve as (v: unknown) => void,
          timer,
        });
      });
    },
  };
}

describe("streaming chat — the shipped adapter against a real board", () => {
  let dir: string;
  let binDir: string;
  let port: number;
  let instance: Awaited<ReturnType<typeof serve>>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "stream-loop-"));
    binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const stub = join(binDir, "pi");
    writeFileSync(stub, STUB, "utf8");
    chmodSync(stub, 0o755);
    // No fixed port, and no bare getFreePort() either: the probe releases the
    // port before `serve()` binds it, so a sibling integration file (or a
    // server still shutting down in another lane) can take it in the gap and
    // make this file throw EADDRINUSE in `beforeEach` (ticket o870o58w).
    // `bootOnFreePort` asks for a NEW port on every attempt and retries only
    // that collision.
    const booted = await bootOnFreePort((p) =>
      serve(undefined, { port: p, open: false, projectDir: dir }),
    );
    port = booted.port;
    instance = booted.value;
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is idle until clicked, streams, carries input, and dies with the chat", async () => {
    const spawns: number[] = [];
    const adapter = createStreamAdapter({
      url: `ws://127.0.0.1:${port}/api/stream/agent`,
      token: "e2e-token",
      agent: "pi-e2e",
      pid: process.pid,
      env: isolatedCliEnv({
        home: dir,
        cwd: dir,
        env: { PATH: `${binDir}:/usr/bin:/bin` },
      }),
      spawn: ((cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv }) => {
        const child = nodeSpawn(cmd, args, opts);
        spawns.push(child.pid ?? 0);
        return child;
      }) as never,
      heartbeatMs: 60_000,
      log: () => {},
    });

    await adapter.start();
    // LAZY: no child, no frame, nothing posted before a human clicks.
    expect(spawns).toHaveLength(0);
    expect(adapter.sessionRunning()).toBe(false);
    expect(adapter.framesSent()).toBe(0);

    const clickedAt = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/api/stream/agents/pi-e2e/chats`, {
      method: "POST",
    });
    const opened = (await res.json()) as { chatId: string; since: number };
    expect(res.status).toBe(200);

    const viewer = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    await viewer.next(
      (m) => (m.t === "frames" && Array.isArray(m.frames) && m.frames.length > 0 ? m : null),
      8000,
    );
    expect(Date.now() - clickedAt).toBeLessThan(5000);
    expect(spawns.length).toBeGreaterThan(0);

    // The whole stub script lands, mapped onto the closed frame set.
    await viewer.next((m) => {
      const kinds = viewer.frames.map((f) => f.kind);
      return kinds.includes("tool") && kinds.includes("status") ? m : null;
    }, 20000);
    expect(viewer.frames.map((f) => f.kind)).toEqual(
      expect.arrayContaining(["delta", "tool", "status"]),
    );

    // BOTH WAYS: typing reaches pi, whose answer returns as frames.
    // No "ack" can exist before this: the stub emits it only per stdin line.
    expect(viewer.frames.some((f) => f.text === "ack")).toBe(false);
    viewer.socket.send(JSON.stringify({ t: "input", text: "hello pi" }));
    await viewer.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      return (m.frames as Array<Record<string, unknown>>).some((f) => String(f.text ?? "") === "ack")
        ? m
        : null;
    }, 20000);

    // CLOSE kills the session.
    viewer.socket.send(JSON.stringify({ t: "close" }));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(adapter.sessionRunning()).toBe(false);

    // ISOLATION: a whole conversation produced no notification event.
    const feed = (await (await fetch(`http://127.0.0.1:${port}/api/notifications`)).json()) as {
      notifications?: unknown[];
    };
    expect(feed.notifications ?? []).toHaveLength(0);
    expect(existsSync(join(dir, ".vibeflow", "notifications.jsonl"))).toBe(false);
    adapter.stop();
  }, 90_000);

  it("surfaces a mid-turn pi refusal to the viewer and never mints a delivered receipt", async () => {
    const adapter = createStreamAdapter({
      url: `ws://127.0.0.1:${port}/api/stream/agent`,
      token: "e2e-token",
      agent: "pi-e2e-refusal",
      pid: process.pid,
      env: isolatedCliEnv({
        home: dir,
        cwd: dir,
        env: { PATH: `${binDir}:/usr/bin:/bin` },
      }),
      spawn: ((cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv }) =>
        nodeSpawn(cmd, args, opts)) as never,
      heartbeatMs: 60_000,
      log: () => {},
    });
    await adapter.start();
    const res = await fetch(`http://127.0.0.1:${port}/api/stream/agents/pi-e2e-refusal/chats`, {
      method: "POST",
    });
    const opened = (await res.json()) as { chatId: string };
    expect(res.status).toBe(200);
    const viewer = await connect(
      `ws://127.0.0.1:${port}/api/stream/chats/${opened.chatId}?since=0`,
    );
    await viewer.next(
      (m) => (m.t === "frames" && Array.isArray(m.frames) && m.frames.length > 0 ? m : null),
      8000,
    );

    viewer.socket.send(JSON.stringify({ t: "input", text: "reject-this-line" }));
    await viewer.next((m) => {
      if (m.t !== "frames" || !Array.isArray(m.frames)) return null;
      return (m.frames as Array<Record<string, unknown>>).some(
        (f) => f.kind === "system" && String(f.text ?? "").includes("message not delivered"),
      )
        ? m
        : null;
    }, 15000);
    // Honest receipts: the line stays at `sent` — never delivered, never read.
    const statuses = viewer.frames
      .filter((f) => f.kind === "receipt")
      .map((f) => (f.receipt as { status?: string }).status);
    expect(statuses).toEqual(["sent"]);
    const refusal = viewer.frames.find(
      (f) => f.kind === "system" && String(f.text ?? "").includes("message not delivered"),
    );
    expect(String(refusal?.text)).toContain("Agent is already processing");

    viewer.socket.send(JSON.stringify({ t: "close" }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    adapter.stop();
  }, 60_000);

  it("re-clicking the same agent reuses the live chat", async () => {
    const adapter = createStreamAdapter({
      url: `ws://127.0.0.1:${port}/api/stream/agent`,
      token: "e2e-token",
      agent: "pi-e2e-2",
      pid: process.pid,
      env: isolatedCliEnv({
        home: dir,
        cwd: dir,
        env: { PATH: `${binDir}:/usr/bin:/bin` },
      }),
      spawn: ((cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv }) =>
        nodeSpawn(cmd, args, opts)) as never,
      heartbeatMs: 60_000,
      log: () => {},
    });
    await adapter.start();
    const first = (await (
      await fetch(`http://127.0.0.1:${port}/api/stream/agents/pi-e2e-2/chats`, { method: "POST" })
    ).json()) as { chatId: string };
    const second = (await (
      await fetch(`http://127.0.0.1:${port}/api/stream/agents/pi-e2e-2/chats`, { method: "POST" })
    ).json()) as { chatId: string };
    expect(second.chatId).toBe(first.chatId);
    adapter.stop();
  }, 20_000);

  it("refuses a click for an agent that never attached", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/stream/agents/ghost/chats`, {
      method: "POST",
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code?: string }).code).toBe("STREAM_AGENT_UNKNOWN");
  });
});
