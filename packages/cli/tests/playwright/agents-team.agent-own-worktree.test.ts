/**
 * Playwright/CLI e2e — feature `agents-team.agent-own-worktree`:
 * `agents run --worktree` creates the agent's own git worktree/branch, reuses
 * it with its uncommitted work on restart, refuses a forced-delete without
 * `--force`, and removes the tree while keeping the branch for review.
 */
import { describe, it, expect } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard } from "./boot.js";
import { writeConfig, readConfig } from "../../src/core/config.js";
import { seedGitUser, spawnCli } from "../e2e/mcp-helpers.js";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";

function runGit(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

describe("agent own worktree", () => {
  it("creates and reuses the agent worktree, keeps dirty work, and cleans it only with --force", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "agent-worktree-"));
    const home = mkdtempSync(join(tmpdir(), "agent-worktree-home-"));
    const board = await bootBoard(undefined, { open: false, projectDir });
    const children: ChildProcess[] = [];
    try {
      seedGitUser(projectDir);
      writeFileSync(join(projectDir, "README.md"), "# worktree probe\n", "utf8");
      runGit(projectDir, ["add", "README.md"]);
      runGit(projectDir, ["commit", "-q", "-m", "initial"]);
      writeConfig(projectDir, { ...readConfig(projectDir), port: board.port });

      const startAndRead = async (name: string) => {
        const child = spawn(process.execPath, [CLI_ENTRY, "agents", "run", "--name", name, "--worktree", "--json"], {
          cwd: projectDir,
          env: isolatedCliEnv({ home, cwd: projectDir }),
          stdio: ["ignore", "pipe", "pipe"],
        });
        children.push(child);
        let stdout = "";
        let stderr = "";
        child.stdout!.on("data", (chunk) => (stdout += chunk.toString()));
        child.stderr!.on("data", (chunk) => (stderr += chunk.toString()));
        const deadline = Date.now() + 20_000;
        while (!stdout.includes("}")) {
          if (child.exitCode !== null) throw new Error(`agents run exited ${child.exitCode}: ${stderr}`);
          if (Date.now() > deadline) throw new Error(`agents run did not print JSON: ${stderr}`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const payload = JSON.parse(stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1)) as {
          ok?: boolean;
          worktree?: { path: string; branch: string; created: boolean; dirtyFiles: number };
        };
        child.kill("SIGINT");
        await new Promise<void>((resolve) => child.once("close", () => resolve()));
        return payload;
      };

      const first = await startAndRead("Ada");
      expect(first.worktree).toBeDefined();
      expect(first.worktree!.created).toBe(true);
      expect(first.worktree!.branch).toBe("agent/ada");
      expect(first.worktree!.path).toBe(join(projectDir, ".vibeflow", "worktrees", "ada"));
      expect(existsSync(join(first.worktree!.path, ".git"))).toBe(true);
      expect(runGit(first.worktree!.path, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("agent/ada");

      writeFileSync(join(first.worktree!.path, "note.txt"), "uncommitted work\n", "utf8");
      const second = await startAndRead("Ada");
      expect(second.worktree).toMatchObject({ created: false, dirtyFiles: 1, branch: "agent/ada" });

      const refused = await spawnCli(["agents", "run", "--name", "Ada", "--worktree-clean", "--json"], {
        cwd: projectDir,
        home,
      });
      expect(refused.code).not.toBe(0);
      expect(refused.stdout + refused.stderr).toContain("WORKTREE_REMOVE_REFUSED");
      expect(existsSync(first.worktree!.path)).toBe(true);

      const cleaned = await spawnCli(["agents", "run", "--name", "Ada", "--worktree-clean", "--force", "--json"], {
        cwd: projectDir,
        home,
      });
      expect(cleaned.code, cleaned.stderr).toBe(0);
      expect(existsSync(first.worktree!.path)).toBe(false);
      expect(runGit(projectDir, ["branch", "--list", "agent/ada"])).toContain("agent/ada");
    } finally {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }
      await board.close();
      rmSync(projectDir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    }
  }, 90_000);
});
