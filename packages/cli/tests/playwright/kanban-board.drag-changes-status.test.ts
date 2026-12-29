/**
 * Playwright e2e — feature `kanban-board.drag-changes-status`:
 * dragging a task card between columns persists its new status.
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
import { closePanelIfOpen, waitForTaskOnBoard } from "./kanban-helpers";

/**
 * Ports are NOT hardcoded: `getFreePort()` probes and releases, so a fixed
 * 3897/3898 can still be taken — by a sibling spec's retry, or by a leftover
 * process from a previous run — and the whole file then dies in `beforeAll`
 * with `EADDRINUSE`. Assigned in `beforeAll` and read by the tests afterwards,
 * so every BASE/API/url below stays a runtime value.
 */
let PORT = 0;
let BASE = "";
let API = "";

/**
 * Drag a card from the todo lane into another lane with the REAL pointer.
 *
 * Not `dragTo`: the board is a nowrap strip (owner reversal of s5dfufqs), so
 * at a laptop viewport the target lane starts beyond the right edge. A drop
 * outside the visible area is never delivered — the browser sends `dragend`,
 * not `drop` — and `dragTo` scrolls the TARGET into view, which scrolls the
 * SOURCE out, so nothing is ever dropped. A user scrolls while holding the
 * card; this does the same, then releases over the destination lane.
 */
async function dragCardToLane(
  page: import("@playwright/test").Page,
  taskId: string,
  laneId: string,
): Promise<boolean> {
  // WIDEN the viewport for the drag instead of scrolling mid-gesture.
  //
  // The board is a nowrap strip (owner reversal of s5dfufqs): five 320px lanes
  // are 1704px, so at this file's 1440px viewport the destination lane starts
  // beyond the right edge. A drop outside the visible area is never delivered
  // (the browser sends `dragend`, not `drop`) and `dragTo` scrolls the TARGET
  // into view, which scrolls the SOURCE out — the drop silently does nothing.
  // Holding the card and scrolling by hand is a real user path but inherently
  // racy in a synthetic pointer; 1800px makes the whole strip visible so the
  // guard tests the DROP, which is what it is about. The scroll behaviour has
  // its own guards (ui layout-contract pins + the stage browser contract).
  const original = page.viewportSize();
  await page.setViewportSize({ width: 1800, height: 900 });
  try {
    let patched = false;
    const onResponse = (res: import("@playwright/test").Response) => {
      if (res.request().method() === "PATCH" && res.url().includes(taskId)) {
        patched = res.status() < 400;
      }
    };
    page.on("response", onResponse);
    const card = page
      .locator(`[data-column-id="todo"] [data-task-id="${taskId}"]`)
      .first();
    const column = page.locator(`[data-column-id="${laneId}"] .column-scroll`);
    await card.dragTo(column);
    for (let i = 0; i < 20 && !patched; i++) {
      await page.waitForTimeout(100);
    }
    page.off("response", onResponse);
    return patched;
  } finally {
    if (original) await page.setViewportSize(original);
  }
}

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
    API = `${BASE}/api/tasks`;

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

  it("[kanban-board.drag-changes-status] dragging a task card from todo to done changes its status", async () => {
    // Drags use the real pointer, so the geometry under the cursor matters: the board
    // reserves the detail panel's width while it is open, and an earlier test can leave
    // it open. The panel no longer closes on a card mousedown (69572df1), so set the
    // starting state explicitly instead of relying on that side effect.
    await closePanelIfOpen(page);
    // Create a task in the todo column
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Drag-drop regression task",
        description: "Should be draggable",
        selector: "#drag-test",
        status: "todo",
      }),
    });
    const { task } = (await createRes.json()) as { task: { id: string } };
    expect(task?.id).toBeTruthy();

    await waitForTaskOnBoard(page, task.id);

    // Wait for the card to appear in the todo column
    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id="todo"] [data-task-id="${id}"]`,
        ),
      task.id,
      { timeout: 5_000 },
    );

    // Drag with the real pointer, not `dragTo`. The board is a NOWRAP strip
    // (owner reversal of s5dfufqs) and five 320px lanes are 1704px wide, so
    // the done lane starts beyond the right edge: `dragTo` scrolls the target
    // into view, which scrolls the SOURCE out, and the drop never lands. A
    // user instead drags to the right edge, lets the board auto-scroll, and
    // drops — which is what this does. Same geometry the real-pointer drag
    // suite asserts; here we only want the status change.
    await dragCardToLane(page, task.id, "done");

    // Wait for the task to appear in the done column (optimistic update or WS)
    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id="done"] [data-task-id="${id}"]`,
        ),
      task.id,
      { timeout: 5_000 },
    );

    // Also verify via API that the server persisted the status change
    const getRes = await fetch(`${API}/${task.id}`);
    const updated = (await getRes.json()) as { status?: string };
    expect(updated.status).toBe("done");
  });
});
