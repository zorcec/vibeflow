/**
 * Playwright e2e — feature `agents-team.team-panel-dismisses-on-outside-press`:
 * clicking outside the Team panel hides it, the header toggle still closes it
 * without a bounce, and presses inside the panel keep it open.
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
import { guardContext, type ErrorGuard } from "./error-guard.js";

const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";

describe("team panel closes on outside click", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "team-panel-outside-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description:
        "seeded by agents-team.team-panel-dismisses-on-outside-press.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Probe" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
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
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  const openPanel = async (): Promise<Page> => {
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`http://localhost:${instance.port}/`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
    await page.click(TEAM_TOGGLE);
    await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
    return page;
  };

  const clickOutside = async (page: Page): Promise<void> => {
    const point = await page.evaluate(() => {
      const candidates = [
        [200, 650],
        [700, 820],
        [400, 500],
        [10, 880],
      ];
      for (const [x, y] of candidates) {
        const el = document.elementFromPoint(x, y);
        if (!el) continue;
        if (el.closest("#team-panel")) continue;
        if (el.closest("article")) continue;
        if (
          el.closest(
            "button, a, [role='button'], input, select, textarea, header",
          )
        ) {
          continue;
        }
        return [x, y] as const;
      }
      return null;
    });
    expect(
      point,
      "no non-control point on the board outside the panel",
    ).not.toBeNull();
    await page.mouse.click(point![0], point![1]);
  };

  it("outside presses, the header toggle and inside presses set whether the Team panel stays open", async () => {
    // Step: a press on the board outside the panel hides the panel
    {
    const page = await openPanel();
    try {
      await clickOutside(page);
      try {
        await page.waitForSelector(PANEL, { state: "detached", timeout: 5_000 });
      } catch {
        // The count assertion below reports the actual failure.
      }
      expect(await page.locator(PANEL).count()).toBe(0);
    } finally {
      await page.close();
    }
    }

    // Step: the header Team toggle still closes the panel — no mousedown/close bounce
    {
    const page = await openPanel();
    try {
      await page.click(TEAM_TOGGLE);
      await page.waitForTimeout(300);
      expect(await page.locator(PANEL).count()).toBe(0);
      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 5_000 });
      expect(await page.locator(PANEL).count()).toBe(1);
    } finally {
      await page.close();
    }
    }

    // Step: presses inside the panel — the inline model editor — never close it
    {
    const page = await openPanel();
    try {
      const panel = page.locator(PANEL);
      const chip = panel.getByRole("button", {
        name: "Model for Probe: default",
      });
      await chip.waitFor({ state: "visible", timeout: 10_000 });
      await chip.click();
      const input = panel.getByLabel("Model for Probe", { exact: true });
      await input.waitFor({ state: "visible", timeout: 5_000 });
      await input.click();
      await input.fill("provider/id");
      await page.waitForTimeout(300);
      expect(await panel.count()).toBe(1);
      expect(await panel.isVisible()).toBe(true);
      await panel
        .getByRole("button", { name: "Close team panel" })
        .click();
      await page.waitForSelector(PANEL, { state: "detached", timeout: 5_000 });
      expect(await page.locator(PANEL).count()).toBe(0);
    } finally {
      await page.close();
    }
    }
  }, 120000);
});
