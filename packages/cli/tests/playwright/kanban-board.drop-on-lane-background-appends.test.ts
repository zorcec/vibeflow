/**
 * Playwright e2e — feature `kanban-board.drop-on-lane-background-appends`:
 * dropping on a lane's empty space appends to the bottom of that lane.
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

describe("kanban drop on lane background appends", () => {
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
    return (await r.json()) as { sortKey?: string; status?: string };
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "drop-lane-bg-pw-"));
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

  it("dropping a card on the empty lane background appends it to the bottom", async () => {
    const existingDone = await createTask({
      title: "DONE EXISTING",
      status: "done",
      sortKey: "0000000010000000",
    });
    const dragged = await createTask({
      title: "BG-TEST",
      status: "todo",
      sortKey: "0000000040000000",
    });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (ids) =>
        ids.every((id) =>
          document.querySelector(`article[data-task-id="${id}"]`),
        ),
      [existingDone, dragged],
      { timeout: 10_000 },
    );

    const result = await dispatchDrag(
      page,
      dragged,
      '[data-column-id="done"] .column-scroll',
      { x: 100, y: 300 },
      true,
    );
    expect(result).toEqual({ success: true });

    await page.waitForFunction(
      (args) => {
        const done = document.querySelector(
          `[data-column-id="done"] article[data-task-id="${args.dragged}"]`,
        );
        return !!done;
      },
      { dragged },
      { timeout: 10_000 },
    );

    const after = await getTask(dragged);
    const existing = await getTask(existingDone);
    expect(after.status).toBe("done");
    expect(String(after.sortKey) > String(existing.sortKey)).toBe(true);
  }, 30_000);
});
