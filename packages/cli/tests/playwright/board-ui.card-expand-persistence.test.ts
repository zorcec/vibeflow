/**
 * Playwright e2e — feature `board-ui.card-expand-persistence`:
 * a card stays expanded across a reload, collapses for another user, and the
 * unread dot clears once the card is opened.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardPage, type ErrorGuard } from "./error-guard.js";
import { getCurrentUserId, findTaskFilePath } from "../../src/core/tasks.js";
import { writeConfig } from "../../src/core/config.js";

let BASE = "";
let API = "";

describe("kanban per-user expand state (CLI)", () => {
  let tempDir: string;
  let instance: BootedBoard;
  let browser: Browser;
  let page: Page;
  let guard: ErrorGuard;

  async function createTask(
    title: string,
    links?: Array<{ taskId: string; type: string }>,
  ): Promise<{ id: string; title: string }> {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, selector: "/", links }),
    });
    expect(res.ok).toBe(true);
    const body = (await res.json()) as { task: { id: string } };
    return { id: body.task.id, title };
  }

  function persistedTask(id: string) {
    return JSON.parse(readFileSync(findTaskFilePath(tempDir, id)!, "utf-8")) as {
      expandedBy?: string[];
      openedBy?: string[];
    };
  }

  async function gotoBoard() {
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board article.task-card", {
      timeout: 15_000,
    });
  }

  const cardSelector = (taskId: string) => `[data-task-id="${taskId}"]`;

  beforeAll(async () => {
    process.env.USER = "expand-user-a";
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-expand-"));
    instance = await bootBoard(undefined, {
      open: false,
      projectDir: tempDir,
      _testToken: null,
      _testWorkspace: null,
    });
    BASE = `http://localhost:${instance.port}`;
    API = `${BASE}/api/tasks`;
    writeConfig(tempDir, { mode: "attach", port: instance.port });
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
    guard = guardPage(page);
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("keeps a card expanded per user across reloads and clears the unread dot only on open", async () => {
    // Step: expansion persists per user across reloads.
    const parent = await createTask("Parent with children");
    await createTask("Child of parent", [
      { taskId: parent.id, type: "parent" },
    ]);
    await gotoBoard();

    const chip = page.locator(
      `${cardSelector(parent.id)} [data-role="children-toggle"]`,
    );
    const zone = page.locator(
      `${cardSelector(parent.id)} [data-role="children-block"]`,
    );
    await expect.poll(() => chip.getAttribute("aria-expanded")).toBe("false");
    await expect.poll(() => zone.getAttribute("data-expanded")).toBe("false");

    await chip.click();
    await expect.poll(() => zone.getAttribute("data-expanded")).toBe("true");
    await expect
      .poll(() => persistedTask(parent.id).expandedBy)
      .toEqual([getCurrentUserId()]);

    await gotoBoard();
    await expect.poll(() => chip.getAttribute("aria-expanded")).toBe("true");
    await expect.poll(() => zone.getAttribute("data-expanded")).toBe("true");

    process.env.USER = "expand-user-b";
    await gotoBoard();
    await expect.poll(() => chip.getAttribute("aria-expanded")).toBe("false");
    await chip.click();
    await expect.poll(() => persistedTask(parent.id).expandedBy).toEqual([
      "expand-user-a",
      "expand-user-b",
    ]);

    process.env.USER = "expand-user-a";
    await gotoBoard();
    await expect.poll(() => chip.getAttribute("aria-expanded")).toBe("true");

    // Step: the unread dot shows only until the card is opened.
    process.env.USER = "expand-user-b";
    const task = await createTask("Unopened card");
    process.env.USER = "expand-user-a";
    await gotoBoard();

    const dot = page.locator(`${cardSelector(task.id)} span[title="Unread"]`);
    await expect.poll(() => dot.count()).toBe(1);

    const own = await createTask("Own card");
    await gotoBoard();
    const ownDot = page.locator(
      `${cardSelector(own.id)} span[title="Unread"]`,
    );
    await expect.poll(() => ownDot.count()).toBe(0);

    await page.evaluate((taskId) => {
      (
        document.querySelector(`[data-task-id="${taskId}"]`) as HTMLElement
      ).click();
    }, task.id);
    await page.waitForSelector("#detail-panel.open");
    await expect
      .poll(() => persistedTask(task.id).openedBy)
      .toEqual(["expand-user-b", "expand-user-a"]);
    await expect.poll(() => dot.count()).toBe(0);
  }, 120_000);
});
