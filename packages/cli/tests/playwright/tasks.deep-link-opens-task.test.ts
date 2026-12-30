/**
 * Playwright e2e — feature `tasks.deep-link-opens-task`:
 * a bare task link `/kanban/<id>` opens that task on Details and keeps the
 * canonical path; tab slugs reload in the same pane; unknown ids fall back to
 * the plain board.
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

describe("kanban deep links open the right task and tab", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let taskId = "";

  async function createTask(title: string): Promise<string> {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, selector: "/" }),
    });
    const body = (await res.json()) as { task?: { id: string } };
    if (!body.task) throw new Error(`create failed: ${JSON.stringify(body)}`);
    return body.task.id;
  }

  async function openDeepLink(path: string): Promise<void> {
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
  }

  function paneVisible(id: string): Promise<boolean> {
    return page.locator(`#${id}`).isVisible();
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-deeplink-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    taskId = await createTask("Deep link target task");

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

  it("opens a bare task link on Details, honors tab slugs, and falls back to the plain board for unknown targets", async () => {
    // Step: a bare task link opens the panel on Details and keeps the canonical path.
    await openDeepLink(`/kanban/${taskId}`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-details-pane")).toBe(true);
    expect(await paneVisible("dp-activity-pane")).toBe(false);
    expect(await paneVisible("dp-files-pane")).toBe(false);
    await expect
      .poll(() => page.locator("#dp-title").inputValue(), { timeout: 5_000 })
      .toBe("Deep link target task");
    expect(await page.evaluate(() => window.location.pathname)).toBe(
      `/kanban/${taskId}`,
    );

    // Step: the tab slugs open their own panes, and reload lands there again.
    await openDeepLink(`/kanban/${taskId}/activity`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-activity-pane")).toBe(true);
    expect(await paneVisible("dp-details-pane")).toBe(false);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-activity-pane")).toBe(true);
    expect(await page.evaluate(() => window.location.pathname)).toBe(
      `/kanban/${taskId}/activity`,
    );

    await openDeepLink(`/kanban/${taskId}/files`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-files-pane")).toBe(true);
    expect(await paneVisible("dp-details-pane")).toBe(false);

    // Step: an unknown tab slug still opens the task, then normalises the URL.
    await openDeepLink(`/kanban/${taskId}/not-a-tab`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-details-pane")).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.location.pathname), {
        timeout: 5_000,
      })
      .toBe(`/kanban/${taskId}`);

    // Step: a well-formed id that names no task renders the plain board.
    const missing = "0".repeat(30);
    await openDeepLink(`/kanban/${missing}`);
    await expect
      .poll(() => page.locator("#detail-panel").count(), { timeout: 5_000 })
      .toBe(0);
    expect(await page.locator("#kanban-board").isVisible()).toBe(true);

    // Step: a malformed path renders the board and normalises back to /kanban.
    await openDeepLink("/kanban/not-a-task-id");
    await expect
      .poll(() => page.locator("#detail-panel").count(), { timeout: 5_000 })
      .toBe(0);
    expect(await page.locator("#kanban-board").isVisible()).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.location.pathname), {
        timeout: 5_000,
      })
      .toBe("/kanban");
  }, 120_000);
});
