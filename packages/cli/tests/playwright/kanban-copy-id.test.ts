/**
 * Copy-id pill pin (owner report: "Copy id doesn't work anymore").
 *
 * The card's copy affordance is a `.kb-task-action` pill: `opacity: 0;
 * pointer-events: none` at rest, revealed ONLY by
 * `.task-card:hover .kb-task-action:not(.card-copy-id--child)`. Two things
 * could therefore be broken and only a real browser tells them apart:
 *   (a) the reveal rule no longer matches the card's DOM (the pill is
 *       unclickable — the click never lands), or
 *   (b) the click lands but the clipboard write fails and nothing says so
 *       (the button still flips to a green check, so the user believes it
 *       copied an empty clipboard).
 *
 * This spec drives the REAL board: hover the card, assert the pill is
 * actually revealed (opacity 1, pointer-events auto), click it, and read the
 * clipboard BACK. It also pins the failure path: when the clipboard refuses,
 * the affordance must say so instead of showing the copied check.
 *
 * Hermetic: seeds its own scratch project under /tmp, boots the board on an
 * ephemeral port, closes it afterwards.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { guardContext, type ErrorGuard } from "./error-guard";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { openTaskByTitle } from "./kanban-helpers.js";
import { createTask } from "../../src/core/tasks.js";

let BASE = "";
const TEMP_PREFIX = "copy-id-pw-";

describe("copy-id pill actually copies the task id", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let taskId: string;
  let guard: ErrorGuard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
    const task = createTask(tempDir, {
      title: "Copy id from this card",
      description: "seeded by kanban-copy-id.test.ts",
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
    // A secure origin (localhost) with the clipboard granted is the BEST case
    // for this affordance. If it fails here it fails everywhere.
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: BASE,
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
    await page.evaluate(() => navigator.clipboard.writeText("SENTINEL-NOT-COPIED"));
  });

  // The failure-path test deliberately makes the clipboard refuse; the app must
  // report that in the UI, not by throwing. A console error here is a real bug.
  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[tasks.copy-task-id] reveals the pill on card hover (the reveal selector still matches)", async () => {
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
  });

  it("the detail panel's copy pill is pressable (no .task-card ancestor to reveal it)", async () => {
    // The owner's report carries element text = a task id, i.e. the ID tile in
    // the open detail panel. There is no `.task-card` ancestor there, so the
    // shared `.kb-task-action` reveal can never fire: the pill must be
    // pressable on its own, not depend on a hover rule it cannot match.
    await openTaskByTitle(page, "Copy id from this card");
    const pill = page.locator('#dp-id [data-role="copy-id"]');
    await pill.waitFor({ state: "visible", timeout: 8_000 });

    const shape = await pill.evaluate((el) => {
      const s = getComputedStyle(el);
      return { opacity: s.opacity, pointerEvents: s.pointerEvents };
    });
    expect(shape).toEqual({ opacity: "1", pointerEvents: "auto" });

    await pill.click();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toBe(taskId);
  });

  it("[tasks.copy-task-id] puts the task id on the clipboard when the pill is clicked", async () => {
    const card = page.locator(`article.task-card[data-task-id="${taskId}"]`);
    const pill = card.locator('[data-role="copy-id"]');
    await card.hover();
    await pill.click();

    // The clipboard is the product contract — not the check icon.
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toBe(taskId);
  });

  it("[tasks.copy-task-id] says so when the clipboard refuses, instead of lying with a check", async () => {
    // Simulate the insecure-origin / denied-permission reality: the async
    // clipboard API is unavailable AND the legacy execCommand path reports a
    // failed copy (returns false). This is the shape a LAN `http://192.168.…`
    // board and a locked-down hosted origin both produce.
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
    // And it must name the failure to assistive tech / on hover too.
    expect(`${state.label} ${state.title}`.toLowerCase()).toContain("fail");
  });
});
