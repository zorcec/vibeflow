/**
 * Playwright e2e — feature `kanban-board.unlink-a-child`:
 * a child row can be freed from its parent without deleting it. The Unlink
 * affordance takes no space at rest, reveals on hover/focus, and confirms.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

let BASE = "";
let API = "";

describe("child-row Unlink frees a child without deleting it", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let parentId: string;
  let childId: string;

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "#detach-proof", ...body }),
    });
    const j = (await r.json()) as { task?: { id: string } };
    if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
    return j.task.id;
  }

  const wrapSelector = () =>
    `#detail-panel [data-role="child-row-wrap"][data-task-id="${childId}"]`;

  async function unlinkWidth(): Promise<number> {
    return page.evaluate((sel) => {
      const btn = document.querySelector<HTMLElement>(sel);
      return btn ? btn.getBoundingClientRect().width : -1;
    }, `${wrapSelector()} .relation-remove`);
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "unlink-child-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    parentId = await createTask({
      title: "DETACH PARENT",
      status: "todo",
      sortKey: "0000000000000001",
    });
    childId = await createTask({
      title: "DETACH CHILD",
      status: "todo",
      sortKey: "0000000000000002",
      links: [{ taskId: parentId, type: "parent" }],
    });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.waitForFunction(
      () => document.querySelectorAll("article.task-card").length > 0,
      { timeout: 15_000 },
    );
    await page.locator(`article.task-card[data-task-id="${parentId}"]`).click();
    await page.waitForSelector(wrapSelector(), { timeout: 15_000 });
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("takes no space at rest — the hidden Unlink button collapses to zero width", async () => {
    await expect
      .poll(() => page.locator(`${wrapSelector()} .relation-remove`).count())
      .toBe(1);
    expect(await unlinkWidth()).toBe(0);
  });

  it("reveals on row hover — width becomes positive while visible", async () => {
    await page.locator(wrapSelector()).hover();
    await expect
      .poll(async () => await unlinkWidth(), { timeout: 3_000 })
      .toBeGreaterThan(0);
    await page.locator("#kanban-board").hover({ position: { x: 5, y: 5 } });
    await expect
      .poll(async () => await unlinkWidth(), { timeout: 3_000 })
      .toBe(0);
  });

  it("stays keyboard-revealable — focusing the zero-width button expands it", async () => {
    const revealed = await page.evaluate(async (sel) => {
      const btn = document.querySelector<HTMLElement>(sel);
      if (!btn) return false;
      btn.focus();
      await new Promise((r) => setTimeout(r, 50));
      return (
        document.activeElement === btn &&
        btn.getBoundingClientRect().width > 0
      );
    }, `${wrapSelector()} .relation-remove`);
    expect(revealed).toBe(true);
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await expect
      .poll(async () => await unlinkWidth(), { timeout: 3_000 })
      .toBe(0);
  });

  it("clicking Unlink confirms, frees the child, and removes only the parent link", async () => {
    await page.locator(wrapSelector()).hover();
    await page.locator(`${wrapSelector()} .relation-remove`).click();
    await page.waitForSelector("#confirm-modal-confirm", { timeout: 5_000 });
    await page.locator("#confirm-modal-confirm").click();

    await expect
      .poll(() => page.locator(wrapSelector()).count(), { timeout: 10_000 })
      .toBe(0);
    // The child survives as a root card on the board (detach, not delete).
    await expect
      .poll(
        () =>
          page.locator(`article.task-card[data-task-id="${childId}"]`).count(),
        { timeout: 10_000 },
      )
      .toBe(1);

    const res = await fetch(`${API}/${childId}`);
    const child = (await res.json()) as {
      links?: Array<{ type: string; taskId: string }>;
    };
    expect(
      (child.links ?? []).filter((link) => link.type === "parent"),
    ).toHaveLength(0);
  }, 30_000);
});
