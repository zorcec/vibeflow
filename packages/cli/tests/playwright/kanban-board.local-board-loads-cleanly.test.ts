/**
 * Playwright e2e — feature `kanban-board.local-board-loads-cleanly`:
 * the local board loads with no console errors/warnings, no CDN/assets 404,
 * and its lane container fills the viewport height.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

let BASE = "";

describe("local board loads cleanly", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  const consoleErrors: Array<{ type: string; text: string }> = [];
  const notFoundUrls: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "proto-smoke-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    page = await context.newPage();
    guard = guardContext(context);

    page.on("console", (msg) => {
      const type = msg.type();
      if (type === "error" || type === "warning") {
        const text = msg.text();
        if (
          !text.includes("ERR_FILE_NOT_FOUND") &&
          !text.includes("extension://") &&
          !text.includes("chrome-extension")
        ) {
          consoleErrors.push({ type, text });
        }
      }
    });

    page.on("response", (resp) => {
      if (resp.status() === 404 && !resp.url().includes("/ws")) {
        notFoundUrls.push(resp.url());
      }
    });

    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board", { timeout: 10_000 });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  }, 60_000);

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("loads without console errors or warnings, with no CDN or 404 assets, a mounted board and viewport-filling lanes", async () => {
    // Step: loads without console errors.
    const errors = consoleErrors.filter((m) => m.type === "error");
    expect(errors).toEqual([]);
    guard.assertNoErrors();

    // Step: loads without console warnings.
    const warnings = consoleErrors.filter((m) => m.type === "warning");
    expect(warnings).toEqual([]);

    // Step: does not load a tailwindcss CDN script.
    const noExternalTailwind = await page.evaluate(() => {
      const scripts = [
        ...document.querySelectorAll("script[src]"),
      ] as HTMLScriptElement[];
      const links = [
        ...document.querySelectorAll("link[href]"),
      ] as HTMLLinkElement[];
      const badScript = scripts.some(
        (s) =>
          s.src.includes("tailwindcss.com") || s.src.includes("cdn.tailwindcss"),
      );
      const badLink = links.some(
        (l) =>
          l.href.includes("tailwindcss.com") ||
          l.href.includes("cdn.tailwindcss"),
      );
      return !badScript && !badLink;
    });
    expect(noExternalTailwind).toBe(true);

    // Step: renders the React root with the kanban board.
    const rootHasChildren = await page.evaluate(() => {
      const root = document.getElementById("root");
      return root != null && root.children.length > 0;
    });
    expect(rootHasChildren).toBe(true);
    expect(await page.isVisible("#kanban-board")).toBe(true);

    // Step: lane container fills the viewport height (bottom == viewport bottom).
    const geom = await page.evaluate(() => {
      const board = document.querySelector("#kanban-board") as HTMLElement | null;
      const cols = [...document.querySelectorAll(".board-column")] as HTMLElement[];
      return {
        innerHeight: window.innerHeight,
        boardBottom: board?.getBoundingClientRect().bottom ?? null,
        laneBottoms: cols.map((c) => c.getBoundingClientRect().bottom),
        laneCount: cols.length,
        pageScrollHeight: document.documentElement.scrollHeight,
      };
    });
    expect(geom.laneCount).toBeGreaterThan(0);
    expect(
      Math.abs((geom.boardBottom ?? -1) - geom.innerHeight),
      `board bottom ${geom.boardBottom}px != viewport bottom ${geom.innerHeight}px`,
    ).toBeLessThanOrEqual(2);
    for (const bottom of geom.laneBottoms) {
      expect(Math.abs(bottom - geom.innerHeight)).toBeLessThanOrEqual(2);
    }
    expect(geom.pageScrollHeight).toBeLessThanOrEqual(geom.innerHeight + 1);

    // Step: has no 404 responses for page assets.
    expect(notFoundUrls).toEqual([]);
  }, 60_000);
});
