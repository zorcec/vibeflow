/**
 * Playwright e2e — feature `board-ui.child-popover`:
 * the child preview popover opens beside its chip inside the viewport, renders
 * every child and scrolls internally (no +N more truncation).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { writeConfig } from "../../src/core/config.js";

let BASE = "";
let API = "";

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Measurement {
  viewport: { w: number; h: number };
  popover: { top: number; bottom: number; height: number };
  fullyVisibleRows: number;
  partialRows: number;
  totalRows: number;
  moreVisible: boolean;
  listScrollable: boolean;
}

describe("kanban child-popover anchoring and rows", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let topParentId = "";
  let bottomParentId = "";
  let smallParentId = "";

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "/", ...body }),
    });
    expect(res.ok).toBe(true);
    return ((await res.json()) as { task: { id: string } }).task.id;
  }

  async function hoverChip(taskId: string): Promise<{
    chip: Box;
    pop: Box;
    viewport: { w: number; h: number };
  }> {
    const chip = page.locator(
      `[data-task-id="${taskId}"] [data-role="children-toggle"]`,
    );
    await chip.scrollIntoViewIfNeeded();
    await chip.hover();
    await page.locator("body > [data-role='child-popover']").waitFor({
      timeout: 10_000,
    });
    await page.waitForTimeout(400);
    return page.evaluate(() => {
      const chipEl = document.querySelector(
        "[data-role='children-toggle']:hover",
      ) as HTMLElement | null;
      const popEl = document.querySelector(
        "body > [data-role='child-popover']",
      ) as HTMLElement | null;
      if (!chipEl || !popEl) throw new Error("chip or popover missing");
      const cr = chipEl.getBoundingClientRect();
      const pr = popEl.getBoundingClientRect();
      const box = (r: DOMRect): Box => ({
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
      });
      return {
        chip: box(cr),
        pop: box(pr),
        viewport: { w: window.innerWidth, h: window.innerHeight },
      };
    });
  }

  async function measureRows(taskId: string): Promise<Measurement> {
    const chip = page.locator(
      `[data-task-id="${taskId}"] [data-role="children-toggle"]`,
    );
    await chip.scrollIntoViewIfNeeded();
    await chip.hover();
    await page.locator("body > [data-role='child-popover']").waitFor({
      timeout: 10_000,
    });
    await page.waitForTimeout(400);
    return page.evaluate(() => {
      const pop = document.querySelector(
        "body > [data-role='child-popover']",
      ) as HTMLElement | null;
      if (!pop) throw new Error("popover missing");
      const list = pop.querySelector(".child-popover-list") as HTMLElement | null;
      if (!list) throw new Error("popover list missing");
      const listRect = list.getBoundingClientRect();
      const rows = [...list.querySelectorAll("[data-role='child-row-wrap']")];
      const fully = rows.filter((row) => {
        const r = row.getBoundingClientRect();
        return r.top >= listRect.top - 1 && r.bottom <= listRect.bottom + 1;
      });
      const partial = rows.filter((row) => {
        const r = row.getBoundingClientRect();
        const visibleTop = Math.max(r.top, listRect.top);
        const visibleBottom = Math.min(r.bottom, listRect.bottom);
        return (
          visibleBottom - visibleTop > 2 &&
          visibleBottom - visibleTop < r.height - 2
        );
      });
      const more = pop.querySelector("[data-role='child-popover-more']");
      const pr = pop.getBoundingClientRect();
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        popover: { top: pr.top, bottom: pr.bottom, height: pr.height },
        fullyVisibleRows: fully.length,
        partialRows: partial.length,
        totalRows: rows.length,
        moreVisible: !!more,
        listScrollable: list.scrollHeight > list.clientHeight + 1,
      };
    });
  }

  async function dismissPopover(): Promise<void> {
    await page.mouse.move(0, 0);
    await page
      .locator("body > [data-role='child-popover']")
      .waitFor({ state: "detached", timeout: 2_000 })
      .catch(() => {});
  }

  beforeAll(async () => {
    process.env.USER = "popover-visible-user";
    tempDir = mkdtempSync(join(tmpdir(), "child-popover-pw-"));
    instance = await bootBoard(undefined, {
      open: false,
      projectDir: tempDir,
      _testToken: null,
      _testWorkspace: null,
    });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    writeConfig(tempDir, { mode: "attach", port: instance.port });

    topParentId = await createTask({
      title: "Visible parent 42",
      status: "review",
      sortKey: "0000000000000001",
    });
    for (let i = 0; i < 42; i++) {
      await createTask({
        title: `Visible kid ${i}`,
        links: [{ taskId: topParentId, type: "parent" }],
      });
    }
    smallParentId = await createTask({
      title: "Anchor parent 2",
      status: "review",
      sortKey: "0000000000000002",
    });
    for (let i = 0; i < 2; i++) {
      await createTask({
        title: `Anchor small kid ${i}`,
        links: [{ taskId: smallParentId, type: "parent" }],
      });
    }
    for (let i = 0; i < 10; i++) {
      await createTask({
        title: `Anchor filler ${i}`,
        status: "review",
        sortKey: String(3 + i).padStart(16, "0"),
      });
    }
    bottomParentId = await createTask({
      title: "Anchor parent 30",
      status: "review",
      sortKey: "0000000000000020",
    });
    for (let i = 0; i < 30; i++) {
      await createTask({
        title: `Anchor kid ${i}`,
        links: [{ taskId: bottomParentId, type: "parent" }],
      });
    }

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 1000 },
    });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable */
      }
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board article.task-card", {
      timeout: 15_000,
    });
    await page.evaluate(() => {
      const strip = [...document.querySelectorAll("*")].find(
        (e) =>
          (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 50,
      ) as HTMLElement | undefined;
      if (strip) strip.scrollLeft = 999999;
    });
  }, 120_000);

  afterEach(async () => {
    await dismissPopover();
    guard.assertNoErrors();
  });

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("opens beside its chip inside the viewport and renders every child with internal scrolling", async () => {
    // Step: a many-child popover opens adjacent to its chip, inside the viewport.
    {
      const { chip, pop, viewport } = await hoverChip(bottomParentId);
      const belowGap = pop.top - chip.bottom;
      const aboveGap = chip.top - pop.bottom;
      const adjacent =
        (belowGap >= 2 && belowGap <= 14) || (aboveGap >= 2 && aboveGap <= 260);
      expect(adjacent).toBe(true);
      expect(pop.top).toBeGreaterThan(24);
      expect(pop.top).toBeGreaterThanOrEqual(0);
      expect(pop.left).toBeGreaterThanOrEqual(0);
      expect(pop.right).toBeLessThanOrEqual(viewport.w);
      expect(pop.bottom).toBeLessThanOrEqual(viewport.h);
      const overlapsChip = pop.left <= chip.right && pop.right >= chip.left;
      const clampedRight = viewport.w - pop.right <= 10;
      expect(overlapsChip || clampedRight).toBe(true);
    }
    await dismissPopover();

    // Step: a 2-child popover opens directly below its chip.
    {
      const { chip, pop, viewport } = await hoverChip(smallParentId);
      const gap = pop.top - chip.bottom;
      expect(gap).toBeGreaterThanOrEqual(2);
      expect(gap).toBeLessThanOrEqual(14);
      expect(pop.left).toBeLessThanOrEqual(chip.left + 2);
      expect(pop.right).toBeGreaterThanOrEqual(chip.left);
      expect(pop.right).toBeLessThanOrEqual(viewport.w);
    }
    await dismissPopover();

    // Step: every child is rendered and the list scrolls internally — no +N more.
    {
      await page.setViewportSize({ width: 1280, height: 1000 });
      const m = await measureRows(topParentId);
      expect(m.totalRows).toBe(42);
      expect(m.listScrollable).toBe(true);
      expect(m.fullyVisibleRows).toBeGreaterThanOrEqual(20);
      expect(m.moreVisible).toBe(false);
      expect(m.partialRows).toBeLessThanOrEqual(1);
      expect(m.popover.top).toBeGreaterThanOrEqual(0);
      expect(m.popover.bottom).toBeLessThanOrEqual(m.viewport.h);
    }
    await dismissPopover();

    // Step: on a short screen the popover scrolls internally, still rendering every child.
    {
      await page.setViewportSize({ width: 1280, height: 600 });
      const m = await measureRows(topParentId);
      expect(m.popover.bottom).toBeLessThanOrEqual(m.viewport.h);
      expect(m.popover.top).toBeGreaterThanOrEqual(0);
      expect(m.totalRows).toBe(42);
      expect(m.moreVisible).toBe(false);
    }
  }, 120_000);
});
