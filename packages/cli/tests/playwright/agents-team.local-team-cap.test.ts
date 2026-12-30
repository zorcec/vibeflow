/**
 * Playwright/CLI e2e — feature `agents-team.local-team-cap`:
 * a local board holds one orchestrator and one worker, refuses a third agent
 * by name, and keeps the existing rows listed.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli, seedGitUser } from "../e2e/mcp-helpers.js";

describe("local board team cap", () => {
  it("accepts one orchestrator and one worker, refuses a third, and keeps both rows listed", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "local-team-cap-"));
    const home = mkdtempSync(join(tmpdir(), "local-team-cap-home-"));
    try {
      seedGitUser(projectDir);
      const lead = await spawnCli(
        ["agents", "add", "--name", "Lead", "--role", "orchestrator", "--json"],
        { cwd: projectDir, home },
      );
      expect(lead.code, lead.stderr).toBe(0);
      expect(JSON.parse(lead.stdout)).toMatchObject({ name: "Lead", role: "orchestrator" });

      const worker = await spawnCli(["agents", "add", "--name", "Ada", "--json"], {
        cwd: projectDir,
        home,
      });
      expect(worker.code, worker.stderr).toBe(0);
      expect(JSON.parse(worker.stdout)).toMatchObject({ name: "Ada", role: "worker" });

      const third = await spawnCli(["agents", "add", "--name", "Third", "--json"], {
        cwd: projectDir,
        home,
      });
      expect(third.code).not.toBe(0);
      const refused = (third.stdout + third.stderr).toString();
      expect(refused).toContain("local team of one orchestrator + one worker");
      expect(refused).toContain("Existing agents stay listed");

      const list = await spawnCli(["agents", "list", "--json"], { cwd: projectDir, home });
      expect(list.code, list.stderr).toBe(0);
      const roster = JSON.parse(list.stdout) as { agents: Array<{ name: string; role: string }> };
      expect(roster.agents.map((a) => [a.name, a.role])).toEqual([
        ["Lead", "orchestrator"],
        ["Ada", "worker"],
      ]);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
