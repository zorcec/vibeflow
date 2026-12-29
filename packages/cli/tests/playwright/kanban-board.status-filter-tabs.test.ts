/**
 * Playwright e2e — feature `kanban-board.status-filter-tabs`:
 * the filter bar offers All, Todo, In Progress and Review, and they narrow the board.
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

describe("kanban status filter tabs", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function createTask(title: string, status: string): Promise<void> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, selector: "/", status }),
    });
    expect(r.ok).toBe(true);
  }

  async function cardTitles(): Promise<string[]> {
    return page.evaluate(() =>
      [...document.querySelectorAll("#kanban-board article.task-card")]
        .map((card) => (card.textContent ?? "").trim()),
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "status-filter-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    await createTask("Todo filter target", "todo");
    await createTask("In progress filter target", "in-progress");
    await createTask("Review filter target", "review");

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
      () => document.querySelectorAll("article.task-card").length === 3,
      { timeout: 10_000 },
    );
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("shows All, Todo, In Progress and Review filter tabs", async () => {
    const tabTexts = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button[data-status]")].map(
        (b) => b.textContent?.trim() ?? "",
      ),
    );
    expect(tabTexts.some((t) => t.startsWith("All"))).toBe(true);
    expect(tabTexts.some((t) => t.startsWith("Todo"))).toBe(true);
    expect(tabTexts.some((t) => t.startsWith("In Progress"))).toBe(true);
    expect(tabTexts.some((t) => t.startsWith("Review"))).toBe(true);
  });

  it("clicking Todo narrows the board to todo tasks", async () => {
    await page.click("button[data-status='todo']");
    await expect
      .poll(async () => {
        const titles = await cardTitles();
        return (
          titles.length === 1 && titles[0]?.includes("Todo filter target")
        );
      }, { timeout: 5_000 })
      .toBe(true);
  });

  it("clicking All restores all tasks", async () => {
    await page.click("button[data-status='todo']");
    await expect
      .poll(async () => (await cardTitles()).length, { timeout: 5_000 })
      .toBe(1);
    await page.click("button[data-status='all']");
    await expect
      .poll(async () => (await cardTitles()).length, { timeout: 5_000 })
      .toBe(3);
  });
});
