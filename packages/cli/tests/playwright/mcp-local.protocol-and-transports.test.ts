/**
 * Playwright/CLI e2e — feature `mcp-local.protocol-and-transports`:
 * local MCP speaks clean stdio JSON-RPC and exits on EOF, resolves the project
 * root, and manages HTTP sessions, preflight and the kanban guide tool.
 */
import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { bootMcpServer, newClient, initialize, listTools, callTool, assertJsonTextContent } from "../e2e/mcp-helpers.js";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";

function spawnStdio(args: string[], input: object[], env: NodeJS.ProcessEnv) {
  return new Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean }>((resolveDone) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], { cwd: env.HOME, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, 15_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveDone({ stdout, stderr, code, timedOut });
    });
    for (const message of input) child.stdin.write(`${JSON.stringify(message)}\n`);
    child.stdin.end();
  });
}

describe("local MCP protocol and transports", () => {
  it("spawns a clean stdio server and manages HTTP session lifecycle with preflight and kanban tools", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "mcp-protocol-proj-"));
    const home = mkdtempSync(join(tmpdir(), "mcp-protocol-home-"));
    let env: Awaited<ReturnType<typeof bootMcpServer>> | null = null;
    try {
      mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
      const frames = await spawnStdio(
        ["mcp", "--project", projectDir],
        [
          { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "protocol-e2e", version: "0" } } },
          { jsonrpc: "2.0", method: "notifications/initialized" },
          { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
          { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_project", arguments: {} } },
        ],
        isolatedCliEnv({ home, cwd: home }),
      );
      expect(frames.timedOut, "stdio server exits on EOF").toBe(false);
      expect(frames.code).toBe(0);
      const lines = frames.stdout.split("\n").filter((line) => line.trim() !== "");
      expect(lines).toHaveLength(3);
      const parsed = lines.map((line) => JSON.parse(line) as { jsonrpc: string; id: number; result?: Record<string, unknown> });
      expect(parsed.every((frame) => frame.jsonrpc === "2.0")).toBe(true);
      const init = parsed.find((frame) => frame.id === 1)!;
      expect(String(init.result!.instructions)).toContain(`Project root: ${resolve(projectDir)}`);
      const tools = (parsed.find((frame) => frame.id === 2)!.result!.tools as Array<{ name: string }>).map((tool) => tool.name);
      expect(tools).toHaveLength(18);
      const projectCall = parsed.find((frame) => frame.id === 3)!;
      const projectPayload = JSON.parse((projectCall.result!.content as Array<{ text: string }>)[0]!.text) as { root: string };
      expect(projectPayload.root).toBe(resolve(projectDir));
      expect(frames.stderr).toContain(`Project root: ${projectDir}`);

      env = await bootMcpServer(projectDir);
      const client = newClient(env.mcpUrl);
      const initialized = await initialize(client);
      expect(initialized.status).toBe(200);
      const listed = await listTools(client);
      expect(listed.status).toBe(200);
      expect((await listed.json()).result.tools).toHaveLength(18);

      const preflight = await fetch(env.mcpUrl, { method: "OPTIONS" });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");

      const guide = await assertJsonTextContent(await callTool(client, "get_integration_guide", {}));
      expect(guide.serverRunning).toBe(false);
      expect(String(guide.instructions)).toContain("start_kanban");

      const sessionId = client.sessionId!;
      const deleted = await fetch(env.mcpUrl, { method: "DELETE", headers: { "mcp-session-id": sessionId } });
      expect(deleted.status).toBe(200);
      const afterDelete = await fetch(env.mcpUrl, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-session-id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
      });
      expect(afterDelete.status).toBe(404);
      expect(await afterDelete.json()).toMatchObject({ error: "Session not found" });
    } finally {
      if (env) await env.cleanup();
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
