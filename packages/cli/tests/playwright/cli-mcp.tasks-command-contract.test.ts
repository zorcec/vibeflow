/**
 * Playwright/CLI e2e — feature `cli-mcp.tasks-command-contract`:
 * task commands emit one pure JSON document, dry-run previews leave the store
 * untouched, and workflow gates/refusals use stable exit and refusal codes.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli } from "../e2e/mcp-helpers.js";

describe("tasks command contract", () => {
  it("keeps JSON output pure, previews dry-run edits and returns coded refusals", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "tasks-contract-"));
    const home = mkdtempSync(join(tmpdir(), "tasks-contract-home-"));
    try {
      const added = await spawnCli(["tasks", "--add", "--title", "Command contract", "--json"], { cwd: projectDir, home });
      expect(added.code, added.stderr).toBe(0);
      const addedDoc = JSON.parse(added.stdout) as { ok: boolean; task: { id: string; status: string }; success?: unknown };
      expect(addedDoc.ok).toBe(true);
      expect(addedDoc.success).toBeUndefined();
      expect(added.stdout.trim().split("\n").filter((line) => line.trim().startsWith("{"))).toHaveLength(1);
      expect(added.stderr).toBe("");
      const taskId = addedDoc.task.id;

      const preview = await spawnCli(["tasks", "--edit", taskId, "--set-status", "in-progress", "--dry-run", "--json"], { cwd: projectDir, home });
      expect(preview.code, preview.stderr).toBe(0);
      const previewDoc = JSON.parse(preview.stdout) as { ok: boolean; dryRun: boolean; updates: Record<string, string> };
      expect(previewDoc).toMatchObject({ ok: true, dryRun: true, updates: { status: "in-progress" } });
      const before = JSON.parse((await spawnCli(["tasks", "--get", taskId, "--json"], { cwd: projectDir, home })).stdout) as { task: { status: string } };
      expect(before.task.status).toBe("todo");

      const reviewGate = await spawnCli(["tasks", "--edit", taskId, "--set-status", "review", "--json"], { cwd: projectDir, home });
      expect(reviewGate.code).toBe(2);
      expect(reviewGate.stdout.trim()).toBe("");
      const gateEnvelope = JSON.parse(reviewGate.stderr) as { ok: boolean; error: { code: string } };
      expect(gateEnvelope).toMatchObject({ ok: false, error: { code: "REVIEW_COMMENT_REQUIRED" } });

      const missing = await spawnCli(["tasks", "--get", "deadbeef", "--json"], { cwd: projectDir, home });
      expect(missing.code).toBe(3);
      expect(missing.stdout.trim()).toBe("");
      expect(JSON.parse(missing.stderr)).toMatchObject({ ok: false, error: { code: "TASK_NOT_FOUND" } });
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
