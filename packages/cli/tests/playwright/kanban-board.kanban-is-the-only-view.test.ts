/**
 * Playwright e2e — feature `kanban-board.kanban-is-the-only-view`:
 * kanban is the only view — there is no Board/List/Compact toggle.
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

describe("kanban is the only board view", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "kanban-only-view-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "ONLY-VIEW-task",
        description: "ONLY-VIEW-DESCRIPTION",
        selector: "/",
        status: "todo",
      }),
    });
    expect(res.ok).toBe(true);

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
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("renders full kanban cards with no Board/Compact/List view toggle", async () => {
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
    expect(await page.locator('[title="Board view"]').count()).toBe(0);
    expect(await page.locator('[title="Compact view"]').count()).toBe(0);
    expect(await page.locator('[title="List view"]').count()).toBe(0);
    expect(await page.locator(".kb-view-toggle").count()).toBe(0);
    expect(await page.locator("#kanban-list-view").count()).toBe(0);
    await page.waitForFunction(
      () =>
        (document.body.textContent ?? "").includes("ONLY-VIEW-DESCRIPTION"),
      { timeout: 5_000 },
    );
  });
});
