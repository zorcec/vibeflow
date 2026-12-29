/**
 * The local team cap — feature agents-team.local-team-cap.
 *
 * A local board runs one orchestrator + one worker. This proves the cap through
 * the REAL CLI (`agents add`) and the real board route (`POST /api/v0/agents`,
 * LOCAL_TEAM_FULL), then opens the Team panel in a browser: both existing rows
 * stay listed and the panel keeps its online-board line for a full team.
 *
 * Hermetic: scratch project + temp HOME, ephemeral board port, CLI env built
 * through spawnCliIsolated.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent, listAgents } from "../../src/core/agents/registry.js";
import { spawnCliIsolated } from "../e2e/spawn-isolated.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";

describe("local team cap", () => {
  let tempDir: string;
  let cliHome: string;
  let instance: BootedBoard;
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "local-team-cap-pw-"));
    cliHome = mkdtempSync(join(tmpdir(), "local-team-cap-home-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by local-team-cap.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Lead", role: "orchestrator" });
    addAgent(tempDir, { name: "Ada", role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    guard = guardContext(context);
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    expect(pageErrors, `uncaught page errors: ${pageErrors.join("; ")}`).toEqual([]);
    pageErrors.length = 0;
  });

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(cliHome, { recursive: true, force: true });
  });

  it("[agents-team.local-team-cap] refuses a third agent from the CLI and the route, and keeps both rows with the online-board line", async () => {
    // 1. The CLI refuses the third add and names the cap and the way out.
    const cli = await spawnCliIsolated(
      ["agents", "add", "--name", "Carol", "--json"],
      { cwd: tempDir, home: cliHome, timeoutMs: 30_000 },
    );
    expect(cli.code).not.toBe(0);
    const envelope = JSON.parse(cli.stderr) as {
      ok: boolean;
      error: { code: string; message: string; suggestion?: string };
    };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.message).toContain("one orchestrator + one worker");
    expect(envelope.error.message).toContain("full");
    const refusalText = `${envelope.error.message} ${envelope.error.suggestion ?? ""}`;
    expect(refusalText).toContain("app.vibeflow.tools");

    // The route answers with its named code too, and writes nothing.
    const res = await fetch(`http://localhost:${instance.port}/api/v0/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Carol" }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code?: string; error?: string };
    expect(body.code).toBe("LOCAL_TEAM_FULL");
    expect(listAgents(tempDir).map((agent) => agent.name).sort()).toEqual(["Ada", "Lead"]);

    // 2. Open the Team panel: both rows survive and the online-board line is shown.
    const page: Page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      await page.goto(`http://localhost:${instance.port}/`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
      await page.waitForSelector('[data-agent-row="Lead"]', { timeout: 10_000 });
      await page.waitForSelector('[data-agent-row="Ada"]', { timeout: 10_000 });
      expect(await page.locator('[data-agent-row="Carol"]').count()).toBe(0);
      const panelText = await page.locator(PANEL).innerText();
      expect(panelText).toContain("online board runs a full team");
      expect(panelText).toContain("app.vibeflow.tools");
    } finally {
      await page.close();
    }
  }, 60_000);
});
