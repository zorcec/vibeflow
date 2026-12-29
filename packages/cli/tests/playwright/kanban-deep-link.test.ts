/**
 * Playwright e2e — canonical deep links `/kanban/<task-id>[/<tab>]`.
 *
 * A shared link is the main way a task leaves the browser it was opened in.
 * The parse side is exercised by the board itself and the route by the
 * server; this file pins the WIRING — what a cold browser does when it
 * lands on one:
 *
 *  - `/kanban/<id>` opens the task on Details and the address bar keeps the
 *    canonical path (the panel's sync effect must not clobber it),
 *  - `/kanban/<id>/activity` and `/kanban/<id>/files` open on those tabs,
 *  - an unknown tab slug still opens the task (falling back to Details) and
 *    the URL is rewritten to the canonical form,
 *  - a well-formed id that names no task renders the plain board, no panel,
 *  - a malformed path renders the plain board and normalises back to
 *    `/kanban` (no dead panel, no 404 page),
 *  - a reload on a tab deep link lands on the same tab again — the property
 *    that makes the link shareable at all.
 *
 * Hermetic: its own scratch project, its own ephemeral port, torn down in
 * `afterAll`. Every selector is an id or a role — never a CSS class.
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
let API = "";

let tempDir: string;
let instance: ServeInstance;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let guard: ErrorGuard;
let taskId = "";

async function createTask(title: string): Promise<string> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, selector: "/" }),
  });
  const body = (await res.json()) as { task?: { id: string } };
  if (!body.task) throw new Error(`create failed: ${JSON.stringify(body)}`);
  return body.task.id;
}

/** Cold-load a deep link and wait for the board shell. */
async function openDeepLink(path: string): Promise<void> {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#kanban-board", { timeout: 15_000 });
}

function paneVisible(id: string): Promise<boolean> {
  return page.locator(`#${id}`).isVisible();
}

describe("kanban deep links open the right task and tab (CLI)", () => {
  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-deeplink-"));
    // Bounded retry on EADDRINUSE — the probe-then-bind window in
    // getFreePort() is real under the file-parallel pool (pattern from
    // kanban.test.ts).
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
    API = `${BASE}/api/tasks`;
    taskId = await createTask("Deep link target task");

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // A board with zero tasks auto-opens the first-run tour over everything
    // (measured: its backdrop swallowed clicks) — this file is about deep
    // links, so pin the tour as seen.
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable: the tour will open and the specs below will say so */
      }
    });
    page = await context.newPage();
    guard = guardContext(context);
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[tasks.deep-link-opens-task] a bare task link opens the panel on Details and keeps the canonical path", async () => {
    await openDeepLink(`/kanban/${taskId}`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });

    expect(await paneVisible("dp-details-pane")).toBe(true);
    expect(await paneVisible("dp-activity-pane")).toBe(false);
    expect(await paneVisible("dp-files-pane")).toBe(false);

    // The panel shows THIS task, not just any panel.
    await expect
      .poll(() => page.locator("#dp-title").inputValue(), { timeout: 5_000 })
      .toBe("Deep link target task");

    // The address bar still names the deep link (the panel must not rewrite
    // it to /kanban — a clobber here would break refresh and Back).
    expect(await page.evaluate(() => window.location.pathname)).toBe(
      `/kanban/${taskId}`,
    );
  });

  it("[tasks.deep-link-opens-task] the tab slugs open their own panes, and reload lands there again", async () => {
    await openDeepLink(`/kanban/${taskId}/activity`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-activity-pane")).toBe(true);
    expect(await paneVisible("dp-details-pane")).toBe(false);

    // Shareable: a reload of the tab URL comes back on the same tab.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-activity-pane")).toBe(true);
    expect(await page.evaluate(() => window.location.pathname)).toBe(
      `/kanban/${taskId}/activity`,
    );

    await openDeepLink(`/kanban/${taskId}/files`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-files-pane")).toBe(true);
    expect(await paneVisible("dp-details-pane")).toBe(false);
  });

  it("an unknown tab slug still opens the task, then normalises the URL", async () => {
    await openDeepLink(`/kanban/${taskId}/not-a-tab`);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    expect(await paneVisible("dp-details-pane")).toBe(true);
    // The panel's sync effect rewrites the dead slug to the canonical form.
    await expect
      .poll(() => page.evaluate(() => window.location.pathname), {
        timeout: 5_000,
      })
      .toBe(`/kanban/${taskId}`);
  });

  it("[tasks.deep-link-opens-task] a well-formed id that names no task renders the plain board", async () => {
    // Right shape (30 hex chars), names no task — the parse accepts it and
    // the board must still come up instead of hanging on an empty panel.
    const missing = "0".repeat(30);
    await openDeepLink(`/kanban/${missing}`);
    await expect
      .poll(() => page.locator("#detail-panel").count(), { timeout: 5_000 })
      .toBe(0);
    expect(await page.locator("#kanban-board").isVisible()).toBe(true);
  });

  it("a malformed path renders the board and normalises back to /kanban", async () => {
    await openDeepLink("/kanban/not-a-task-id");
    await expect
      .poll(() => page.locator("#detail-panel").count(), { timeout: 5_000 })
      .toBe(0);
    expect(await page.locator("#kanban-board").isVisible()).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.location.pathname), {
        timeout: 5_000,
      })
      .toBe("/kanban");
  });
});
