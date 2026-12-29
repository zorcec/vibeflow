/**
 * Playwright e2e — feature `kanban-board.drag-to-make-a-child`:
 * hovering a card's centre and dropping makes the dragged card its child.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { dispatchDrag } from "./kanban-helpers.js";

let BASE = "";
let API = "";

describe("kanban drag makes a child", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "#probe", ...body }),
    });
    const j = (await r.json()) as { task?: { id: string } };
    if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
    return j.task.id;
  }

  async function getTask(id: string) {
    const r = await fetch(`${API}/${id}`);
    return (await r.json()) as {
      links?: { taskId: string; type: string }[];
    };
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "drag-make-child-pw-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable */
      }
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("dropping a card on another card's centre makes it a child row", async () => {
    const parent = await createTask({
      title: "PARENT",
      status: "todo",
      sortKey: "0000000050000000",
    });
    const child = await createTask({
      title: "CHILD",
      status: "todo",
      sortKey: "0000000060000000",
    });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (ids) =>
        ids.every((id) =>
          document.querySelector(
            `[data-column-id="todo"] article[data-task-id="${id}"]`,
          ),
        ),
      [parent, child],
      { timeout: 10_000 },
    );

    const parentRect = await page
      .locator(`article[data-task-id="${parent}"]`)
      .boundingBox();
    if (!parentRect) throw new Error("Parent not found");

    const result = await dispatchDrag(
      page,
      child,
      `article[data-task-id="${parent}"]`,
      { x: 140, y: parentRect.height / 2 },
    );
    expect(result).toEqual({ success: true });

    await page.waitForFunction(
      (args) => {
        const parentCard = document.querySelector(
          `article.task-card[data-task-id="${args.parent}"]`,
        );
        const childRow = parentCard?.querySelector(
          `[data-role="child-link-row"][data-task-id="${args.child}"]`,
        );
        return !!childRow;
      },
      { parent, child },
      { timeout: 10_000 },
    );

    const after = await getTask(child);
    expect(after.links ?? []).toContainEqual({
      taskId: parent,
      type: "parent",
    });
  }, 30_000);
});
