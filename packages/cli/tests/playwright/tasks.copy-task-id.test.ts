/**
 * Playwright e2e — feature `tasks.copy-task-id`:
 * hover reveals the copy pill, clicking copies the task id, and a refused
 * clipboard says so instead of showing a false success check.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { openTaskByTitle } from "./kanban-helpers.js";
import { createTask } from "../../src/core/tasks.js";

let BASE = "";

describe("copy-id pill actually copies the task id", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let taskId: string;
  let guard: ErrorGuard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "copy-id-pw-"));
    const task = createTask(tempDir, {
      title: "Copy id from this card",
      description: "seeded by tasks.copy-task-id.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    taskId = task.id;

    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: BASE,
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
    await page.waitForSelector(
      `article.task-card[data-task-id="${taskId}"]`,
      { timeout: 15_000 },
    );
  }, 60_000);

  beforeEach(async () => {
    await context.clearPermissions();
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: BASE,
    });
    await page.evaluate(() =>
      navigator.clipboard.writeText("SENTINEL-NOT-COPIED"),
    );
  });

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("the copy-id pill reveals on hover, copies the task id and reports a clipboard refusal", async () => {
    // Step: reveals the pill on card hover
    {
    const card = page.locator(`article.task-card[data-task-id="${taskId}"]`);
    const pill = card.locator('[data-role="copy-id"]');
    await pill.waitFor({ state: "attached" });

    const resting = await pill.evaluate((el) => {
      const s = getComputedStyle(el);
      return { opacity: s.opacity, pointerEvents: s.pointerEvents };
    });
    expect(resting).toEqual({ opacity: "0", pointerEvents: "none" });

    await card.hover();
    await page.waitForFunction(
      (id) => {
        const el = document.querySelector(
          `article.task-card[data-task-id="${id}"] [data-role="copy-id"]`,
        );
        if (!el) return false;
        const s = getComputedStyle(el);
        return s.opacity === "1" && s.pointerEvents !== "none";
      },
      taskId,
      { timeout: 5_000 },
    );
    }

    // Step: the detail panel's copy pill is pressable
    {
    await openTaskByTitle(page, "Copy id from this card");
    const pill = page.locator('#dp-id [data-role="copy-id"]');
    await pill.waitFor({ state: "visible", timeout: 8_000 });

    const shape = await pill.evaluate((el) => {
      const s = getComputedStyle(el);
      return { opacity: s.opacity, pointerEvents: s.pointerEvents };
    });
    expect(shape).toEqual({ opacity: "1", pointerEvents: "auto" });

    await pill.click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      taskId,
    );
    }

    // Step: puts the task id on the clipboard when the pill is clicked
    {
    const card = page.locator(`article.task-card[data-task-id="${taskId}"]`);
    const pill = card.locator('[data-role="copy-id"]');
    await card.hover();
    await pill.click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      taskId,
    );
    }

    // Step: says so when the clipboard refuses, instead of lying with a check
    {
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: undefined,
      });
      document.execCommand = () => false;
    });

    const card = page.locator(`article.task-card[data-task-id="${taskId}"]`);
    const pill = card.locator('[data-role="copy-id"]');
    await card.hover();
    await pill.click();
    await page.waitForTimeout(300);

    const state = await pill.evaluate((el) => ({
      copied: el.getAttribute("data-copied"),
      failed: el.getAttribute("data-copy-failed"),
      label: el.getAttribute("aria-label"),
      title: el.getAttribute("title"),
    }));
    expect(state.copied, "a failed copy must NOT claim success").toBeNull();
    expect(state.failed, "a failed copy must be visible").toBe("true");
    expect(`${state.label} ${state.title}`.toLowerCase()).toContain("fail");
    }
  }, 120000);
});
