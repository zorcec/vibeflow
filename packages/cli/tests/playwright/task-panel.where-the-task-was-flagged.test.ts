/**
 * Playwright e2e — feature `task-panel.where-the-task-was-flagged`:
 * the panel names the file, line and component a task was written on — or
 * shows no source row when the task has none.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { openTaskByTitle } from "./kanban-helpers.js";

let BASE = "";
let API = "";

describe("task panel shows where the task was flagged", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function createTask(body: Record<string, unknown>): Promise<void> {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "/", ...body }),
    });
    const data = (await res.json()) as { success?: boolean };
    expect(data.success).toBe(true);
  }

  async function openBoardWith(title: string): Promise<void> {
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (wanted) =>
        [...document.querySelectorAll("article.task-card")].some((card) =>
          (card.textContent ?? "").includes(wanted),
        ),
      title,
      { timeout: 10_000 },
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "where-flagged-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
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

  it("the panel names the source location when present and hides it when absent", async () => {
    // Step: shows file/line/col/component when the task has source info
    {
    const title = `Task with source info ${Date.now()}`;
    await createTask({
      title,
      description: "Test",
      selector: "#submit-btn",
      file: "/src/components/SubmitButton.tsx",
      line: 42,
      col: 7,
      component: "SubmitButton",
    });
    await openBoardWith(title);
    await openTaskByTitle(page, title);

    const rowText = await page.evaluate(
      () => document.getElementById("dp-meta-row")?.textContent ?? "",
    );
    expect(rowText).toContain("SubmitButton.tsx");
    expect(rowText).toContain("42");
    expect(rowText).toContain("SubmitButton");
    }

    // Step: hides the source section when the task has no source info
    {
    const title = `Task without source ${Date.now()}`;
    await createTask({ title, description: "No source", selector: "/" });
    await openBoardWith(title);
    await openTaskByTitle(page, title);

    const pillCount = await page.evaluate(
      () => document.querySelectorAll("#dp-meta-row .dp-source-pill").length,
    );
    expect(pillCount).toBe(0);
    }
  }, 120000);
});
