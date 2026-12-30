/**
 * Playwright e2e — feature `kanban-board.children-are-rows-inside-the-card`:
 * a child is never a standalone card; it renders as a row inside its parent.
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

describe("a parented task is a row inside its parent card", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let parentId: string;
  let childId: string;
  let grandchildId: string;

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "#child-contract", ...body }),
    });
    const j = (await r.json()) as { task?: { id: string } };
    if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
    return j.task.id;
  }

  async function columnTaskIds(colId: string): Promise<string[]> {
    return page.evaluate(
      (cid) =>
        [
          ...document.querySelectorAll<HTMLElement>(
            `#kanban-board [data-column-id="${cid}"] [data-task-id]`,
          ),
        ].map((el) => el.dataset.taskId ?? ""),
      colId,
    );
  }

  async function columnCardIds(colId: string): Promise<string[]> {
    return page.evaluate(
      (cid) =>
        [
          ...document.querySelectorAll<HTMLElement>(
            `#kanban-board [data-column-id="${cid}"] article.task-card`,
          ),
        ].map((el) => el.dataset.taskId ?? ""),
      colId,
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "child-not-standalone-"));
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    parentId = await createTask({
      title: "PARENT IN BACKLOG",
      status: "backlog",
      sortKey: "0000000000000001",
    });
    childId = await createTask({
      title: "CHILD IN TODO",
      status: "todo",
      sortKey: "0000000000000002",
      links: [{ taskId: parentId, type: "parent" }],
    });
    grandchildId = await createTask({
      title: "GRANDCHILD IN REVIEW",
      status: "review",
      sortKey: "0000000000000003",
      links: [{ taskId: childId, type: "parent" }],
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
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("children render as rows inside the parent card, never as standalone lane cards", async () => {
    // Step: neither child nor grandchild is a standalone card in its own column.
    expect(await columnCardIds("backlog")).toEqual([parentId]);
    expect(await columnCardIds("todo")).not.toContain(childId);
    expect(await columnCardIds("review")).not.toContain(grandchildId);
    expect(await columnTaskIds("todo")).not.toContain(childId);
    expect(await columnTaskIds("review")).not.toContain(grandchildId);

    // Step: child and grandchild render as rows inside the parent card.
    const tree = await page.evaluate(
      (ids) => {
        const rowFor = (id: string) =>
          document.querySelector<HTMLElement>(
            `[data-role="child-link-row"][data-task-id="${id}"]`,
          );
        const cardFor = (id: string) =>
          document.querySelector<HTMLElement>(
            `article.task-card[data-task-id="${id}"]`,
          );
        const parentCard = cardFor(ids.parentId);
        const childRow = rowFor(ids.childId);
        const grandchildRow = rowFor(ids.grandchildId);
        const columnOf = (el: Element | null) =>
          (el?.closest("[data-column-id]") as HTMLElement | null)?.dataset
            .columnId ?? null;
        return {
          parentCardInColumn: columnOf(parentCard),
          parentCardContainsChildRow: !!parentCard?.contains(childRow ?? null),
          childRowInColumn: columnOf(childRow),
          childRowExists: !!childRow,
          grandchildRowExists: !!grandchildRow,
        };
      },
      { parentId, childId, grandchildId },
    );

    expect(tree.parentCardInColumn).toBe("backlog");
    expect(tree.childRowExists).toBe(true);
    expect(tree.parentCardContainsChildRow).toBe(true);
    expect(tree.childRowInColumn).toBe("backlog");
    expect(tree.grandchildRowExists).toBe(true);

    // Step: the parent card stays visible and clickable at its own centre.
    const reach = await page.evaluate((id) => {
      const el = document.querySelector<HTMLElement>(
        `article.task-card[data-task-id="${id}"]`,
      );
      if (!el) return { inDom: false };
      const r = el.getBoundingClientRect();
      const centre = document.elementFromPoint(
        r.x + r.width / 2,
        r.y + r.height / 2,
      );
      return {
        inDom: true,
        topIsSelf: !!centre?.closest(`article.task-card[data-task-id="${id}"]`),
      };
    }, parentId);
    expect(reach.inDom).toBe(true);
    expect(reach.topIsSelf).toBe(true);
    expect(await columnCardIds("backlog")).toEqual([parentId]);
  }, 60_000);
});
