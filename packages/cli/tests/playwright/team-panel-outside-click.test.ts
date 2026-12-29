/**
 * Outside-click close pin — ticket ejd4n3bochyz5blb0vzwp9aw, "Clicking outside
 * should hide the team panel".
 *
 * The Team panel is a floating `position: fixed` overlay (ADR-0009): the board
 * behind it stays usable, so a press anywhere OUTSIDE the panel must dismiss
 * it — it used to close only via its X or when a chat opened.
 *
 * Two traps this spec pins, both browser-only (a unit test cannot see the
 * event ORDER):
 *
 *   1. the header's Team toggle (`#btn-team-panel`, same id on both boards)
 *      lives OUTSIDE the panel and flips `teamOpen` on `click`. A document
 *      `mousedown` that closed the panel would fire first, then that click
 *      would re-open it — the panel "bounces". So the outside-close handler
 *      ignores presses on the toggle; the toggle's own click keeps closing it.
 *      Clicking the toggle while open must end CLOSED (no reopen).
 *   2. presses INSIDE the panel — the inline model editor, a row action — are
 *      not "outside" and must never close it.
 *
 * Hermetic: seeds a scratch project under /tmp, serves it on an ephemeral port
 * (bootBoard), closes the browser and the server afterwards.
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

/** The header button that toggles the Team panel (both boards). */
const TEAM_TOGGLE = "#btn-team-panel";
/** The floating panel itself. */
const PANEL = "#team-panel";

describe("team panel closes on outside click (ejd4n3bochyz5blb0vzwp9aw)", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "team-panel-outside-pw-"));
    // A rendered board with cards, so "outside" is a real board click.
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by team-panel-outside-click.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    // A registered agent gives the panel a ROW — the inline model editor is the
    // inside-press subject (the panel has no add form since
    // odt4voc9wd858a0gx4g1fa2f; the CLI is the only way to add).
    addAgent(tempDir, { name: "Probe" });
    instance = await bootBoard(undefined, {
      open: false,
      projectDir: tempDir,
    });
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
    if (tempDir !== undefined) rmSync(tempDir, { recursive: true, force: true });
  });

  /** A page on the board with the Team panel OPEN. */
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

  /**
   * A click point on the board OUTSIDE the panel: never the panel, never a
   * card (a card would open the detail panel and muddy what is asserted),
   * never a control. Picked in-page so the coordinates follow the layout
   * instead of hard-coding where a column happened to be.
   */
  const clickOutside = async (page: Page): Promise<[number, number]> => {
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
        if (el.closest("button, a, [role='button'], input, select, textarea, header")) {
          continue;
        }
        return [x, y] as const;
      }
      return null;
    });
    expect(point, "no non-control point on the board outside the panel").not.toBeNull();
    await page.mouse.click(point![0], point![1]);
    return [point![0], point![1]];
  };

  it("[agents-team.team-panel-dismisses-on-outside-press] a press on the board outside the panel hides the panel", async () => {
    const page = await openPanel();
    try {
      await clickOutside(page);
      // GONE — the bug this pins: the panel used to survive the outside click.
      try {
        await page.waitForSelector(PANEL, { state: "detached", timeout: 5_000 });
      } catch {
        // The count assertion below reports the actual failure.
      }
      expect(await page.locator(PANEL).count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("the header Team toggle still closes the panel — no mousedown/close bounce", async () => {
    const page = await openPanel();
    try {
      // The trap: if the outside-close handler also fired on the toggle's
      // mousedown, this click's toggle would RE-open the just-closed panel.
      await page.click(TEAM_TOGGLE);
      await page.waitForTimeout(300);
      expect(await page.locator(PANEL).count()).toBe(0);
      // And it still toggles back open.
      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 5_000 });
      expect(await page.locator(PANEL).count()).toBe(1);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("presses inside the panel — the inline model editor — never close it", async () => {
    const page = await openPanel();
    try {
      const panel = page.locator(PANEL);
      const chip = panel.getByRole("button", { name: "Model for Probe: default" });
      await chip.waitFor({ state: "visible", timeout: 10_000 });
      await chip.click();
      // exact: the chip ("Model for Probe: default"), the editor region
      // ("Model editor for Probe") and the save button ("Set model for Probe")
      // all contain the string, so a non-exact getByLabel resolves to 4 nodes.
      const input = panel.getByLabel("Model for Probe", { exact: true });
      await input.waitFor({ state: "visible", timeout: 5_000 });
      await input.click();
      await input.fill("provider/id");
      await page.waitForTimeout(300);
      expect(await panel.count()).toBe(1);
      expect(await panel.isVisible()).toBe(true);
      // The X close still works.
      await panel.getByRole("button", { name: "Close team panel" }).click();
      await page.waitForSelector(PANEL, { state: "detached", timeout: 5_000 });
      expect(await page.locator(PANEL).count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 30_000);
});
