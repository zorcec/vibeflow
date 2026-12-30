/**
 * Playwright e2e — feature `kanban-board.clicked-card-stays-visible`:
 * opening a task never hides the card you clicked; the board insets by the
 * panel's live width and restores its scroll when the panel closes.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

let BASE = "";
let API = "";
const WIDE_PANEL = 860;
const NARROW_PANEL = 600;

interface CardProbe {
  inDom: boolean;
  topIsSelf?: boolean;
  clearOfPanel?: boolean;
  insideBoard?: boolean;
  boardScrollLeft?: number;
}

describe("clicked card stays visible", () => {
  let browser: Browser;
  let tempDir: string;
  let instance: BootedBoard;
  let reviewTaskId: string;

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "#clicked-card", ...body }),
    });
    const j = (await r.json()) as { task?: { id: string } };
    if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
    return j.task.id;
  }

  async function probeCard(page: Page, taskId: string): Promise<CardProbe> {
    return page.evaluate((id) => {
      const board = document.getElementById("kanban-board");
      const panel = document.getElementById("detail-panel-container");
      const el = document.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
      const boardScrollLeft = board?.scrollLeft ?? -1;
      if (!el) return { inDom: false, boardScrollLeft };
      const r = el.getBoundingClientRect();
      const centre = document.elementFromPoint(
        r.x + r.width / 2,
        r.y + r.height / 2,
      );
      const boardRect = board?.getBoundingClientRect();
      const panelRect = panel?.getBoundingClientRect();
      return {
        inDom: true,
        topIsSelf: !!centre?.closest(`[data-task-id="${id}"]`),
        clearOfPanel: panelRect ? r.right <= panelRect.left : true,
        insideBoard: boardRect
          ? r.left >= boardRect.left - 1 && r.right <= boardRect.right + 1
          : false,
        boardScrollLeft,
      };
    }, taskId);
  }

  async function clickCard(page: Page, taskId: string): Promise<void> {
    const centre = await page.evaluate((id) => {
      const el = document.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
      if (!el) throw new Error(`card ${id} not found`);
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, taskId);
    await page.mouse.move(centre.x, centre.y);
    await page.waitForTimeout(60);
    await page.mouse.down();
    await page.waitForTimeout(40);
    await page.mouse.up();
    await page.waitForTimeout(600);
  }

  async function openBoard(
    viewport: { width: number; height: number },
    panelWidth: number,
  ): Promise<{ context: BrowserContext; page: Page; guard: ErrorGuard }> {
    writeFileSync(
      join(tempDir, ".vibeflow", "settings.json"),
      JSON.stringify({ viewMode: "board", panelWidth }, null, 2),
    );
    const context = await browser.newContext({ viewport });
    const guard = guardContext(context);
    const page = await context.newPage();
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.waitForFunction(
      (id) => !!document.querySelector(`[data-task-id="${id}"]`),
      reviewTaskId,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(400);
    return { context, page, guard };
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "clicked-card-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    mkdirSync(join(tempDir, ".vibeflow"), { recursive: true });
    for (let i = 0; i < 3; i++) {
      await createTask({
        title: `BACKLOG CARD ${i}`,
        status: "backlog",
        sortKey: String(i + 1).padStart(16, "0"),
      });
    }
    reviewTaskId = await createTask({
      title: "REVIEW CARD UNDER THE PANEL",
      status: "review",
      sortKey: "0000000000000040",
    });
    browser = await chromium.launch({ headless: true });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("keeps the clicked card visible beside the 860px panel, does not move it at 2560px, and honors a 600px panel width", async () => {
    // Step: the clicked card stays visible next to the owner's 860px panel.
    {
      const { context, page, guard } = await openBoard(
        { width: 1440, height: 900 },
        WIDE_PANEL,
      );
      const before = await probeCard(page, reviewTaskId);
      expect(before.inDom).toBe(true);
      const boardScrollBefore = before.boardScrollLeft ?? 0;

      await clickCard(page, reviewTaskId);

      const panelWidth = await page.evaluate(
        () =>
          document.getElementById("detail-panel-container")?.getBoundingClientRect()
            .width ?? 0,
      );
      expect(panelWidth).toBeGreaterThanOrEqual(WIDE_PANEL - 1);
      expect(await page.locator("#detail-panel-container").count()).toBe(1);

      const after = await probeCard(page, reviewTaskId);
      expect(after.inDom, "clicking must not remove the card").toBe(true);
      expect(after.topIsSelf).toBe(true);
      expect(after.clearOfPanel).toBe(true);
      expect(after.insideBoard).toBe(true);
      expect(after.boardScrollLeft ?? 0).toBeGreaterThan(boardScrollBefore);

      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      const closed = await probeCard(page, reviewTaskId);
      expect(closed.boardScrollLeft ?? 0).toBe(boardScrollBefore);

      guard.assertNoErrors();
      await context.close();
    }

    // Step: nothing moves when the panel does not cover the card (2560x1400).
    {
      const { context, page, guard } = await openBoard(
        { width: 2560, height: 1400 },
        WIDE_PANEL,
      );
      const before = await probeCard(page, reviewTaskId);
      const boardScrollBefore = before.boardScrollLeft ?? 0;
      expect(before.topIsSelf).toBe(true);

      await clickCard(page, reviewTaskId);

      const after = await probeCard(page, reviewTaskId);
      expect(after.topIsSelf).toBe(true);
      expect(after.clearOfPanel).toBe(true);
      expect(after.boardScrollLeft ?? -1).toBe(boardScrollBefore);

      guard.assertNoErrors();
      await context.close();
    }

    // Step: the board tracks the panel width the user actually resized to (600px).
    {
      const { context, page, guard } = await openBoard(
        { width: 1440, height: 900 },
        NARROW_PANEL,
      );
      await clickCard(page, reviewTaskId);

      const panelWidth = await page.evaluate(
        () =>
          document.getElementById("detail-panel-container")?.getBoundingClientRect()
            .width ?? 0,
      );
      expect(panelWidth).toBeGreaterThanOrEqual(NARROW_PANEL - 1);
      expect(panelWidth).toBeLessThan(WIDE_PANEL - 40);

      const after = await probeCard(page, reviewTaskId);
      expect(after.topIsSelf).toBe(true);
      expect(after.clearOfPanel).toBe(true);
      expect(after.insideBoard).toBe(true);

      guard.assertNoErrors();
      await context.close();
    }
  }, 120_000);
});
