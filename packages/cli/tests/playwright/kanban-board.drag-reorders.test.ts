/**
 * Playwright e2e — feature `kanban-board.drag-reorders`:
 * dropping a card above or below another one puts it exactly there.
 *
 * Uses the real board DOM and the drag event sequence the board listens for,
 * then asserts the persisted order through both the DOM and the task API.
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

describe("kanban drag reorders cards", () => {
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
      sortKey?: string;
      status?: string;
      links?: { taskId: string; type: string }[];
    };
  }

  async function reloadBoard(ids: string[]): Promise<void> {
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (wanted) =>
        wanted.every((id) =>
          document.querySelector(
            `[data-column-id="todo"] article[data-task-id="${id}"]`,
          ),
        ),
      ids,
      { timeout: 10_000 },
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "drag-reorders-pw-"));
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

  it("dropping above a card places it before and dropping on the bottom band places it after", async () => {
    // Step: dropping on another card's top edge places it before that card.
    const r1 = await createTask({
      title: "REORDER-A",
      status: "todo",
      sortKey: "0000000010000000",
    });
    const r2 = await createTask({
      title: "REORDER-B",
      status: "todo",
      sortKey: "0000000020000000",
    });
    const r3 = await createTask({
      title: "REORDER-C",
      status: "todo",
      sortKey: "0000000030000000",
    });

    await reloadBoard([r1, r2, r3]);

    const result = await dispatchDrag(
      page,
      r3,
      `article[data-task-id="${r1}"]`,
      { x: 140, y: 3 },
    );
    expect(result).toEqual({ success: true });

    await page.waitForFunction(
      ([moved, target]) => {
        const ids = [
          ...document.querySelectorAll<HTMLElement>(
            '[data-column-id="todo"] article[data-task-id]',
          ),
        ].map((c) => c.dataset.taskId ?? "");
        return ids.indexOf(moved!) < ids.indexOf(target!);
      },
      [r3, r1],
      { timeout: 10_000 },
    );

    const after = await getTask(r3);
    const first = await getTask(r1);
    expect(after.status).toBe("todo");
    expect(String(after.sortKey) < String(first.sortKey)).toBe(true);

    // Step: dropping on another card's bottom band places it right after it.
    const a1 = await createTask({
      title: "AFTER-A",
      status: "todo",
      sortKey: "0000000070000000",
    });
    const a2 = await createTask({
      title: "AFTER-B",
      status: "todo",
      sortKey: "0000000080000000",
    });
    const a3 = await createTask({
      title: "AFTER-C",
      status: "todo",
      sortKey: "0000000090000000",
    });

    await reloadBoard([a1, a2, a3]);

    const resultAfter = await dispatchDrag(
      page,
      a1,
      `article[data-task-id="${a2}"]`,
      { x: 140, y: 0 },
      false,
      true,
    );
    expect(resultAfter).toEqual({ success: true });

    await page.waitForFunction(
      ([first, moved, last]) => {
        const ids = [
          ...document.querySelectorAll<HTMLElement>(
            '[data-column-id="todo"] article[data-task-id]',
          ),
        ].map((c) => c.dataset.taskId ?? "");
        return (
          ids.indexOf(first!) < ids.indexOf(moved!) &&
          ids.indexOf(moved!) < ids.indexOf(last!)
        );
      },
      [a2, a1, a3],
      { timeout: 10_000 },
    );

    const after1 = await getTask(a1);
    const after2 = await getTask(a2);
    const after3 = await getTask(a3);
    // A reorder PATCH carries `sortKey`; a make-child PATCH carries `links`.
    expect(
      after1.links ?? [],
      "aiming at the card's bottom band must not link a parent",
    ).toEqual([]);
    expect(
      String(after1.sortKey) > String(after2.sortKey) &&
        String(after1.sortKey) < String(after3.sortKey),
      `a1 must land after a2 (a1=${after1.sortKey}, a2=${after2.sortKey}, a3=${after3.sortKey})`,
    ).toBe(true);
  }, 90_000);
});
