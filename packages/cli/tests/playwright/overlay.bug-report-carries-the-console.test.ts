/**
 * Playwright e2e — feature `overlay.bug-report-carries-the-console`:
 * filing a Bug report captures console.error and uncaught window errors into
 * the saved task description's Console logs section.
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
  <title>Bug report fixture</title>
  <style>
    *, *::before, *::after { color: white; background-color: #0f172a; box-sizing: border-box; }
    body { color: white; background: #0f172a; font-family: sans-serif; min-height: 100vh; }
  </style>
</head>
<body>
  <nav data-vibeflow-id="main-nav">Main Navigation</nav>
  <main data-vibeflow-id="main-content">
    <h1 data-vibeflow-id="hero-title">Dark Theme Prototype</h1>
    <button data-vibeflow-id="cta-button">Primary Action</button>
    <section data-vibeflow-id="features-section">
      <h2 data-vibeflow-id="features-title">Features</h2>
    </section>
  </main>
</body>
</html>`;

describe("bug reports carry captured console and window errors", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let base = "";

  async function shadowExists(sel: string): Promise<boolean> {
    return page.evaluate((s) => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      return !!(host?.shadowRoot?.querySelector(s));
    }, sel);
  }

  async function chooseBugType(): Promise<void> {
    await page.evaluate(() => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      (host?.shadowRoot?.querySelector(".type-picker-trigger") as HTMLElement)?.click();
    });
    const clicked = await page.evaluate(() => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      const options = host?.shadowRoot?.querySelectorAll(".type-picker-option");
      for (const opt of options ?? []) {
        const label = (opt as HTMLElement)
          .querySelector(".type-picker-label")
          ?.textContent?.trim();
        if (label === "Bug") {
          (opt as HTMLElement).click();
          return true;
        }
      }
      return false;
    });
    expect(clicked).toBe(true);
  }

  async function fillTitleAndSave(title: string): Promise<void> {
    await page.evaluate((value) => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      const input = host?.shadowRoot?.querySelector(
        ".vibeflow-popover input[type='text']",
      ) as HTMLInputElement | null;
      if (input) {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }, title);
    await page.evaluate(() => {
      const host = document.querySelector("#vibeflow-studio-root") as HTMLElement;
      (host?.shadowRoot?.querySelector(
        ".vibeflow-popover .btn-primary",
      ) as HTMLElement)?.click();
    });
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !host?.shadowRoot?.querySelector(".vibeflow-popover");
      },
      undefined,
      { timeout: 5_000 },
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "overlay-bug-console-pw-"));
    writeFileSync(join(tempDir, "index.html"), FIXTURE_HTML, "utf-8");
    instance = await bootBoard(join(tempDir, "index.html"), { open: false });
    base = `http://localhost:${instance.port}`;
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    page = await context.newPage();
    guard = guardContext(context, {
      allowedConsoleErrors: {
        "deliberate-bug-report-marker": {
          pattern: "VibeflowBugTest_",
          reason:
            'the "Bug type report includes captured console errors" test logs this marker on purpose',
        },
      },
    });
    await page.goto(base);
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

  it("bug reports capture console errors and uncaught window errors", async () => {
    // Step: includes captured console errors in the bug task description
    {
    const errorSignature = `VibeflowBugTest_${Date.now()}`;
    await page.evaluate((sig) => {
      console.error("Test error:", sig);
    }, errorSignature);

    await page.keyboard.press("Alt+a");
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("vibeflow-overlay-active"),
      ),
    ).toBe(true);
    await page.click('[data-vibeflow-id="cta-button"]');
    expect(await shadowExists(".vibeflow-popover")).toBe(true);

    await chooseBugType();
    await fillTitleAndSave("Bug regression test");
    await page.keyboard.press("Alt+a");

    const { tasks } = (await fetch(`${base}/api/tasks`).then((r) =>
      r.json(),
    )) as { tasks: Array<{ title: string; description?: string }> };
    const bugTask = tasks.find((t) => t.title === "Bug regression test");
    expect(bugTask).toBeDefined();
    expect(bugTask?.description).toContain(errorSignature);
    expect(bugTask?.description).toContain("Console logs");
    }

    // Step: captures uncaught window.onerror errors (throw new Error)
    {
    const throwSig = `VibeflowThrowTest_${Date.now()}`;
    await page.evaluate((sig) => {
      window.dispatchEvent(
        new ErrorEvent("error", {
          message: sig,
          error: new Error(sig),
          bubbles: true,
          cancelable: true,
        }),
      );
    }, throwSig);

    await page.keyboard.press("Alt+a");
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("vibeflow-overlay-active"),
      ),
    ).toBe(true);
    await page.click('[data-vibeflow-id="hero-title"]');
    expect(await shadowExists(".vibeflow-popover")).toBe(true);

    await chooseBugType();
    await fillTitleAndSave("Bug throw test");
    await page.keyboard.press("Alt+a");

    const { tasks } = (await fetch(`${base}/api/tasks`).then((r) =>
      r.json(),
    )) as { tasks: Array<{ title: string; description?: string }> };
    const throwTask = tasks.find((t) => t.title === "Bug throw test");
    expect(throwTask).toBeDefined();
    expect(throwTask?.description).toContain(throwSig);
    expect(throwTask?.description).toContain("Console logs");
    }
  }, 120000);
});
