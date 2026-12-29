/**
 * Playwright e2e — the local classic/v2 design switch.
 *
 * Legacy `/kanban` must offer a visible banner linking to `/v2/kanban` while
 * keeping the board query, task path (and tab) and non-task hash. The new
 * `/v2/kanban` must offer a "Back to classic" header link that keeps the same
 * context on the way back. Both clicks send a `kanban_design_switch` payload
 * with only the fixed `{from, to}` pair to the local server endpoint, which
 * enforces telemetry opt-out server-side (204 when disabled).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

let tempDir = "";
let board: BootedBoard;
let base = "";
let taskId = "";
let browser: Browser;
let context: BrowserContext;
let guard: ErrorGuard;
let switchPayloads: Array<Record<string, unknown>> = [];

async function createTask(title: string): Promise<string> {
  const res = await fetch(`${base}/api/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, selector: "/" }),
  });
  const body = (await res.json()) as { task?: { id: string } };
  if (!body.task) throw new Error(`create failed: ${JSON.stringify(body)}`);
  return body.task.id;
}

async function openLegacy(path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#kanban-board", { timeout: 15_000 });
  return page;
}

async function openV2(path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".vf2", { timeout: 15_000 });
  return page;
}

describe("local kanban design switch", () => {
  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-design-switch-"));
    board = await bootBoard(undefined, {
      open: false,
      projectDir: tempDir,
    });
    base = `http://localhost:${board.port}`;
    taskId = await createTask("Design switch target");

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable — the test only exercises the banner/link */
      }
    });
    context.on("request", (request) => {
      if (!request.url().endsWith("/api/client-kanban-switch")) return;
      try {
        const parsed: unknown = JSON.parse(request.postData() ?? "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          switchPayloads.push(parsed as Record<string, unknown>);
        }
      } catch {
        /* malformed payload is covered by the assertions below */
      }
    });
    guard = guardContext(context);
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    switchPayloads = [];
  });

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await board?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("classic /kanban shows the v2 banner, preserves query/task/tab and tracks the switch", async () => {
    const page = await openLegacy(
      `/kanban/${taskId}/activity?board=alpha#keep`,
    );
    try {
      const link = page.locator("#design-switch-banner-link");
      expect(await link.isVisible()).toBe(true);
      expect(await link.getAttribute("href")).toBe(
        `/v2/kanban/${taskId}/activity?board=alpha#keep`,
      );

      // The banner is in flow above the board — it never overlaps it.
      const boxes = await page.evaluate(() => {
        const banner = document
          .getElementById("design-switch-banner")
          ?.getBoundingClientRect();
        const board = document
          .getElementById("kanban-board")
          ?.getBoundingClientRect();
        return banner && board
          ? { bannerBottom: banner.bottom, boardTop: board.top }
          : null;
      });
      expect(boxes).not.toBeNull();
      expect(boxes!.bannerBottom).toBeLessThanOrEqual(boxes!.boardTop + 1);

      await link.click();
      await page.waitForSelector(".vf2", { timeout: 15_000 });
      await page.waitForSelector(".v2-detail.is-open", { timeout: 15_000 });
      expect(await page.evaluate(() => window.location.pathname)).toBe(
        `/v2/kanban/${taskId}/activity`,
      );
      expect(await page.evaluate(() => window.location.search)).toBe(
        "?board=alpha",
      );
      expect(await page.locator("#v2-detail-panel").textContent()).toContain(
        "Design switch target",
      );
      await expect
        .poll(() => switchPayloads.length, { timeout: 5_000 })
        .toBe(1);
      expect(switchPayloads[0]).toEqual({ from: "legacy", to: "v2" });
      expect(Object.keys(switchPayloads[0]).sort()).toEqual(["from", "to"]);
    } finally {
      await page.close();
    }
  }, 60_000);

  it("/v2/kanban shows the Back to classic link with preserved context and tracks the switch", async () => {
    const page = await openV2(
      `/v2/kanban/${taskId}/activity?board=alpha#keep`,
    );
    try {
      const back = page.locator("#back-to-classic");
      expect(await back.isVisible()).toBe(true);
      expect(await back.getAttribute("href")).toBe(
        `/kanban/${taskId}/activity?board=alpha#keep`,
      );

      await back.click();
      await page.waitForSelector("#kanban-board", { timeout: 15_000 });
      await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
      expect(await page.evaluate(() => window.location.pathname)).toBe(
        `/kanban/${taskId}/activity`,
      );
      expect(await page.evaluate(() => window.location.search)).toBe(
        "?board=alpha",
      );
      await expect
        .poll(() => page.locator("#dp-title").inputValue(), { timeout: 5_000 })
        .toBe("Design switch target");
      await expect
        .poll(() => switchPayloads.length, { timeout: 5_000 })
        .toBe(1);
      expect(switchPayloads[0]).toEqual({ from: "v2", to: "legacy" });
    } finally {
      await page.close();
    }
  }, 60_000);

  it("classic /kanban banner dismisses and stays visible on mobile", async () => {
    const page = await openLegacy("/kanban");
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.locator("#design-switch-banner").isVisible()).toBe(true);
      expect(
        await page.locator("#design-switch-banner-link").isVisible(),
      ).toBe(true);
      await page.locator("#design-switch-banner-dismiss").click();
      expect(await page.locator("#design-switch-banner").count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
