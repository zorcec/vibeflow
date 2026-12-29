/**
 * Playwright e2e tests for the Vibeflow Studio overlay.
 *
 * Serves a real HTML page with a dark-theme host (mimicking Tailwind pages
 * with `color: white` on `*`) and covers the feature-list annotation-mode
 * behaviour of the Shadow DOM overlay.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import { guardContext, type ErrorGuard } from "./error-guard";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";

const PORT = 3880;
const BASE = `http://localhost:${PORT}`;

// ── Fixture HTML ─────────────────────────────────────────────────────────────
const DARK_THEME_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Dark Theme Prototype</title>
  <style>
    *, *::before, *::after { color: white; background-color: #0f172a; box-sizing: border-box; }
    body                   { color: white; background: #0f172a; font-family: sans-serif; min-height: 100vh; }
    button, select, textarea, input {
      color: white;
      background: #1e293b;
      border: 1px solid #334155;
      padding: 8px;
    }
  </style>
</head>
<body>
  <nav   data-vibeflow-id="main-nav">Main Navigation</nav>
  <main  data-vibeflow-id="main-content">
    <h1  data-vibeflow-id="hero-title">Dark Theme Prototype</h1>
    <button data-vibeflow-id="cta-button">Primary Action</button>
    <section data-vibeflow-id="features-section">
      <h2 data-vibeflow-id="features-title">Features</h2>
      <form data-vibeflow-id="login-form">
        <input type="text"  placeholder="Username" data-vibeflow-id="username-input">
        <button type="submit" data-vibeflow-id="submit-btn">Login</button>
      </form>
    </section>
  </main>
</body>
</html>`;

// ── Test suite ───────────────────────────────────────────────────────────────
describe("Overlay — Shadow DOM visual isolation on dark-theme host", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: ServeInstance;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "proto-pw-"));
    writeFileSync(join(tempDir, "index.html"), DARK_THEME_HTML, "utf-8");

    instance = await serve(join(tempDir, "index.html"), { port: PORT, open: false });
    browser  = await chromium.launch({ headless: true });
    context  = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    page     = await context.newPage();

    guard = guardContext(context);
    await page.goto(BASE);
    await page.waitForFunction(
      () => !!(document.querySelector("#vibeflow-studio-root") as HTMLElement)?.shadowRoot,
      { timeout: 10_000 },
    );
  });

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  // ── Annotation mode ─────────────────────────────────────────────────────
  it("[overlay.annotate-a-component] Alt+A enables annotation mode (adds class to body)", async () => {
    await page.keyboard.press("Alt+a");
    const active = await page.evaluate(() =>
      document.body.classList.contains("vibeflow-overlay-active"),
    );
    expect(active).toBe(true);
  });
});
