/**
 * Playwright e2e — feature `kanban-board.search-narrows-to-the-exact-set`:
 * search shows exactly the matching cards, and clearing it restores every card.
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

describe("kanban search narrows to the exact matching set", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function createTask(title: string): Promise<void> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, selector: "/", status: "todo" }),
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
    tempDir = mkdtempSync(join(tmpdir(), "search-exact-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    await createTask("Alpha needle unique-one");
    await createTask("Beta needle unique-two");
    await createTask("Gamma other unique-three");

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

  it("shows exactly the cards whose title matches the query", async () => {
    await page.fill("#global-search", "unique-one");
    await expect
      .poll(async () => {
        const titles = await cardTitles();
        return titles.length === 1 && titles[0]?.includes("Alpha needle unique-one");
      }, { timeout: 5_000 })
      .toBe(true);
  });

  it("shows zero cards for a query that matches nothing", async () => {
    await page.fill("#global-search", "no-such-task-zzz");
    await expect
      .poll(async () => (await cardTitles()).length, { timeout: 5_000 })
      .toBe(0);
    expect(await page.locator("#kanban-board").isVisible()).toBe(true);
  });

  it("clearing the search restores every card", async () => {
    await page.fill("#global-search", "no-such-task-zzz");
    await expect
      .poll(async () => (await cardTitles()).length, { timeout: 5_000 })
      .toBe(0);
    await page.fill("#global-search", "");
    await expect
      .poll(async () => (await cardTitles()).length, { timeout: 5_000 })
      .toBe(3);
  });
});
