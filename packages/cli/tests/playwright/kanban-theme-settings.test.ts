/**
 * Playwright e2e — the Settings → Theme tab: staged preview, Apply commits,
 * Cancel rewinds, and the committed choice survives a reload.
 *
 * The switcher deliberately splits into three promises (see ThemeSwitcher's
 * header): selecting STAGES a DOM-only preview, Apply PERSISTS it, and every
 * dismissal (Cancel / X / Escape / backdrop) REWINDS to the value the modal
 * opened with. Only the storage write is asserted after a reload, so a theme
 * that "looks applied" but never lands — or one that leaks a cancelled preview
 * — fails here rather than in a customer's next session.
 *
 * Hermetic: own scratch project, own ephemeral port, torn down in `afterAll`.
 * Selectors are ids, roles and the `data-theme-option` attribute — no CSS classes.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { getFreePort } from "../ports.js";
import { guardContext, type ErrorGuard } from "./error-guard";

let PORT = 0;
let BASE = "";

let tempDir: string;
let instance: ServeInstance;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let guard: ErrorGuard;

const THEME_STORAGE_KEY = "vibeflow.kanban.theme";

function currentTheme(): Promise<string | null> {
  return page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
}

function storedTheme(): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), THEME_STORAGE_KEY);
}

async function openThemeTab(): Promise<void> {
  await page.click("#btn-settings");
  await page.waitForSelector("#settings-modal", { timeout: 5_000 });
  // The modal opens on Enforcement (owner order, ticket w0sph9e5); the Theme
  // tab only exists because the CLI kanban supplies the appearance slot.
  await page
    .locator("#settings-modal")
    .getByRole("button", { name: "Theme", exact: true })
    .click();
  await page.waitForSelector('[data-theme-option="dracula"]', {
    timeout: 5_000,
  });
}

async function dismissSettings(selector: string): Promise<void> {
  await page.click(selector);
  await page.waitForFunction(() => !document.getElementById("settings-modal"), {
    timeout: 5_000,
  });
}

describe("settings → theme: staged, committed, persisted (CLI)", () => {
  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-theme-pw-"));
    // Bounded retry on EADDRINUSE (pattern from kanban.test.ts).
    let lastErr: unknown;
    const opened: ServeInstance[] = [];
    for (let attempt = 0; attempt < 3 && !instance; attempt++) {
      try {
        PORT = await getFreePort();
        opened.push(
          await serve(undefined, {
            port: PORT,
            open: false,
            projectDir: tempDir,
          }),
        );
        instance = opened[opened.length - 1];
      } catch (err) {
        lastErr = err;
      }
    }
    if (!instance) {
      await Promise.all(opened.map((i) => i.close()));
      throw lastErr;
    }
    BASE = `http://localhost:${PORT}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      // No stored preference at boot: the board follows this scheme, so the
      // "no data-theme attribute" baseline below is exact.
      colorScheme: "dark",
    });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable: the tour will open and the specs below will say so */
      }
    });
    page = await context.newPage();
    guard = guardContext(context);

    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[board-ui.theme-preview] stages a preview, rewinds it on Cancel, and never stores the choice", async () => {
    expect(await currentTheme()).toBeNull();
    expect(await storedTheme()).toBeNull();

    await openThemeTab();
    await page.locator('[data-theme-option="dracula"]').click();

    // Staged: the DOM already previews it (live preview)…
    await expect.poll(currentTheme, { timeout: 5_000 }).toBe("dracula");
    await expect
      .poll(
        () =>
          page
            .locator('[data-theme-option="dracula"]')
            .getAttribute("data-selected"),
        { timeout: 5_000 },
      )
      .toBe("true");
    // …but nothing is committed yet.
    expect(await storedTheme()).toBeNull();

    // Cancel = undo: back to the opening preference, in DOM and in storage.
    await dismissSettings("#settings-cancel");
    await expect.poll(currentTheme, { timeout: 5_000 }).toBeNull();
    expect(await storedTheme()).toBeNull();

    // The cancelled choice did not stick to a fresh open either.
    await openThemeTab();
    await expect
      .poll(
        () =>
          page
            .locator('[data-theme-option="system"]')
            .getAttribute("data-selected"),
        { timeout: 5_000 },
      )
      .toBe("true");
    await dismissSettings("#settings-cancel");
  }, 60_000);

  it("[board-ui.theme-preview] Apply commits the staged theme and it survives a reload", async () => {
    await openThemeTab();
    await page.locator('[data-theme-option="dracula"]').click();
    await expect.poll(currentTheme, { timeout: 5_000 }).toBe("dracula");

    await dismissSettings("#settings-apply");

    // Committed: the attribute AND the stored preference.
    expect(await currentTheme()).toBe("dracula");
    expect(await storedTheme()).toBe("dracula");

    // The whole point of storing it: a reload comes back on the same theme,
    // not on the OS preference.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    expect(await currentTheme()).toBe("dracula");

    // …and a later Cancel can no longer rewind it — the opening value for
    // that modal IS the committed theme.
    await openThemeTab();
    await page.locator('[data-theme-option="gruvbox-dark"]').click();
    await expect.poll(currentTheme, { timeout: 5_000 }).toBe("gruvbox-dark");
    await dismissSettings("#settings-cancel");
    expect(await currentTheme()).toBe("dracula");
    expect(await storedTheme()).toBe("dracula");

    // Leave the shared browser state clean for any later test in this file.
    await openThemeTab();
    await page.locator('[data-theme-option="system"]').click();
    await dismissSettings("#settings-apply");
    expect(await currentTheme()).toBeNull();
    expect(await storedTheme()).toBeNull();
  }, 60_000);
});
