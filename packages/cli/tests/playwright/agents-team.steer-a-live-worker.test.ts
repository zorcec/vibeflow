/**
 * Playwright/CLI e2e — feature `agents-team.steer-a-live-worker`:
 * an orchestrator steers a live worker's running turn through the real MCP
 * tool + local board socket, while upward and repeat steers are refused.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import {
  bootMcpServer,
  newClient,
  initialize,
  callTool,
  assertJsonTextContent,
} from "../e2e/mcp-helpers.js";
import { addAgent } from "../../src/core/agents/registry.js";

function connect(url: string): Promise<{ socket: WebSocket; frames: Array<Record<string, unknown>>; wait: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>> }> {
  const socket = new WebSocket(url);
  const frames: Array<Record<string, unknown>> = [];
  const waiters: Array<{ predicate: (msg: Record<string, unknown>) => boolean; resolve: (msg: Record<string, unknown>) => void; timer: NodeJS.Timeout }> = [];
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
          const existing = frames.find(predicate);
          if (existing) return Promise.resolve(existing);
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

describe("steer a live worker", () => {
  it("delivers one orchestration steer into the running turn, refuses upward steers and rejects a repeat", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "steer-live-"));
    const prevActor = process.env.VIBEFLOW_ACTOR;
    let env: Awaited<ReturnType<typeof bootMcpServer>> | null = null;
    let socket: WebSocket | null = null;
    try {
      mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
      writeFileSync(join(projectDir, ".vibeflow", "config.json"), JSON.stringify({ port: 3700, stream: { input: "on" } }, null, 2));
      addAgent(projectDir, { name: "Orch", role: "orchestrator" });
      addAgent(projectDir, { name: "Ada", role: "worker" });

      env = await bootMcpServer(projectDir);
      const client = newClient(env.mcpUrl);
      await initialize(client);

      const wsUrl = new URL(env.mcpUrl);
      const sink = await connect(`ws://${wsUrl.host}/api/stream/agent`);
      socket = sink.socket;
      socket.send(JSON.stringify({ t: "hello", v: 1, token: "steer-token", agent: "Ada", harness: "pi", pid: process.pid, capabilities: ["stream", "input"] }));
      const registered = await sink.wait((m) => m.t === "registered");
      const liveAgentId = String(registered.agentId);

      const opened = (await (await fetch(`${env.baseUrl}/api/stream/agents/${liveAgentId}/chats`, { method: "POST" })).json()) as { chatId: string };
      await sink.wait((m) => m.t === "open");

      process.env.VIBEFLOW_ACTOR = "Orch";
      const delivered = await assertJsonTextContent(
        await callTool(client, "steer_agent", { agent: "Ada", text: "drop the nav fix, take the login bug" }),
      );
      expect(delivered).toMatchObject({ delivered: true, caller: "Orch", agent: "Ada", chatId: opened.chatId, turn: 0 });
      const inputFrame = await sink.wait((m) => m.t === "input");
      expect(inputFrame.text).toBe("drop the nav fix, take the login bug");

      const repeat = await assertJsonTextContent(
        await callTool(client, "steer_agent", { agent: "Ada", text: "and the header too" }),
      );
      expect(repeat).toMatchObject({ ok: false, error: { code: "STEER_ALREADY_THIS_TURN" } });

      process.env.VIBEFLOW_ACTOR = "Ada";
      const upward = await assertJsonTextContent(
        await callTool(client, "steer_agent", { agent: "Orch", text: "you should do this" }),
      );
      expect(upward).toMatchObject({ ok: false, error: { code: "STEER_NOT_DOWNWARD" } });
    } finally {
      if (prevActor === undefined) delete process.env.VIBEFLOW_ACTOR;
      else process.env.VIBEFLOW_ACTOR = prevActor;
      socket?.close();
      if (env) await env.cleanup();
      rmSync(projectDir, { recursive: true, force: true });
    }
  }, 60_000);
});
