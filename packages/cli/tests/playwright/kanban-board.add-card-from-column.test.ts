/**
 * Playwright e2e — feature `kanban-board.add-card-from-column`:
 * clicking "+" on a kanban column opens the detail panel with its status.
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
import { openAddTask } from "./kanban-helpers";

/**
 * Ports are NOT hardcoded: `getFreePort()` probes and releases, so a fixed
 * 3897/3898 can still be taken — by a sibling spec's retry, or by a leftover
 * process from a previous run — and the whole file then dies in `beforeAll`
 * with `EADDRINUSE`. Assigned in `beforeAll` and read by the tests afterwards,
 * so every BASE/url below stays a runtime value.
 */
let PORT = 0;
let BASE = "";

describe("Kanban board", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "proto-kanban-pw-"));

    // Serve with no HTML file — API-only mode, kanban route registered.
    // Bounded retry on EADDRINUSE: `getFreePort()`'s probe-then-bind window is
    // real under the fork pool, so a fresh port is asked for on collision
    // instead of failing the file. A failed `serve()` opened nothing, but a
    // success on a later attempt is tracked so every opened instance is
    // closed by `afterAll` rather than only the last one.
    const opened: ServeInstance[] = [];
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        PORT = await getFreePort();
        const booted = await serve(undefined, {
          port: PORT,
          open: false,
          projectDir: tempDir,
        });
        opened.push(booted);
        instance = booted;
        break;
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
      colorScheme: "dark",
    });
    // First-run tour: a board with zero tasks auto-opens the settings modal.
    // Seed the flag so this file tests the board, not the tour.
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable: the tour will open and the spec will say so */
      }
    });
    page = await context.newPage();
    guard = guardContext(context);

    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  });

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[kanban-board.add-card-from-column] clicking '+' on the Todo column opens the detail panel with status 'To Do'", async () => {
    await openAddTask(page, "todo");

    // Detail panel opens
    await page.waitForSelector("#detail-panel.open");

    // Status button for 'todo' should be active
    const activeTodoExists = await page.isVisible(".dp-status-btn.active-todo");
    expect(activeTodoExists).toBe(true);
  });
});
