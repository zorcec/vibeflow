/**
 * Playwright e2e — feature `overlay-verify.annotate-any-page`:
 * the overlay mounts on existing apps and other origins, its cross-origin
 * API calls work, and Alt+A annotates any element and saves a task.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import express from "express";
import { bootBoard, type BootedBoard } from "./boot.js";
import { bootOnFreePort } from "../ports.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { getOverlayScript } from "../../src/client/overlay/index.js";

const EXISTING_APP_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Existing App</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 32px; background: #f8fafc; }
    nav { padding: 12px; background: #1e40af; color: white; border-radius: 6px; margin-bottom: 16px; }
    main { padding: 16px; border: 1px solid #e2e8f0; border-radius: 6px; }
    button { padding: 8px 16px; background: #3b82f6; color: white; border: none; border-radius: 4px; cursor: pointer; margin: 4px; }
    .card { padding: 12px; border: 1px solid #cbd5e1; border-radius: 6px; margin: 8px 0; }
  </style>
</head>
<body>
  <nav id="main-nav">Navigation Bar</nav>
  <main id="main-content">
    <h1 id="page-title">Existing App</h1>
    <button id="primary-btn">Primary Action</button>
    <button data-testid="secondary-btn">Secondary Action</button>
    <div data-vibeflow-id="feature-card" class="card">Feature Card</div>
  </main>
</body>
</html>`;

async function shadowExists(page: Page, sel: string): Promise<boolean> {
  return page.evaluate((s) => {
    const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
    return !!(host?.shadowRoot?.querySelector(s));
  }, sel);
}

async function shadowText(page: Page, sel: string): Promise<string> {
  return page.evaluate((s) => {
    const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
    return host?.shadowRoot?.querySelector(s)?.textContent ?? "";
  }, sel);
}

async function shadowClick(page: Page, sel: string): Promise<void> {
  await page.evaluate((s) => {
    const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
    (host?.shadowRoot?.querySelector(s) as HTMLElement)?.click();
  }, sel);
}

async function shadowSetValue(
  page: Page,
  sel: string,
  value: string,
): Promise<void> {
  await page.evaluate(
    ([s, v]) => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      const el = host?.shadowRoot?.querySelector(s) as HTMLInputElement;
      if (el) {
        el.value = v;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
    [sel, value],
  );
}

describe("overlay annotates any page on another origin", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let apiInstance: BootedBoard;
  let appServer: ReturnType<typeof createServer>;
  let appBase = "";
  let apiBase = "";

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "existing-app-pw-"));
    apiInstance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    apiBase = `http://localhost:${apiInstance.port}`;

    const appExpress = express();
    const overlayScriptForPage = getOverlayScript(apiInstance.port);
    appExpress.get("/", (_req, res) => {
      const html = EXISTING_APP_HTML.replace(
        "</body>",
        () =>
          `<script data-proto-overlay="test">${overlayScriptForPage}</script></body>`,
      );
      res.type("html").send(html);
    });
    const bootedApp = await bootOnFreePort(async (port) => {
      const srv = createServer(appExpress);
      await new Promise<void>((resolve, reject) => {
        srv.once("error", reject);
        srv.listen(port, resolve);
      });
      return srv;
    });
    appServer = bootedApp.value;
    appBase = `http://localhost:${bootedApp.port}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(appBase);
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
    await apiInstance?.close();
    await new Promise<void>((r) => appServer.close(() => r()));
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("overlay mounts on another origin, its CORS API works, Alt+A annotates and Escape exits", async () => {
    // Step: mounts with an open shadow root and visible corner trigger
    {
    const probe = await page.evaluate(() => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      return {
        mode: host?.shadowRoot?.mode,
        hasTrigger: !!host?.shadowRoot?.querySelector(
          ".vibeflow-corner-trigger",
        ),
      };
    });
    expect(probe.mode).toBe("open");
    expect(probe.hasTrigger).toBe(true);
    }

    // Step: CORS GET /api/tasks succeeds from the existing-app origin
    {
    const status = await page.evaluate(async (url) => {
      const r = await fetch(url);
      return r.status;
    }, `${apiBase}/api/tasks`);
    expect(status).toBe(200);
    }

    // Step: existing-app origin creates a task with a cross-origin POST
    {
    const result = await page.evaluate(async (url) => {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "CORS task",
          tag: "TODO",
          selector: "#primary-btn",
        }),
      });
      return r.json();
    }, `${apiBase}/api/tasks`);
    expect(result.success).toBe(true);
    expect(result.task.title).toBe("CORS task");
    }

    // Step: CORS OPTIONS preflight returns 204 with reflected origin
    {
    const res = await fetch(`${apiBase}/api/tasks`, {
      method: "OPTIONS",
      headers: {
        Origin: appBase,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(appBase);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    }

    // Step: Alt+A enables annotation and clicking a plain element saves a task
    {
    await page.keyboard.press("Alt+a");
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("vibeflow-overlay-active"),
      ),
    ).toBe(true);

    await page.click("#primary-btn");
    expect(await shadowExists(page, ".vibeflow-popover")).toBe(true);
    const label = await shadowText(page, ".popover-target-name");
    expect(label.trim().length).toBeGreaterThan(0);
    expect(label).toContain("primary-btn");

    await shadowSetValue(
      page,
      ".vibeflow-popover input[type='text']",
      "Fix main button",
    );
    await shadowSetValue(
      page,
      ".vibeflow-popover textarea",
      "The button needs better contrast",
    );
    await shadowClick(page, ".btn-primary");
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return host?.shadowRoot
          ?.querySelector(".vibeflow-corner-trigger")
          ?.classList.contains("saved-flash");
      },
      undefined,
      { timeout: 5_000 },
    );
    const { tasks } = (await fetch(`${apiBase}/api/tasks`).then((r) =>
      r.json(),
    )) as { tasks: Array<{ title: string; selector?: string }> };
    const saved = tasks.find((task) => task.title === "Fix main button");
    expect(saved).toBeDefined();
    expect(saved?.selector).toContain("primary-btn");
    }

    // Step: Escape exits annotation mode
    {
    if (await shadowExists(page, ".vibeflow-popover")) {
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Escape");
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("vibeflow-overlay-active"),
      ),
    ).toBe(false);
    }
  }, 180000);
});
