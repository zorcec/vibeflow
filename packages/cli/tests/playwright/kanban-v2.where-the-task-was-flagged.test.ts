/**
 * Playwright e2e — feature `kanban-v2.where-the-task-was-flagged`:
 * the v2 task panel names the file, line and component a task was written on
 * (or its CSS selector / selector when that is all it has), and shows no source
 * row when the task has none.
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

describe("v2 task panel shows where the task was flagged", () => {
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

  async function openV2TaskByTitle(title: string): Promise<void> {
    await page.goto(`${BASE}/v2/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".vf2");
    await page.waitForFunction(
      (wanted) =>
        [...document.querySelectorAll(".v2-task-card")].some((card) =>
          (card.textContent ?? "").includes(wanted),
        ),
      title,
      { timeout: 10_000 },
    );
    await page.evaluate((wanted) => {
      const card = [...document.querySelectorAll(".v2-task-card")].find(
        (candidate) => (candidate.textContent ?? "").includes(wanted),
      ) as HTMLElement | undefined;
      card?.click();
    }, title);
    await page.waitForSelector("#v2-detail-panel.is-open");
    await page.waitForSelector('[data-role="v2-meta-grid"]');
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "v2-where-flagged-pw-"));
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

  it("v2 source meta row shows component/file:line:col, selector fallback, and hidden state", async () => {
    // Step: shows component and file:line:col when the task has source info
    {
      const title = `V2 task with source info ${Date.now()}`;
      await createTask({
        title,
        description: "Test",
        selector: "#submit-btn",
        file: "/src/components/SubmitButton.tsx",
        line: 42,
        col: 7,
        component: "SubmitButton",
      });
      await openV2TaskByTitle(title);

      const source = await page.evaluate(() => {
        const row = document.querySelector('[data-role="v2-meta-source"]');
        const location = row?.querySelector(
          '[data-role="v2-source-location"]',
        );
        return {
          text: row?.textContent ?? "",
          locationTitle: location?.getAttribute("title") ?? "",
        };
      });
      expect(source.text).toContain("SubmitButton");
      expect(source.text).toContain("SubmitButton.tsx:42:7");
      expect(source.locationTitle).toContain("#submit-btn");
    }

    // Step: falls back to the selector when the task has no file or component
    {
      const title = `V2 task with selector only ${Date.now()}`;
      await createTask({
        title,
        description: "Selector only",
        selector: "#promo-field",
      });
      await openV2TaskByTitle(title);

      const rowText = await page.evaluate(
        () =>
          document.querySelector('[data-role="v2-meta-source"]')?.textContent ??
          "",
      );
      expect(rowText).toContain("#promo-field");
    }

    // Step: prefers cssSelector and renders its selector text literally
    {
      const title = `V2 task with css selector ${Date.now()}`;
      const cssSelector = `#promo-field > button[data-role="cta"]`;
      await createTask({
        title,
        description: "CSS selector only",
        selector: "/",
        cssSelector,
      });
      await openV2TaskByTitle(title);

      const row = await page.evaluate(() => {
        const location = document.querySelector(
          '[data-role="v2-source-location"]',
        );
        return {
          text: location?.textContent ?? "",
          title: location?.getAttribute("title") ?? "",
        };
      });
      expect(row.text).toBe(cssSelector);
      expect(row.title).toContain(cssSelector);
    }

    // Step: cssSelector wins when a task carries both selector fields
    {
      const title = `V2 task with both selectors ${Date.now()}`;
      await createTask({
        title,
        description: "Both selectors",
        selector: "#fallback-selector",
        cssSelector: "#preferred-css",
      });
      await openV2TaskByTitle(title);

      const rowText = await page.evaluate(
        () =>
          document.querySelector('[data-role="v2-source-location"]')
            ?.textContent ?? "",
      );
      expect(rowText).toContain("#preferred-css");
      expect(rowText).not.toContain("#fallback-selector");
    }

    // Step: hides the source row when the task has no source info
    {
      const title = `V2 task without source ${Date.now()}`;
      await createTask({ title, description: "No source", selector: "/" });
      await openV2TaskByTitle(title);

      const rowCount = await page.evaluate(
        () =>
          document.querySelectorAll('[data-role="v2-meta-source"]').length,
      );
      expect(rowCount).toBe(0);
    }
  }, 120000);
});
