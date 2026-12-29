/**
 * Playwright e2e — feature `task-panel.delete-a-task-or-its-subtree`:
 * the delete dialog offers recursive delete that removes the whole subtree.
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
import { openTaskByTitle, waitForTaskOnBoard } from "./kanban-helpers";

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

  it("delete dialog offers recursive delete that removes the whole subtree", async () => {
    const post = async (title: string, parentId?: string) => {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          status: "todo",
          selector: "/",
          ...(parentId
            ? { links: [{ taskId: parentId, type: "parent" }] }
            : {}),
        }),
      });
      const data = (await r.json()) as { task: { id: string } };
      return data.task.id;
    };
    const stamp = Date.now();
    const parentTitle = `RecDel parent ${stamp}`;
    const childTitle = `RecDel child ${stamp}`;
    const parentId = await post(parentTitle);
    await post(childTitle, parentId);
    await waitForTaskOnBoard(page, parentTitle);
    await waitForTaskOnBoard(page, childTitle);

    await openTaskByTitle(page, parentTitle);
    await page.click("#dp-delete");
    await page.click("#confirm-modal-confirm");
    await page.waitForSelector("#delete-confirm-dialog");

    // Two modes offered, default = roots.
    expect(
      await page.locator('input[name="delete-children-mode"]').count(),
    ).toBe(2);
    expect(await page.locator("#delete-mode-roots").isChecked()).toBe(true);

    await page.check("#delete-mode-recursive");
    await page.click("#delete-confirm-delete");

    // Both parent and child cards disappear from the board.
    await page.waitForFunction(
      ([p, c]) =>
        ![...document.querySelectorAll("article.task-card")].some((card) =>
          card.textContent?.includes(p),
        ) &&
        ![...document.querySelectorAll("article.task-card")].some((card) =>
          card.textContent?.includes(c),
        ),
      [parentTitle, childTitle],
      { timeout: 10_000 },
    );
  });

  it("changing a parent to done carries its children to done", async () => {
    const post = async (title: string, parentId?: string) => {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          status: "todo",
          selector: "/",
          ...(parentId
            ? { links: [{ taskId: parentId, type: "parent" }] }
            : {}),
        }),
      });
      const data = (await r.json()) as { task: { id: string } };
      return data.task.id;
    };
    const stamp = Date.now();
    const parentTitle = `Cascade parent ${stamp}`;
    const childTitle = `Cascade child ${stamp}`;
    const parentId = await post(parentTitle);
    const childId = await post(childTitle, parentId);
    await waitForTaskOnBoard(page, parentTitle);
    await waitForTaskOnBoard(page, childTitle);

    await openTaskByTitle(page, parentTitle);
    await page.waitForSelector("#detail-panel.open");
    await page.click('button[data-status="done"]');

    await page.waitForFunction(
      (pId) => {
        const doneCards = document.querySelectorAll(
          '[data-column-id="done"] article[data-task-id]',
        );
        return [...doneCards].some(
          (c) => c.getAttribute("data-task-id") === pId,
        );
      },
      parentId,
      { timeout: 10_000 },
    );

    await expect
      .poll(
        async () => {
          const res = await fetch(`${API}/${childId}`);
          const data = (await res.json()) as { status?: string };
          return data.status;
        },
        { timeout: 10_000 },
      )
      .toBe("done");

    await page.reload();
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (pId) => {
        const doneCards = document.querySelectorAll(
          '[data-column-id="done"] article[data-task-id]',
        );
        return [...doneCards].some(
          (c) => c.getAttribute("data-task-id") === pId,
        );
      },
      parentId,
      { timeout: 10_000 },
    );
  });
});
