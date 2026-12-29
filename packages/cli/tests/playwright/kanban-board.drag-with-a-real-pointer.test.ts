/**
 * Playwright e2e — feature `kanban-board.drag-with-a-real-pointer`:
 * a real mouse drag reorders a card (instead of aborting at dragstart), a
 * tall lane auto-scrolls to reach a card below the fold, and the board
 * scrolls to reach a clipped lane.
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

const REVIEW_CARD_COUNT = 15;
const DRAG_STEPS = 12;
const DRAG_HANDOVER_MS = 4000;

interface DragRecord {
  type: string;
  tag: string;
  taskId: string | null;
}

interface CardRect {
  id: string;
  x: number;
  top: number;
  height: number;
}

async function createTask(body: Record<string, unknown>): Promise<string> {
  const r = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ selector: "#dnd-real-pointer", ...body }),
  });
  const j = (await r.json()) as { task?: { id: string } };
  if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
  return j.task.id;
}

async function getTask(
  id: string,
): Promise<{ sortKey?: string; status?: string }> {
  const r = await fetch(`${API}/${id}`);
  return (await r.json()) as { sortKey?: string; status?: string };
}

async function installDragLogger(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __dragLog: DragRecord[] };
    w.__dragLog = [];
    for (const type of [
      "dragstart",
      "dragenter",
      "dragover",
      "drop",
      "dragend",
    ]) {
      document.addEventListener(
        type,
        (e) => {
          const el = e.target as HTMLElement;
          w.__dragLog.push({
            type,
            tag: el.tagName,
            taskId: el.getAttribute?.("data-task-id") ?? null,
          });
        },
        true,
      );
    }
  });
}

async function readDragLog(page: Page): Promise<DragRecord[]> {
  return page.evaluate(
    () => (window as unknown as { __dragLog: DragRecord[] }).__dragLog,
  );
}

async function reviewCardRects(page: Page): Promise<CardRect[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '#kanban-board [data-column-id="review"] article.task-card',
      ),
    ]
      .map((card) => {
        const r = card.getBoundingClientRect();
        const x = r.x + r.width / 2;
        return {
          id: card.dataset.taskId ?? "",
          x,
          top: r.y,
          height: r.height,
          visible:
            r.height > 0 &&
            r.top >= 0 &&
            r.bottom <= window.innerHeight &&
            x >= 0 &&
            x <= window.innerWidth,
        };
      })
      .filter((c) => c.visible)
      .map(({ id, x, top, height }) => ({ id, x, top, height })),
  );
}

async function moveWithDragHandover(
  page: Page,
  x: number,
  y: number,
): Promise<boolean> {
  return Promise.race([
    page.mouse.move(x, y).then(() => true),
    new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(false), DRAG_HANDOVER_MS),
    ),
  ]);
}

async function releaseWithTimeout(page: Page): Promise<void> {
  await Promise.race([
    page.mouse.up(),
    new Promise<void>((resolve) => setTimeout(resolve, DRAG_HANDOVER_MS)),
  ]);
}

describe("kanban DnD with a real pointer (drag-abort regression)", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "dnd-real-pointer-"));
    instance = await bootBoard(undefined, {
      open: false,
      projectDir: tempDir,
    });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    for (let i = 0; i < REVIEW_CARD_COUNT; i++) {
      await createTask({
        title: `REVIEW CARD ${String(i).padStart(2, "0")}`,
        status: "review",
        sortKey: String(i + 1).padStart(16, "0"),
      });
    }
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1310, height: 720 },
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

  it("reorders a real drag instead of aborting it at dragstart", async () => {
    const patches: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH") patches.push(req.url());
    });

    await page.goto(`${BASE}/kanban`, {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
    await page.waitForSelector("#kanban-board", { timeout: 10_000 });
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll(
          '#kanban-board [data-column-id="review"] article.task-card',
        ).length === count,
      REVIEW_CARD_COUNT,
      { timeout: 10_000 },
    );

    await installDragLogger(page);

    const cards = await reviewCardRects(page);
    expect(cards.length).toBeGreaterThanOrEqual(3);
    const source = cards[2];
    const target = cards[0];
    const targetBandY = target.top + 4;
    const before = await getTask(source.id);

    await page.mouse.move(source.x, source.top + source.height / 2);
    await page.mouse.down();

    let dragHandover = true;
    for (let i = 1; i <= DRAG_STEPS; i++) {
      const t = i / DRAG_STEPS;
      const moved = await moveWithDragHandover(
        page,
        source.x + (target.x - source.x) * t,
        source.top +
          source.height / 2 +
          (targetBandY - (source.top + source.height / 2)) * t,
      );
      if (!moved) {
        dragHandover = false;
        break;
      }
      await page.waitForTimeout(20);
    }
    await releaseWithTimeout(page);
    await page.waitForTimeout(800);

    const log = await readDragLog(page);
    const diagnostics = `dragLog=${JSON.stringify(log)} patches=${JSON.stringify(patches)}`;
    const dragoverOnCard = log.filter(
      (e) => e.type === "dragover" && e.tag === "ARTICLE",
    ).length;
    const drops = log.filter((e) => e.type === "drop").length;
    const after = await getTask(source.id);

    expect(dragHandover, `the browser never claimed the drag. ${diagnostics}`).toBe(true);
    expect(
      dragoverOnCard,
      `expected >=1 dragover on a task card. ${diagnostics}`,
    ).toBeGreaterThanOrEqual(1);
    expect(drops, `expected a drop event. ${diagnostics}`).toBeGreaterThanOrEqual(1);
    expect(
      patches.some((url) => url.includes(`/api/tasks/${source.id}`)),
      `expected a PATCH for the dragged card. ${diagnostics}`,
    ).toBe(true);
    expect(
      after.sortKey,
      `the drop must have persisted a reorder. ${diagnostics}`,
    ).not.toBe(before.sortKey);
  }, 60_000);
});

describe("kanban DnD edge auto-scroll with a real pointer", () => {
  let browser: Browser;
  let tempDir: string;
  let instance: BootedBoard;
  const CARDS = 15;

  async function addTask(body: Record<string, unknown>): Promise<string> {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "#autoscroll", ...body }),
    });
    const j = (await r.json()) as { task?: { id: string } };
    if (!j.task) throw new Error(`create failed: ${JSON.stringify(j)}`);
    return j.task.id;
  }

  async function laneScrollTop(page: Page, laneId: string): Promise<number> {
    return page.evaluate(
      (id) =>
        document.querySelector<HTMLElement>(
          `#kanban-board [data-column-id="${id}"] .column-scroll`,
        )?.scrollTop ?? -1,
      laneId,
    );
  }

  async function laneBox(page: Page, laneId: string) {
    return page.evaluate((id) => {
      const el = document.querySelector(`#kanban-board [data-column-id="${id}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }, laneId);
  }

  async function release(page: Page): Promise<void> {
    await Promise.race([
      page.mouse.up(),
      new Promise<void>((resolve) => setTimeout(resolve, DRAG_HANDOVER_MS)),
    ]);
    await page.waitForTimeout(900);
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "dnd-autoscroll-"));
    instance = await bootBoard(undefined, {
      open: false,
      projectDir: tempDir,
    });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    for (let i = 0; i < CARDS; i++) {
      await addTask({
        title: `SCROLL CARD ${String(i).padStart(2, "0")}`,
        status: "review",
        sortKey: String(i + 1).padStart(16, "0"),
      });
    }
    browser = await chromium.launch({ headless: true });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("scrolls a tall lane so a card below the fold becomes the drop target", async () => {
    const context = await browser.newContext({
      viewport: { width: 1310, height: 720 },
    });
    const page = await context.newPage();
    const guard = guardContext(context);
    const patches: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH") patches.push(req.url());
    });
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll(
          '#kanban-board [data-column-id="review"] article.task-card',
        ).length === n,
      CARDS,
      { timeout: 15_000 },
    );

    const visible = await reviewCardRects(page);
    expect(visible.length).toBeGreaterThanOrEqual(3);
    const source = visible[0];
    const lastVisible = visible[visible.length - 1];
    const lane = await laneBox(page, "review");
    expect(lane).not.toBeNull();
    const scrollTopBefore = await laneScrollTop(page, "review");

    await page.mouse.move(source.x, source.top + source.height / 2);
    await page.mouse.down();
    let handedOver = true;
    for (let i = 1; i <= 6; i++) {
      const t = i / 6;
      const moved = await moveWithDragHandover(
        page,
        source.x,
        source.top +
          source.height / 2 +
          (lane!.bottom - 4 - (source.top + source.height / 2)) * t,
      );
      if (!moved) {
        handedOver = false;
        break;
      }
      await page.waitForTimeout(20);
    }
    expect(handedOver, "the browser never claimed the drag").toBe(true);

    await page.waitForTimeout(1200);
    const scrollTopDuringHold = await laneScrollTop(page, "review");
    expect(
      scrollTopDuringHold,
      `holding at the lane's bottom edge must auto-scroll it (before=${scrollTopBefore}, during=${scrollTopDuringHold})`,
    ).toBeGreaterThan(scrollTopBefore);

    await moveWithDragHandover(page, source.x, lane!.bottom - 4);
    await release(page);

    const after = await getTask(source.id);
    const lastVisibleAfter = await getTask(lastVisible.id);
    expect(
      patches.some((url) => url.includes(`/api/tasks/${source.id}`)),
      `expected a PATCH for the dragged card (patches=${JSON.stringify(patches)})`,
    ).toBe(true);
    expect(
      String(after.sortKey) > String(lastVisibleAfter.sortKey),
      `the card must land below the pre-scroll fold (dragged=${after.sortKey}, lastVisible=${lastVisibleAfter.sortKey})`,
    ).toBe(true);

    guard.assertNoErrors();
    await context.close();
  }, 90_000);

  it("scrolls the board so the clipped done lane is reachable", async () => {
    const viewport = { width: 1310, height: 720 };
    const context = await browser.newContext({
      viewport,
    });
    const page = await context.newPage();
    const guard = guardContext(context);
    const patches: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH") patches.push(req.url());
    });
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.waitForFunction(
      () =>
        document.querySelectorAll(
          '#kanban-board [data-column-id="review"] article.task-card',
        ).length >= 1,
      undefined,
      { timeout: 15_000 },
    );

    const doneBefore = await laneBox(page, "done");
    const boardState = () =>
      page.evaluate(() => {
        const board = document.getElementById("kanban-board")!;
        return {
          scrollLeft: board.scrollLeft,
          maxScroll: board.scrollWidth - board.clientWidth,
        };
      });
    const before = await boardState();
    expect(
      doneBefore!.right > viewport.width,
      `the done lane must start clipped at ${viewport.width}px (right=${doneBefore!.right})`,
    ).toBe(true);

    const visible = await reviewCardRects(page);
    const source = visible[0];
    const edgeX = viewport.width - 40;
    const edgeY = Math.round((doneBefore!.top + doneBefore!.bottom) / 2);

    await page.mouse.move(source.x, source.top + source.height / 2);
    await page.mouse.down();
    let handedOver = true;
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      const moved = await moveWithDragHandover(
        page,
        source.x + (edgeX - source.x) * t,
        source.top +
          source.height / 2 +
          (edgeY - (source.top + source.height / 2)) * t,
      );
      if (!moved) {
        handedOver = false;
        break;
      }
      await page.waitForTimeout(20);
    }
    expect(handedOver, "the browser never claimed the drag").toBe(true);

    let stable = 0;
    let previous = -1;
    const holdDeadline = Date.now() + 10_000;
    while (Date.now() < holdDeadline && stable < 4) {
      await page.waitForTimeout(200);
      const current = (await boardState()).scrollLeft;
      stable = current === previous ? stable + 1 : 0;
      previous = current;
    }
    const during = await boardState();
    expect(
      during.scrollLeft,
      `holding at the board's right edge must auto-scroll it (before=${before.scrollLeft}, during=${during.scrollLeft})`,
    ).toBeGreaterThan(before.scrollLeft);

    const doneDuring = await laneBox(page, "done");
    expect(
      doneDuring!.right,
      `the done lane must scroll into view (scrollLeft=${during.scrollLeft}/${during.maxScroll})`,
    ).toBeLessThanOrEqual(viewport.width + 1);
    const underPointer = await page.evaluate(
      (p) => {
        const el = document.elementFromPoint(p.x, p.y);
        return (
          el?.closest("[data-column-id]")?.getAttribute("data-column-id") ??
          null
        );
      },
      { x: edgeX, y: edgeY },
    );
    expect(
      underPointer,
      `the done lane must be reachable where the pointer is held (got ${underPointer})`,
    ).toBe("done");

    await moveWithDragHandover(page, edgeX, edgeY);
    await release(page);

    const after = await getTask(source.id);
    expect(
      patches.some((url) => url.includes(`/api/tasks/${source.id}`)),
      `expected a PATCH for the dragged card (patches=${JSON.stringify(patches)})`,
    ).toBe(true);
    expect(
      after.status,
      "the drop must have moved the card into the done lane",
    ).toBe("done");

    guard.assertNoErrors();
    await context.close();
  }, 90_000);
});
