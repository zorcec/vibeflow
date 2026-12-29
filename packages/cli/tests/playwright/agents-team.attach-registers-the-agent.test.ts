/**
 * Playwright/CLI e2e — feature `agents-team.attach-registers-the-agent`:
 * `vibeflow agents run --name` registers a worker so the Team panel lists it,
 * and a second run refreshes instead of duplicating the row.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { listAgents, findAgentByName } from "../../src/core/agents/registry.js";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";

interface RunningAgent {
  child: ChildProcess;
  output: () => string;
  waitForLine: (timeoutMs?: number) => Promise<string>;
  stop: () => Promise<void>;
}

describe("attaching registers the agent", () => {
  let tempDir: string;
  let cliHome: string;
  let instance: BootedBoard;
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let running: RunningAgent | null = null;
  const pageErrors: string[] = [];

  const spawnAgent = (name: string): RunningAgent => {
    const child = spawn(
      process.execPath,
      [CLI_ENTRY, "agents", "run", "--name", name],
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
    const waitForLine = async (timeoutMs = 20_000): Promise<string> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const line = stdout
          .split("\n")
          .find((candidate) => candidate.trim() !== "");
        if (line !== undefined) return line;
        if (child.exitCode !== null) {
          throw new Error(`agents run exited ${child.exitCode}: ${stderr}`);
        }
        if (Date.now() > deadline) {
          throw new Error(
            `timed out waiting for agents run line; stderr: ${stderr}`,
          );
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
        }, 5_000);
        child.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill("SIGINT");
      });
    };
    return { child, output: () => `${stdout}${stderr}`, waitForLine, stop };
  };

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "agent-attach-pw-"));
    cliHome = mkdtempSync(join(tmpdir(), "agent-attach-home-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agents-team.attach-registers-the-agent.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    writeConfig(tempDir, { ...readConfig(tempDir), port: instance.port });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    guard = guardContext(context);
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    expect(
      pageErrors,
      `uncaught page errors: ${pageErrors.join("; ")}`,
    ).toEqual([]);
    pageErrors.length = 0;
  });

  afterAll(async () => {
    await running?.stop();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(cliHome, { recursive: true, force: true });
  });

  async function openPanel(): Promise<{ page: Page; close: () => Promise<void> }> {
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`http://localhost:${instance.port}/`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
    await page.click(TEAM_TOGGLE);
    await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
    return { page, close: () => page.close() };
  }

  it("registers a new worker from the CLI, shows it in the Team panel, and only refreshes on a second run", async () => {
    running = spawnAgent("Ana");
    const firstLine = await running.waitForLine();
    expect(firstLine).toContain(
      "registered Ana (worker) — the board lists it now",
    );
    await expect
      .poll(() => findAgentByName(tempDir, "Ana")?.role, { timeout: 5_000 })
      .toBe("worker");
    const row = findAgentByName(tempDir, "Ana");
    expect(row?.notify).toBe(false);

    const first = await openPanel();
    try {
      const anaRow = first.page.locator('[data-agent-row="Ana"]');
      await anaRow.waitFor({ state: "visible", timeout: 10_000 });
      expect(await anaRow.innerText()).toContain("Ana");
      expect(
        await first.page
          .getByRole("switch", { name: "Wake Ana with notifications" })
          .getAttribute("aria-checked"),
      ).toBe("false");
      expect(await first.page.locator(TEAM_TOGGLE).innerText()).toContain("1");
    } finally {
      await first.close();
    }

    const patched = await fetch(
      `http://localhost:${instance.port}/api/v0/agents/${encodeURIComponent(row!.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notify: true }),
      },
    );
    expect(patched.status).toBe(200);

    await running.stop();
    await expect.poll(() => listAgents(tempDir).length, { timeout: 5_000 }).toBe(1);
    running = spawnAgent("Ana");
    const secondLine = await running.waitForLine();
    expect(secondLine).toContain("attached as Ana");
    expect(secondLine).not.toContain("registered Ana");

    const rows = listAgents(tempDir).filter(
      (agent) => agent.name.toLowerCase() === "ana",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role).toBe("worker");
    expect(rows[0]?.notify).toBe(true);
  }, 60_000);
});
