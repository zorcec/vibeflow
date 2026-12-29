/**
 * Steering a live worker — feature agents-team.steer-a-live-worker.
 *
 * The policy (downward only, input permission, one steer per turn) and the
 * relay are driven together against a REAL served board and a REAL agent
 * socket: the orchestrator's line lands on the worker's socket in its running
 * chat; an upward steer is refused by name and delivers nothing; a second steer
 * in the same turn is refused (never queued); and a steer aimed at a target
 * with no live socket answers with the board acts instead of a silent drop.
 *
 * Hermetic: scratch project, ephemeral board port, real WebSocket client and
 * the real `steerAgentCall` over HTTP.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { WebSocket } from "ws";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { steerAgentCall } from "../../src/core/agents/steer.js";

interface Sink {
  socket: WebSocket;
  frames: Array<Record<string, unknown>>;
  next<T>(
    predicate: (msg: Record<string, unknown>) => T | null,
    timeoutMs?: number,
  ): Promise<T>;
  hello(body: Record<string, unknown>): void;
  close(): void;
}

function connect(url: string): Promise<Sink> {
  const socket = new WebSocket(url);
  const frames: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (msg: Record<string, unknown>) => unknown;
    resolve: (value: unknown) => void;
    timer: NodeJS.Timeout;
  }> = [];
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
        frames,
        hello: (body) => socket.send(JSON.stringify({ t: "hello", v: 1, ...body })),
        close: () => {
          try {
            socket.close();
          } catch {
            /* already gone */
          }
        },
        next<T2>(
          predicate: (msg: Record<string, unknown>) => T2 | null,
          timeoutMs = 6000,
        ): Promise<T2> {
          for (const body of frames) {
            const hit = predicate(body);
            if (hit !== null && hit !== undefined) return Promise.resolve(hit);
          }
          return new Promise<T2>((res, rej) => {
            const timer = setTimeout(() => {
              const index = waiters.findIndex((w) => w.timer === timer);
              if (index !== -1) waiters.splice(index, 1);
              rej(new Error(`timed out waiting for a frame; saw ${JSON.stringify(frames)}`));
            }, timeoutMs);
            waiters.push({
              predicate: predicate as (msg: Record<string, unknown>) => unknown,
              resolve: res as (value: unknown) => void,
              timer,
            });
          });
        },
      }),
    );
    socket.once("error", reject);
  });
}

describe("steering a live worker", () => {
  let tempDir: string;
  let instance: BootedBoard;
  let worker: Sink | null = null;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "steer-live-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by steer-a-live-worker.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Carl", role: "orchestrator" });
    addAgent(tempDir, { name: "Bilbo", role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    // The CLI's steer policy reads the project's config: port for the relay,
    // stream.input on for the same input permission the human chat needs.
    writeConfig(tempDir, {
      ...readConfig(tempDir),
      port: instance.port,
      stream: { extension: true, input: "on" },
    });
  }, 60_000);

  afterAll(async () => {
    worker?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[agents-team.steer-a-live-worker] delivers one steer, refuses upward and repeat steers, and degrades to board acts when offline", async () => {
    const base = `http://localhost:${instance.port}`;
    worker = await connect(`ws://localhost:${instance.port}/api/stream/agent`);
    worker.hello({
      token: "tok-agent",
      agent: "Bilbo",
      harness: "pi",
      pid: 4242,
      capabilities: ["stream", "input"],
    });
    await worker.next((m) => (m.t === "registered" ? m : null));

    // Start a running turn for the worker (the chat the steer lands in).
    const opened = (await (
      await fetch(`${base}/api/stream/agents/Bilbo/chats`, { method: "POST" })
    ).json()) as { chatId: string };
    const open = await worker.next((m) => (m.t === "open" ? m : null));
    expect(open.chatId).toBe(opened.chatId);

    // 1. Downward steer from the orchestrator lands verbatim in the chat.
    const delivered = await steerAgentCall({
      projectDir: tempDir,
      caller: "Carl",
      agent: "Bilbo",
      text: "drop the nav fix, take the login bug",
    });
    expect(delivered.ok).toBe(true);
    if (!delivered.ok) throw new Error("steer refused unexpectedly");
    expect(delivered.delivered).toBe(true);
    if (!delivered.delivered) throw new Error("steer was not delivered");
    expect(delivered.chatId).toBe(opened.chatId);
    const input = await worker.next((m) =>
      m.t === "input" && m.text === "drop the nav fix, take the login bug" ? m : null,
    );
    expect(input.text).toBe("drop the nav fix, take the login bug");
    expect(input.seq).toBe(delivered.seq);

    // 2. Upward steer (worker → orchestrator) is refused by name; nothing lands.
    const upward = await steerAgentCall({
      projectDir: tempDir,
      caller: "Bilbo",
      agent: "Carl",
      text: "stop what you are doing",
    });
    expect(upward.ok).toBe(false);
    if (upward.ok) throw new Error("upward steer was accepted");
    expect(upward.error.code).toBe("STEER_NOT_DOWNWARD");
    expect(upward.error.message).toContain("never goes up");
    expect(worker.frames.filter((m) => m.t === "input")).toHaveLength(1);

    // 3. A second steer in the same turn is refused, not queued.
    const second = await steerAgentCall({
      projectDir: tempDir,
      caller: "Carl",
      agent: "Bilbo",
      text: "and the header too",
    });
    expect(second.ok).toBe(false);
    if (second.ok) throw new Error("second steer was accepted");
    expect(second.error.code).toBe("STEER_ALREADY_THIS_TURN");
    expect(worker.frames.filter((m) => m.t === "input")).toHaveLength(1);

    // 4. A target with no live socket answers with the board acts, not silence.
    worker.close();
    worker = null;
    const deadline = Date.now() + 6000;
    for (;;) {
      const res = await fetch(`${base}/api/v0/agents`);
      const body = (await res.json()) as {
        agents: Array<{ name: string; live: boolean }>;
      };
      const row = body.agents.find((agent) => agent.name === "Bilbo");
      if (row === undefined || row.live === false) break;
      if (Date.now() > deadline) throw new Error("Bilbo never went offline");
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    const offline = await steerAgentCall({
      projectDir: tempDir,
      caller: "Carl",
      agent: "Bilbo",
      text: "try again later",
    });
    expect(offline.ok).toBe(true);
    if (!offline.ok) throw new Error("offline steer should degrade, not fail");
    expect(offline.delivered).toBe(false);
    if (offline.delivered) throw new Error("offline steer claimed delivery");
    expect(offline.boardActs.reason).toBe("no-live-socket");
    expect(offline.boardActs.acts.join(" ")).toContain("delegate_task");
    expect(offline.boardActs.acts.join(" ")).toContain("update_task");
  }, 60_000);
});
