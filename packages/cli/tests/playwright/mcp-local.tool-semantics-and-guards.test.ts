/**
 * Playwright/CLI e2e — feature `mcp-local.tool-semantics-and-guards`:
 * MCP task tools refuse missing tasks before writing, merge links without
 * clobbering, honour dry-run previews and return structured errors.
 */
import { describe, it, expect } from "vitest";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootMcpServer, newClient, initialize, callTool, assertJsonTextContent, seedGitUser, ensureTaskDirs } from "../e2e/mcp-helpers.js";

function diskTaskPath(projectDir: string, taskId: string): string {
  const tasksDir = join(projectDir, ".vibeflow", "tasks");
  const direct = join(tasksDir, `${taskId}.json`);
  if (existsSync(direct)) return direct;
  const found = globSync(join(tasksDir, "*", `${taskId}.json`))[0];
  if (!found) throw new Error(`task ${taskId} not on disk`);
  return found;
}

describe("local MCP tool semantics and guards", () => {
  it("refuses missing tasks before writing, merges links, previews dry-runs and returns structured errors", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "mcp-semantics-"));
    seedGitUser(projectDir);
    ensureTaskDirs(projectDir);
    const env = await bootMcpServer(projectDir);
    try {
      const client = newClient(env.mcpUrl);
      await initialize(client);
      const call = async (name: string, args: Record<string, unknown>) => assertJsonTextContent(await callTool(client, name, args));

      const beforeFiles = globSync(join(projectDir, ".vibeflow", "tasks", "**", "*"));
      const missing = await call("update_task", { id: "ffffffffffffffffffffffffffff01", title: "ghost" });
      expect(missing).toMatchObject({ ok: false, error: { code: "TASK_NOT_FOUND" } });
      expect(missing.error.suggestion).toBeTruthy();
      expect(globSync(join(projectDir, ".vibeflow", "tasks", "**", "*"))).toEqual(beforeFiles);

      const root = await call("create_task", { title: "Root task", status: "todo" });
      const parent = await call("create_task", { title: "Parent", status: "todo" });
      const child = await call("create_task", { title: "Child", status: "todo", parent: parent.id });
      const other = await call("create_task", { title: "Other", status: "todo" });
      const linked = await call("update_task", {
        id: child.id,
        addLinks: [{ taskId: other.id, type: "blocks" }],
      });
      expect(linked.links).toEqual(
        expect.arrayContaining([
          { taskId: parent.id, type: "parent" },
          { taskId: other.id, type: "blocks" },
        ]),
      );
      expect(linked.links).toHaveLength(2);
      const disk = JSON.parse(readFileSync(diskTaskPath(projectDir, child.id), "utf8")) as { links: Array<{ taskId: string; type: string }> };
      expect(disk.links).toHaveLength(2);

      const preview = await call("claim_next_task", { dryRun: true });
      expect(preview.status).toBe("todo");
      const afterPreview = await call("get_task", { id: root.id });
      expect(afterPreview.status).toBe("todo");

      const missingGet = await call("get_task", { id: "ffffffffffffffffffffffffffff02" });
      expect(missingGet).toMatchObject({ ok: false, error: { code: "TASK_NOT_FOUND" } });
    } finally {
      await env.cleanup();
    }
  }, 60_000);
});
