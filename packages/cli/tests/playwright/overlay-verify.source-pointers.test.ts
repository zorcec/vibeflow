/**
 * Playwright e2e — feature `overlay-verify.source-pointers`:
 * annotating a React element records the component file/line/col, annotating
 * a Vite unbundled element records file/line from `_debugStack`, and elements
 * without framework source fall back to a stable CSS selector.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import express from "express";
import { createServer } from "node:http";
import { bootBoard, type BootedBoard } from "./boot.js";
import { bootOnFreePort } from "../ports.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const SOURCE_PAGE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Source pointer fixture</title>
  <style>
    body { font-family: system-ui; padding: 24px; background: #f8fafc; }
    button { padding: 10px 20px; border-radius: 6px; margin: 4px; }
    .card { padding: 12px; border: 1px solid #cbd5e1; border-radius: 8px; margin: 12px 0; }
  </style>
</head>
<body>
  <div id="app-root">
    <h1 id="page-title">Source fixture</h1>
    <button id="submit-btn">Submit</button>
    <div id="feature-card" class="card">Feature Card</div>
    <button id="checkout-btn">Checkout</button>
    <div id="product-card" class="card">Product Card</div>
    <button id="plain-btn">Plain</button>
    <button data-testid="review-action">Review action</button>
  </div>
  <script>
    (function attachFakeFibers() {
      window.addEventListener("DOMContentLoaded", function () {
        function attachReactFiber(el, fileName, lineNumber, columnNumber, componentName) {
          el["__reactFiber$fakeSuffix"] = {
            _debugSource: { fileName, lineNumber, columnNumber },
            _debugOwner: { type: { displayName: componentName } },
            return: null,
          };
        }
        function attachViteFiber(el, componentName, filePath, line, col, appPort) {
          var err = new Error("react-stack-top-frame");
          err.stack = [
            "Error: react-stack-top-frame",
            "    at jsxDEV (http://localhost:5173/node_modules/react/cjs/react-jsx-dev-runtime.development.js:100:10)",
            "    at " + componentName + " (http://localhost:" + appPort + filePath + ":" + line + ":" + col + ")",
            "    at renderWithHooks (http://localhost:5173/node_modules/react-dom/cjs/react-dom.development.js:999:10)",
          ].join("\\n");
          el["__reactFiber$viteSimulated"] = {
            _debugStack: err,
            _debugOwner: { type: { displayName: componentName } },
            return: null,
          };
        }
        attachReactFiber(document.getElementById("submit-btn"), "/src/components/SubmitButton.tsx", 42, 7, "SubmitButton");
        attachReactFiber(document.getElementById("feature-card"), "/src/components/FeatureCard.tsx", 18, 3, "FeatureCard");
        attachViteFiber(
          document.getElementById("checkout-btn"),
          "CheckoutButton",
          "/src/components/CheckoutButton.tsx?v=abc123",
          28,
          5,
          __APP_PORT__
        );
        attachViteFiber(
          document.getElementById("product-card"),
          "ProductCard",
          "/src/components/ProductCard.tsx?v=def456",
          15,
          3,
          __APP_PORT__
        );
      });
    })();
  </script>
</body>
</html>`;

interface SavedTask {
  id: string;
  title: string;
  selector?: string;
  cssSelector?: string;
  file?: string;
  line?: number;
  col?: number;
  component?: string;
}

function readTaskFiles(tempDir: string): SavedTask[] {
  const tasksDir = join(tempDir, ".vibeflow", "tasks");
  try {
    const results: SavedTask[] = [];
    for (const entry of readdirSync(tasksDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const subDir = join(tasksDir, entry.name);
        for (const file of readdirSync(subDir).filter((f) => f.endsWith(".json"))) {
          results.push(
            JSON.parse(readFileSync(join(subDir, file), "utf-8")) as SavedTask,
          );
        }
      } else if (entry.name.endsWith(".json")) {
        results.push(
          JSON.parse(readFileSync(join(tasksDir, entry.name), "utf-8")) as SavedTask,
        );
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function waitForSavedTask(
  tempDir: string,
  title: string,
  timeoutMs = 8_000,
): Promise<SavedTask | undefined> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const task = readTaskFiles(tempDir).find((entry) => entry.title === title);
    if (task) return task;
    await new Promise((r) => setTimeout(r, 100));
  }
  return readTaskFiles(tempDir).find((entry) => entry.title === title);
}

describe("annotating elements records framework source pointers", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let apiInstance: BootedBoard;
  let appServer: ReturnType<typeof createServer>;

  async function shadowExists(sel: string): Promise<boolean> {
    return page.evaluate((s) => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      return !!(host?.shadowRoot?.querySelector(s));
    }, sel);
  }

  async function shadowClick(sel: string): Promise<void> {
    await page.evaluate((s) => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      (host?.shadowRoot?.querySelector(s) as HTMLElement)?.click();
    }, sel);
  }

  async function shadowSetValue(sel: string, value: string): Promise<void> {
    await page.evaluate(
      ([s, v]) => {
        const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
        const el = host?.shadowRoot?.querySelector(s) as HTMLInputElement | null;
        if (el) {
          el.value = v;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      },
      [sel, value],
    );
  }

  async function annotateViaContextMenu(
    targetSelector: string,
    title: string,
    description: string,
  ): Promise<SavedTask> {
    await page.click(targetSelector, { button: "right" });
    expect(await shadowExists(".vibeflow-context-menu")).toBe(true);
    await shadowClick(".vibeflow-context-menu button:first-child");
    await page.waitForFunction(
      () =>
        !!(document.querySelector("#vibeflow-studio-root") as HTMLElement)
          ?.shadowRoot?.querySelector(".vibeflow-popover"),
      undefined,
      { timeout: 5_000 },
    );
    await shadowSetValue(".vibeflow-popover input[type='text']", title);
    await shadowSetValue(".vibeflow-popover textarea", description);
    await shadowClick(".vibeflow-popover .btn-primary");
    await page.waitForFunction(
      () =>
        !(document.querySelector("#vibeflow-studio-root") as HTMLElement)
          ?.shadowRoot?.querySelector(".vibeflow-popover"),
      undefined,
      { timeout: 5_000 },
    );
    const task = await waitForSavedTask(tempDir, title);
    expect(task).toBeDefined();
    await page.keyboard.press("Escape");
    return task!;
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "source-pointers-pw-"));
    apiInstance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    const apiPort = apiInstance.port;

    let appPort = 0;
    const bootedApp = await bootOnFreePort(async (port) => {
      appPort = port;
      const app = express();
      app.get("/", (_req, res) => {
        const html = SOURCE_PAGE_HTML.replaceAll("__APP_PORT__", String(port)).replace(
          "</body>",
          `<script src="http://localhost:${apiPort}/vibeflow-overlay.js" data-vibeflow-overlay></script></body>`,
        );
        res.type("html").send(html);
      });
      const srv = createServer(app);
      await new Promise<void>((resolve, reject) => {
        srv.once("error", reject);
        srv.listen(port, resolve);
      });
      return srv;
    });
    appServer = bootedApp.value;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`http://localhost:${appPort}`);
    await page.waitForFunction(
      () =>
        !!(document.querySelector("#vibeflow-studio-root") as HTMLElement)
          ?.shadowRoot,
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => {
        const btn = document.getElementById("submit-btn");
        return !!btn && Object.keys(btn).some((k) => k.startsWith("__reactFiber"));
      },
      undefined,
      { timeout: 5_000 },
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

  it("annotating React, Vite, plain and data-testid elements records the right source or selector", async () => {
    // Step: React annotation captures source file, line, column and component name
    {
    const task = await annotateViaContextMenu(
      "#submit-btn",
      "Fix submit button styling",
      "Button needs better contrast ratio",
    );
    expect(task.selector).toBe("/src/components/SubmitButton.tsx:42");
    expect(task.cssSelector).toBe("#submit-btn");
    expect(task.file).toBe("/src/components/SubmitButton.tsx");
    expect(task.line).toBe(42);
    expect(task.col).toBe(7);
    expect(task.component).toContain("SubmitButton");
    }

    // Step: Vite _debugStack annotation resolves its unbundled CheckoutButton source location
    {
    const task = await annotateViaContextMenu(
      "#checkout-btn",
      "Fix checkout button alignment",
      "Vite unbundled source test",
    );
    expect(task.file).toContain("CheckoutButton.tsx");
    expect(task.line).toBe(28);
    expect(task.col).toBe(5);
    expect(task.component).toContain("CheckoutButton");
    }

    // Step: an element without framework source falls back to a stable CSS selector
    {
    const task = await annotateViaContextMenu(
      "#plain-btn",
      "Plain button annotation",
      "No framework source attached",
    );
    expect(task.file).toBeUndefined();
    expect(task.line).toBeUndefined();
    expect(task.component).toBeUndefined();
    expect(task.cssSelector ?? task.selector).toBe("#plain-btn");
    }

    // Step: a data-testid element saves a data-testid CSS selector
    {
    const task = await annotateViaContextMenu(
      '[data-testid="review-action"]',
      "Testid annotation",
      "Selector should anchor on data-testid",
    );
    expect(task.file).toBeUndefined();
    expect(task.cssSelector ?? task.selector).toBe(
      '[data-testid="review-action"]',
    );
    }
  }, 180000);
});
