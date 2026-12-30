/**
 * Playwright e2e — feature `kanban-board.done-lane-never-lies`:
 * Done shows the first page, says how many more exist, and offers no paging.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

let BASE = "";
let API = "";
const DONE_COUNT = 22;
const TODO_COUNT = 20;
const doneTitles: string[] = [];

describe("done lane truthfulness", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function seed(title: string, status: string): Promise<void> {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, selector: "/", status }),
    });
    expect(res.ok).toBe(true);
  }

  async function doneCardTitles(): Promise<string[]> {
    return page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-column-id="done"] article.task-card',
        ),
      ].map((card) => (card.textContent ?? "").trim()),
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "done-lane-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    for (let i = 0; i < DONE_COUNT; i++) {
      const title = `Done cap task ${String(i).padStart(2, "0")}`;
      doneTitles.push(title);
      await seed(title, "done");
    }
    for (let i = 0; i < TODO_COUNT; i++) {
      await seed(`Todo scroll task ${String(i).padStart(2, "0")}`, "todo");
    }

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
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
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      () => {
        const done = document.querySelectorAll(
          '[data-column-id="done"] article.task-card',
        ).length;
        return done > 0 && done < 22;
      },
      undefined,
      { timeout: 15_000 },
    );
  }, 120_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("renders the first page behind a +N chip, search reaches older done tasks, and other lanes scroll every card", async () => {
    // Step: first page behind a +N more chip, with no pagination controls.
    const rendered = await doneCardTitles();
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(DONE_COUNT);

    const chip = await page.textContent(
      '[data-column-id="done"] [data-fit-chip]',
    );
    expect(chip).toMatch(/\+\d+ more/);

    const paging = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-column-id="done"] button, [data-column-id="done"] nav',
        ),
      ].filter((el) =>
        /next|previous|prev|page\s*\d|pagination/i.test(
          `${el.textContent ?? ""} ${el.getAttribute("aria-label") ?? ""}`,
        ),
      ).length,
    );
    expect(paging).toBe(0);

    // Step: search still surfaces a Done task hidden behind the +N more chip.
    const hiddenTitle = doneTitles.find(
      (title) => !rendered.some((text) => text.includes(title)),
    );
    expect(hiddenTitle).toBeDefined();

    await page.fill("#global-search", hiddenTitle!);
    await expect
      .poll(async () => {
        const titles = await doneCardTitles();
        return titles.some((text) => text.includes(hiddenTitle!));
      }, { timeout: 8_000 })
      .toBe(true);
    await page.fill("#global-search", "");

    // Step: non-done lanes render every card and keep scrolling (no chip).
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document.querySelectorAll(
                '[data-column-id="todo"] article.task-card',
              ).length,
          ),
        { timeout: 10_000 },
      )
      .toBe(TODO_COUNT);

    const report = await page.evaluate(() => {
      const column = document.querySelector<HTMLElement>(
        '[data-column-id="todo"] .column-scroll',
      );
      const chip = document.querySelector(
        '[data-column-id="todo"] [data-fit-chip]',
      );
      let scrolled = false;
      if (column && column.scrollHeight > column.clientHeight + 1) {
        column.scrollTop = column.scrollHeight;
        scrolled = column.scrollTop > 0;
      }
      return { chip: !!chip, scrolled };
    });
    expect(report.chip).toBe(false);
    expect(report.scrolled).toBe(true);
  }, 60_000);
});
