/**
 * A worker's own worktree — feature agents-team.agent-own-worktree.
 *
 * CLI-only feature with no board surface for the tree itself: this spec drives
 * the REAL CLI (`vibeflow agents run --name Ana --worktree`) against a real git
 * checkout and a real served board, then proves the three operator promises:
 *   - a fresh run creates `.vibeflow/worktrees/ana` on branch `agent/ana` and
 *     prints the path; the session attaches;
 *   - a second run reuses the same tree and reports uncommitted work kept;
 *   - `--worktree-clean` on a dirty tree refuses BY NAME and removes nothing.
 *
 * Hermetic: scratch git repository, temp HOME, ephemeral board port, CLI env
 * built through isolatedCliEnv, children stopped in finally/afterAll.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { CLI_ENTRY, isolatedCliEnv, spawnCliIsolated } from "../e2e/spawn-isolated.js";

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  return env;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", ...args],
    { cwd, encoding: "utf-8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] },
  );
}

interface RunningAgent {
  child: ChildProcess;
  lines: () => string[];
  all: () => string;
  waitForLine: (predicate: (line: string) => boolean, timeoutMs?: number) => Promise<string>;
  stop: () => Promise<void>;
}

describe("an agent's own worktree", () => {
  let tempDir: string;
  let cliHome: string;
  let instance: BootedBoard;
  let running: RunningAgent | null = null;
  const tree = (): string => join(tempDir, ".vibeflow", "worktrees", "ana");

  const spawnRun = (args: string[]): RunningAgent => {
    const child = spawn(
      process.execPath,
      [CLI_ENTRY, "agents", "run", ...args],
      {
        cwd: tempDir,
        env: isolatedCliEnv({ home: cliHome, cwd: tempDir }),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const lines = (): string[] =>
      stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");
    const waitForLine = async (
      predicate: (line: string) => boolean,
      timeoutMs = 20_000,
    ): Promise<string> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const hit = lines().find(predicate);
        if (hit !== undefined) return hit;
        if (child.exitCode !== null) {
          throw new Error(`agents run exited ${child.exitCode}: ${stderr}`);
        }
        if (Date.now() > deadline) {
          throw new Error(`timed out waiting for agents run output; stdout: ${stdout}; stderr: ${stderr}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    const stop = async (): Promise<void> => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 5000);
        child.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill("SIGINT");
      });
    };
    return { child, lines, all: () => `${stdout}${stderr}`, waitForLine, stop };
  };

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "agent-worktree-pw-"));
    cliHome = mkdtempSync(join(tmpdir(), "agent-worktree-home-"));
    git(tempDir, "init", "-b", "main");
    writeFileSync(join(tempDir, "README.md"), "# checkout\n", "utf-8");
    git(tempDir, "add", "README.md");
    git(tempDir, "commit", "-m", "init");
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agent-own-worktree.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    writeConfig(tempDir, { ...readConfig(tempDir), port: instance.port });
  }, 60_000);

  afterAll(async () => {
    await running?.stop();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(cliHome, { recursive: true, force: true });
  });

  it("[agents-team.agent-own-worktree] creates the tree, reuses it with uncommitted work, and refuses a dirty clean by name", async () => {
    // 1. Fresh run: worktree created on the agent's branch and printed; attaches.
    running = spawnRun(["--name", "Ana", "--worktree"]);
    const createdLine = await running.waitForLine((line) => line.startsWith("worktree:"));
    expect(createdLine).toContain(
      "worktree: .vibeflow/worktrees/ana · branch agent/ana · created · cd .vibeflow/worktrees/ana",
    );
    const attached = await running.waitForLine((line) => line.includes("local board"));
    expect(attached).toContain("registered Ana (worker) — the board lists it now");
    expect(existsSync(join(tree(), "README.md"))).toBe(true);
    expect(git(tree(), "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("agent/ana");
    await running.stop();

    // Leave uncommitted work behind: the next run must report it kept.
    writeFileSync(join(tree(), "wip.txt"), "uncommitted work\n", "utf-8");

    // 2. Second run reuses the existing tree and says so.
    running = spawnRun(["--name", "Ana", "--worktree"]);
    const reusedLine = await running.waitForLine((line) => line.startsWith("worktree:"));
    expect(reusedLine).toContain(".vibeflow/worktrees/ana");
    expect(reusedLine).toContain("branch agent/ana");
    expect(reusedLine).toContain("reused (1 uncommitted file kept)");
    const reattached = await running.waitForLine((line) => line.includes("local board"));
    expect(reattached).toContain("attached as Ana");
    expect(existsSync(join(tree(), "wip.txt"))).toBe(true);
    await running.stop();

    // 3. Cleaning a tree with uncommitted work refuses BY NAME and keeps the tree.
    const cleaned = await spawnCliIsolated(
      ["agents", "run", "--name", "Ana", "--worktree-clean", "--json"],
      { cwd: tempDir, home: cliHome, timeoutMs: 30_000 },
    );
    expect(cleaned.code).not.toBe(0);
    const refusal = JSON.parse(cleaned.stderr) as {
      ok: boolean;
      error: { code: string; message: string; suggestion?: string };
    };
    expect(refusal.ok).toBe(false);
    expect(refusal.error.code).toBe("WORKTREE_REMOVE_REFUSED");
    expect(`${refusal.error.message} ${refusal.error.suggestion ?? ""}`).toContain("uncommitted");
    expect(existsSync(join(tree(), "wip.txt"))).toBe(true);
  }, 60_000);
});
