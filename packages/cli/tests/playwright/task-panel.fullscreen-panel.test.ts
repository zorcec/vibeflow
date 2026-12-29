/**
 * Playwright e2e — feature `task-panel.fullscreen-panel`:
 * seeded `panelFullscreen: true` opens every task in a viewport-wide overlay;
 * the toggle restores the exact saved width; the flag persists across reloads;
 * X and Escape still close.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardPage, type ErrorGuard } from "./error-guard.js";

const PANEL_WIDTH = 500;

describe("fullscreen detail panel", () => {
  let browser: Browser;
  let tempDir: string;
  let instance: BootedBoard;
  let taskId: string;
  let BASE = "";
  let API = "";

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "#fullscreen-panel", ...body }),
    });
    const j = (await r.json()) as { task?: { id: string } };
    if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
    return j.task.id;
  }

  function seedSettings(settings: Record<string, unknown>): void {
    mkdirSync(join(tempDir, ".vibeflow"), { recursive: true });
    writeFileSync(
      join(tempDir, ".vibeflow", "settings.json"),
      JSON.stringify(settings, null, 2),
    );
  }

  async function openBoard(): Promise<{ page: Page; guard: ErrorGuard }> {
    const page = await browser.newPage();
    const guard = guardPage(page);
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.waitForFunction(
      (id) => !!document.querySelector(`[data-task-id="${id}"]`),
      taskId,
      { timeout: 15_000 },
    );
    await page.waitForTimeout(400);
    return { page, guard };
  }

  async function openPanel(page: Page): Promise<void> {
    await page.locator(`[data-task-id="${taskId}"]`).first().click();
    await page.waitForSelector("#detail-panel", { timeout: 10_000 });
    await page.waitForTimeout(400);
  }

  async function probeContainer(page: Page): Promise<{
    fullscreen: boolean;
    width: number;
    viewport: number;
    pressed: string | null;
    title: string | null;
  }> {
    return page.evaluate(() => {
      const el = document.getElementById("detail-panel-container");
      if (!el) throw new Error("no detail-panel-container");
      const toggle = document.getElementById("dp-fullscreen-toggle");
      return {
        fullscreen: el.classList.contains("fullscreen"),
        width: el.getBoundingClientRect().width,
        viewport: window.innerWidth,
        pressed: toggle?.getAttribute("aria-pressed") ?? null,
        title: toggle?.getAttribute("title") ?? null,
      };
    });
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "fullscreen-panel-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    taskId = await createTask({
      title: "FULLSCREEN PANEL CARD",
      status: "todo",
    });
    browser = await chromium.launch({ headless: true });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("opens fullscreen, restores exact width, persists, and closes with X/Escape", async () => {
    seedSettings({
      viewMode: "board",
      panelWidth: PANEL_WIDTH,
      panelFullscreen: true,
    });
    const { page, guard } = await openBoard();
    try {
      await openPanel(page);

      let probe = await probeContainer(page);
      expect(probe.fullscreen).toBe(true);
      expect(probe.pressed).toBe("true");
      expect(probe.title).toBe("Restore panel");
      expect(Math.abs(probe.width - probe.viewport)).toBeLessThan(2);

      const csrf = await page.evaluate(() =>
        document
          .querySelector('meta[name="csrf-token"]')
          ?.getAttribute("content"),
      );
      const post = await page.evaluate(async (token) => {
        const r = await fetch("/api/settings", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { "x-csrf-token": token } : {}),
          },
          body: JSON.stringify({ panelFullscreen: false, bogusKey: 1 }),
        });
        return { status: r.status, body: await r.json() };
      }, csrf);
      expect(post.status).toBe(200);
      expect(post.body.settings.panelFullscreen).toBe(false);
      expect(post.body.settings).not.toHaveProperty("bogusKey");

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("#kanban-board", { timeout: 15_000 });
      await page.waitForTimeout(400);
      if (await page.locator("#detail-panel").isVisible().catch(() => false)) {
        await page.keyboard.press("Escape");
        await page.waitForSelector("#detail-panel", {
          state: "detached",
          timeout: 5_000,
        });
      }

      await openPanel(page);
      probe = await probeContainer(page);
      expect(probe.fullscreen).toBe(false);
      expect(probe.pressed).toBe("false");
      expect(Math.abs(probe.width - PANEL_WIDTH)).toBeLessThan(2);

      await page.locator("#dp-fullscreen-toggle").click();
      await page.waitForTimeout(300);
      probe = await probeContainer(page);
      expect(probe.fullscreen).toBe(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("#kanban-board", { timeout: 15_000 });
      await page.waitForTimeout(400);
      if (await page.locator("#detail-panel").isVisible().catch(() => false)) {
        await page.keyboard.press("Escape");
        await page.waitForSelector("#detail-panel", {
          state: "detached",
          timeout: 5_000,
        });
      }
      await openPanel(page);
      probe = await probeContainer(page);
      expect(probe.fullscreen).toBe(true);
      expect(Math.abs(probe.width - probe.viewport)).toBeLessThan(2);

      await page.locator("#dp-close").click();
      await page.waitForSelector("#detail-panel", {
        state: "detached",
        timeout: 10_000,
      });
      await openPanel(page);
      expect((await probeContainer(page)).fullscreen).toBe(true);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#detail-panel", {
        state: "detached",
        timeout: 10_000,
      });
    } finally {
      guard.assertNoErrors();
      await page.close();
    }
  });
});
