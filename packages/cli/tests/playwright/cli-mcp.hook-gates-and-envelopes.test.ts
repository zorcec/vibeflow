/**
 * Playwright/CLI e2e — feature `cli-mcp.hook-gates-and-envelopes`:
 * project TypeScript hooks gate a task command (allow/deny with one JSON
 * envelope) and an MCP tool (before deny, after instructions on success).
 */
import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli, bootMcpServer, newClient, initialize, callTool, assertJsonTextContent, seedGitUser, ensureTaskDirs } from "../e2e/mcp-helpers.js";

const HOOK_ENV = { VIBEFLOW_HOOKS: "1", VIBEFLOW_TRUST_HOOKS: "1" };

describe("hook gates and envelopes", () => {
  it("each hook phase answers its surface with its refusal code or envelope instructions", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "hook-gates-"));
    const home = mkdtempSync(join(tmpdir(), "hook-gates-home-"));
    const prev = { hooks: process.env.VIBEFLOW_HOOKS, trust: process.env.VIBEFLOW_TRUST_HOOKS };
    let mcp: Awaited<ReturnType<typeof bootMcpServer>> | null = null;
    try {
      seedGitUser(projectDir);
      ensureTaskDirs(projectDir);
      const hookDir = join(projectDir, ".vibeflow-hooks");
      mkdirSync(hookDir, { recursive: true });
      const writeHook = (file: string, body: string) => writeFileSync(join(hookDir, file), body, "utf8");

      writeHook(
        "tasks.before.hook.ts",
        "export default async (): Promise<{ allow: true }> => ({ allow: true });\n",
      );
      writeHook(
        "tasks.after.hook.ts",
        'export default async (env: { activity?: string }): Promise<{ instructions: string }> => ({ instructions: `hook saw ${env.activity}` });\n',
      );
      const added = await spawnCli(["tasks", "--add", "--title", "Hook gated task", "--json"], { cwd: projectDir, home, env: HOOK_ENV });
      expect(added.code, added.stderr).toBe(0);
      const taskId = (JSON.parse(added.stdout) as { task: { id: string } }).task.id;

      const allowed = await spawnCli(["tasks", "--edit", taskId, "--set-status", "in-progress", "--json"], { cwd: projectDir, home, env: HOOK_ENV });
      expect(allowed.code, allowed.stderr).toBe(0);
      const payload = JSON.parse(allowed.stdout) as { ok: boolean; instructions?: string[] };
      expect(payload.ok).toBe(true);
      expect(payload.instructions).toContain("hook saw task.update");
      expect(allowed.stdout.trim().split("\n").filter((l) => l.trim().startsWith("{")).length).toBe(1);

      writeHook(
        "tasks.before.hook.ts",
        'export default async (): Promise<{ allow: false; reason: string }> => ({ allow: false, reason: "ts hook says no" });\n',
      );
      const denied = await spawnCli(["tasks", "--edit", taskId, "--comment", "blocked", "--json"], { cwd: projectDir, home, env: HOOK_ENV });
      expect(denied.code).not.toBe(0);
      expect(denied.stdout.trim()).toBe("");
      expect(denied.stderr).toContain("HOOK_BEFORE_DENIED");
      expect(denied.stderr).toContain("ts hook says no");
      const status = JSON.parse((await spawnCli(["tasks", "--get", taskId, "--json"], { cwd: projectDir, home, env: HOOK_ENV })).stdout) as { task: { status: string } };
      expect(status.task.status).toBe("in-progress");

      process.env.VIBEFLOW_HOOKS = "1";
      process.env.VIBEFLOW_TRUST_HOOKS = "1";
      mcp = await bootMcpServer(projectDir);
      const client = newClient(mcp.mcpUrl);
      await initialize(client);

      writeHook("create_task.before.mjs", `process.stdin.resume();process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({allow:false,reason:"mcp says no"}))});`);
      const mcpDenied = await assertJsonTextContent(await callTool(client, "create_task", { title: "blocked" }));
      expect(mcpDenied).toMatchObject({ ok: false, error: { code: "HOOK_BEFORE_DENIED" } });

      writeHook("create_task.before.mjs", `process.stdin.resume();process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({allow:true}))});`);
      writeHook("create_task.after.mjs", `process.stdin.resume();process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({instructions:"create-note"}))});`);
      const mcpCreated = await assertJsonTextContent(await callTool(client, "create_task", { title: "mcp hook task" }));
      expect(typeof mcpCreated.id).toBe("string");
      expect(mcpCreated.instructions).toContain("create-note");
    } finally {
      if (prev.hooks === undefined) delete process.env.VIBEFLOW_HOOKS;
      else process.env.VIBEFLOW_HOOKS = prev.hooks;
      if (prev.trust === undefined) delete process.env.VIBEFLOW_TRUST_HOOKS;
      else process.env.VIBEFLOW_TRUST_HOOKS = prev.trust;
      if (mcp) await mcp.cleanup();
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 90_000);
});
