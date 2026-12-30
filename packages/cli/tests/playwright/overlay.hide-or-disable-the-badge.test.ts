/**
 * Playwright e2e — feature `overlay.hide-or-disable-the-badge`:
 * the corner badge can be hidden and brought back from the context menu, or
 * disabled entirely so the overlay host is removed from the page.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const FIXTURE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Badge fixture</title>
  <style>
    body { font-family: sans-serif; background: #0f172a; color: #e2e8f0; }
  </style>
</head>
<body>
  <nav data-vibeflow-id="main-nav">Main Navigation</nav>
  <main data-vibeflow-id="main-content">
    <h1 data-vibeflow-id="hero-title">Badge fixture</h1>
    <button data-vibeflow-id="cta-button">Primary Action</button>
  </main>
</body>
</html>`;

describe("overlay badge hide / show / disable", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function shadowExists(sel: string): Promise<boolean> {
    return page.evaluate((s) => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      return !!(host?.shadowRoot?.querySelector(s));
    }, sel);
  }

  async function rightClickTrigger(): Promise<void> {
    const pos = await page.evaluate(() => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      const trigger = host?.shadowRoot?.querySelector(
        ".vibeflow-corner-trigger",
      ) as HTMLElement | null;
      const rect = trigger?.getBoundingClientRect();
      return rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : null;
    });
    expect(pos).not.toBeNull();
    await page.mouse.click(pos!.x, pos!.y, { button: "right" });
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !!host?.shadowRoot?.querySelector(
          ".vibeflow-trigger-ctx-menu",
        );
      },
      undefined,
      { timeout: 2_000 },
    );
  }

  async function menuHasTexts(menuSelector: string, texts: string[]) {
    return page.evaluate(
      ({ menuSelector, texts }) => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        const menu = host?.shadowRoot?.querySelector(menuSelector);
        const labels = [...(menu?.querySelectorAll("button") ?? [])].map(
          (b) => b.textContent ?? "",
        );
        return texts.every((text) => labels.some((label) => label.includes(text)));
      },
      { menuSelector, texts },
    );
  }

  async function clickMenuButton(menuSelector: string, label: string) {
    await page.evaluate(
      ({ menuSelector, label }) => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        const menu = host?.shadowRoot?.querySelector(menuSelector);
        const btn = [...(menu?.querySelectorAll("button") ?? [])].find((b) =>
          (b.textContent ?? "").includes(label),
        ) as HTMLElement | undefined;
        btn?.click();
      },
      { menuSelector, label },
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "overlay-badge-pw-"));
    writeFileSync(join(tempDir, "index.html"), FIXTURE_HTML, "utf-8");
    instance = await bootBoard(join(tempDir, "index.html"), { open: false });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`http://localhost:${instance.port}`);
    await page.waitForFunction(
      () =>
        !!(document.querySelector("#vibeflow-studio-root") as HTMLElement)
          ?.shadowRoot,
      undefined,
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

  it("the corner badge hides, comes back from the menu and can be disabled entirely", async () => {
    // Step: right-clicking the corner trigger offers Hide Vibeflow and Disable Vibeflow
    {
    await rightClickTrigger();
    expect(
      await menuHasTexts(".vibeflow-trigger-ctx-menu", [
        "Hide Vibeflow",
        "Disable Vibeflow",
      ]),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await page.click("body");
    }

    // Step: clicking Hide Vibeflow hides the corner trigger
    {
    expect(await shadowExists(".vibeflow-corner-trigger")).toBe(true);
    await rightClickTrigger();
    await clickMenuButton(".vibeflow-trigger-ctx-menu", "Hide Vibeflow");
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !host?.shadowRoot?.querySelector(".vibeflow-corner-trigger");
      },
      undefined,
      { timeout: 2_000 },
    );
    expect(await shadowExists(".vibeflow-corner-trigger")).toBe(false);
    }

    // Step: right-clicking a page element shows Show Vibeflow and brings the badge back
    {
    await page.click('[data-vibeflow-id="main-nav"]', { button: "right" });
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !!host?.shadowRoot?.querySelector(".vibeflow-context-menu");
      },
      undefined,
      { timeout: 2_000 },
    );
    expect(
      await menuHasTexts(".vibeflow-context-menu", ["Show Vibeflow"]),
    ).toBe(true);
    await clickMenuButton(".vibeflow-context-menu", "Show Vibeflow");
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !!host?.shadowRoot?.querySelector(".vibeflow-corner-trigger");
      },
      undefined,
      { timeout: 2_000 },
    );
    expect(await shadowExists(".vibeflow-corner-trigger")).toBe(true);
    }

    // Step: clicking Disable Vibeflow removes the overlay host entirely
    {
    expect(await shadowExists(".vibeflow-corner-trigger")).toBe(true);
    await page.click('[data-vibeflow-id="main-nav"]', { button: "right" });
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !!host?.shadowRoot?.querySelector(".vibeflow-context-menu");
      },
      undefined,
      { timeout: 2_000 },
    );
    await clickMenuButton(".vibeflow-context-menu", "Disable Vibeflow");
    await page.waitForFunction(
      () => !document.getElementById("vibeflow-studio-root"),
      undefined,
      { timeout: 2_000 },
    );
    expect(
      await page.evaluate(() => !document.getElementById("vibeflow-studio-root")),
    ).toBe(true);

    await page.click('[data-vibeflow-id="main-nav"]', { button: "right" });
    await page.waitForTimeout(500);
    expect(
      await page.evaluate(() => {
        const host = document.getElementById(
          "vibeflow-studio-root",
        ) as HTMLElement | null;
        return !!host?.shadowRoot?.querySelector(".vibeflow-context-menu");
      }),
    ).toBe(false);
    }
  }, 180000);
});
