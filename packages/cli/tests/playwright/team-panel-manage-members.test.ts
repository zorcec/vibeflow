/**
 * Team panel manages members — promote, wake toggle, remove (feature
 * agents-team.team-panel-manage-members).
 *
 * The shared TeamPanel is wired to `/api/v0/agents` on both boards; this spec
 * drives the real local board in a browser so the panel's own acts are proven
 * end to end rather than only in jsdom:
 *   - promote a worker swaps the orchestrator in ONE write and the header
 *     chip names the promoted live agent after the board re-reads;
 *   - toggling the wake switch persists on the row;
 *   - removing an agent takes it off the board and it stays gone after reload.
 *
 * Hermetic: scratch project, ephemeral port, one real agent socket for the
 * promoted front door (the header chip only renders for a connected agent).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { attachLiveAgent, type LiveAgent } from "./live-agent.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";
const FRONT_DOOR = "[data-front-door]";

describe("team panel manage members", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  let liveAda: LiveAgent | null = null;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "team-panel-manage-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by team-panel-manage-members.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Lead", role: "orchestrator" });
    addAgent(tempDir, { name: "Ada", role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    // The header chip only renders for a CONNECTED front door; attach Ada so the
    // promotion is observable there too.
    liveAda = await attachLiveAgent(instance.port, "Ada");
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
    await liveAda?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  const api = async (): Promise<{
    orchestrator: string | null;
    agents: Array<{ name: string; role: string; notify: boolean }>;
  }> => {
    const res = await fetch(`http://localhost:${instance.port}/api/v0/agents`);
    expect(res.status).toBe(200);
    return (await res.json()) as {
      orchestrator: string | null;
      agents: Array<{ name: string; role: string; notify: boolean }>;
    };
  };

  async function openPanel(page: Page): Promise<void> {
    await page.goto(`http://localhost:${instance.port}/`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
    await page.click(TEAM_TOGGLE);
    await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
  }

  it("[agents-team.team-panel-manage-members] promotes a worker, persists the wake toggle, and removes an agent", async () => {
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      await openPanel(page);

      // 1. Promote Ada: the swap is one write, and the row reflects the roles.
      const adaRow = page.locator('[data-agent-row="Ada"]');
      await adaRow.waitFor({ state: "visible", timeout: 10_000 });
      await page.getByRole("button", { name: "Promote Ada (replaces Lead)" }).click();
      await expect.poll(async () => (await api()).orchestrator, { timeout: 5_000 }).toBe("Ada");
      await expect.poll(async () => adaRow.innerText(), { timeout: 5_000 }).toContain("front door");
      expect(
        await page.locator('[data-agent-row="Lead"]').innerText(),
      ).not.toContain("front door");
      const afterPromote = await api();
      expect(afterPromote.agents.find((agent) => agent.name === "Lead")?.role).toBe("worker");

      // The header chip names the promoted agent once the board re-reads.
      await openPanel(page);
      const chip = page.locator(FRONT_DOOR);
      await chip.waitFor({ state: "visible", timeout: 10_000 });
      expect((await chip.innerText()).trim()).toBe("Ada");

      // 2. Toggle the wake switch on Ada and prove it persisted on the row.
      const wakeAda = page.getByRole("switch", { name: "Wake Ada with notifications" });
      expect(await wakeAda.getAttribute("aria-checked")).toBe("false");
      await wakeAda.click();
      await expect.poll(async () => {
        const row = (await api()).agents.find((agent) => agent.name === "Ada");
        return row?.notify;
      }, { timeout: 5_000 }).toBe(true);

      await openPanel(page);
      const wakeAdaAgain = page.getByRole("switch", { name: "Wake Ada with notifications" });
      await wakeAdaAgain.waitFor({ state: "visible", timeout: 10_000 });
      expect(await wakeAdaAgain.getAttribute("aria-checked")).toBe("true");

      // 3. Remove Lead, then reload: the row is gone for good, Ada stays.
      await page.getByRole("button", { name: "Remove Lead" }).click();
      await expect.poll(async () => (await api()).agents.map((agent) => agent.name), {
        timeout: 5_000,
      }).toEqual(["Ada"]);
      await page.waitForSelector('[data-agent-row="Lead"]', { state: "detached", timeout: 5_000 });

      await openPanel(page);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
      expect(await page.locator('[data-agent-row="Lead"]').count()).toBe(0);
      expect(await page.locator('[data-agent-row="Ada"]').count()).toBe(1);
    } finally {
      await page.close();
    }
  }, 60_000);
});
