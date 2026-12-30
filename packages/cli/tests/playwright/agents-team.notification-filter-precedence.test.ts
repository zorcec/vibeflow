/**
 * Playwright/CLI e2e — feature `agents-team.notification-filter-precedence`:
 * filters resolve flag > project file > user file > board setting > shipped
 * default, proven through the real board filter route and the real feed.
 */
import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard } from "./boot.js";
import { writeConfig, readConfig } from "../../src/core/config.js";
import { spawnCli, seedGitUser } from "../e2e/mcp-helpers.js";
import { addAgent } from "../../src/core/agents/registry.js";

describe("notification filter precedence", () => {
  it("resolves board setting under files under per-dimension flags, with --no-filter bypassing all", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "filter-precedence-"));
    const home = mkdtempSync(join(tmpdir(), "filter-precedence-home-"));
    const board = await bootBoard(undefined, { open: false, projectDir });
    const events = { VIBEFLOW_EVENTS: "1", VIBEFLOW_ACTOR: "Ada" };
    try {
      seedGitUser(projectDir);
      const agent = addAgent(projectDir, { name: "Ada", role: "worker", notify: true });
      writeConfig(projectDir, { ...readConfig(projectDir), port: board.port });

      const patched = await fetch(`http://localhost:${board.port}/api/v0/agents/${agent.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationFilter: { type: "task.comment" } }),
      });
      expect(patched.status).toBe(200);

      const added = await spawnCli(["tasks", "--add", "--title", "Precedence probe", "--json"], { cwd: projectDir, home, env: events });
      expect(added.code, added.stderr).toBe(0);
      const taskId = (JSON.parse(added.stdout) as { task: { id: string } }).task.id;
      const edited = await spawnCli(["tasks", "--edit", taskId, "--set-status", "in-progress", "--comment", "filter note", "--json"], { cwd: projectDir, home, env: events });
      expect(edited.code, edited.stderr).toBe(0);

      const feed = async (extra: string[] = []) => {
        const run = await spawnCli(["notifications", "--json", "--local", ...extra], { cwd: projectDir, home, env: events });
        expect(run.code, run.stderr).toBe(0);
        return (JSON.parse(run.stdout) as { notifications: Array<{ type: string }> }).notifications.map((e) => e.type);
      };

      expect(await feed()).toEqual(["task.comment"]);
      const userDir = join(home, ".vibeflow");
      mkdirSync(userDir, { recursive: true });
      writeFileSync(join(userDir, "notifications-filter.json"), JSON.stringify({ type: ["task.create"] }), "utf8");
      expect(await feed()).toEqual(["task.create"]);
      writeFileSync(join(projectDir, ".vibeflow", "notifications-filter.json"), JSON.stringify({ type: ["task.update"] }), "utf8");
      expect(await feed()).toEqual(["task.update"]);
      expect(await feed(["--filter-type", "task.create"])).toEqual(["task.create"]);
      expect(await feed(["--no-filter"])).toEqual(["task.create", "task.update", "task.comment"]);
    } finally {
      await board.close();
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
