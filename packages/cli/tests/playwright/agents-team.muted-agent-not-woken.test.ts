/**
 * Playwright/CLI e2e — feature `agents-team.muted-agent-not-woken`:
 * a muted board agent is refused with NOTIFY_DISABLED when it reads the feed,
 * while an unmuted agent on the same board receives the task event.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli, seedGitUser } from "../e2e/mcp-helpers.js";

describe("muted agent is not woken", () => {
  it("refuses a muted follower while an unmuted agent on the same board receives the event", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "muted-wake-"));
    const home = mkdtempSync(join(tmpdir(), "muted-wake-home-"));
    const events = { VIBEFLOW_EVENTS: "1" };
    try {
      seedGitUser(projectDir);
      const muted = await spawnCli(["agents", "add", "--name", "Muted", "--notify", "off", "--json"], { cwd: projectDir, home, env: events });
      expect(muted.code, muted.stderr).toBe(0);
      const awake = await spawnCli(["agents", "add", "--name", "Awake", "--role", "orchestrator", "--json"], { cwd: projectDir, home, env: events });
      expect(awake.code, awake.stderr).toBe(0);

      const created = await spawnCli(["tasks", "--add", "--title", "Muted probe", "--json"], { cwd: projectDir, home, env: events });
      expect(created.code, created.stderr).toBe(0);

      const mutedRead = await spawnCli(["notifications", "--json", "--local"], {
        cwd: projectDir,
        home,
        env: { ...events, VIBEFLOW_ACTOR: "Muted" },
      });
      expect(mutedRead.code).not.toBe(0);
      const refusal = JSON.parse(mutedRead.stderr.trim()) as { ok: boolean; error: { code: string; message: string } };
      expect(refusal.ok).toBe(false);
      expect(refusal.error.code).toBe("NOTIFY_DISABLED");
      expect(refusal.error.message).toContain('Agent "Muted"');

      const awakeRead = await spawnCli(["notifications", "--json", "--local"], {
        cwd: projectDir,
        home,
        env: { ...events, VIBEFLOW_ACTOR: "Awake" },
      });
      expect(awakeRead.code, awakeRead.stderr).toBe(0);
      const payload = JSON.parse(awakeRead.stdout) as { notifications: Array<{ type: string; taskId: string }> };
      expect(payload.notifications.some((event) => event.type === "task.create")).toBe(true);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
