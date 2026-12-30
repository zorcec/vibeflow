/**
 * Playwright e2e — feature `task-panel.description-preview-and-edit`:
 * a description is read by default and edited when clicked — links inside
 * preview still open, and blur switches back to the rendered preview.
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

describe("description preview and edit", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selector: "/", ...body }),
    });
    const data = (await res.json()) as { success?: boolean; task?: { id: string } };
    expect(data.success).toBe(true);
    const id = data.task?.id;
    if (!id) throw new Error(`create failed: ${JSON.stringify(data)}`);
    return id;
  }

  async function openBoardWith(...ids: string[]): Promise<void> {
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (wanted) =>
        wanted.every((id) => !!document.querySelector(`[data-task-id="${id}"]`)),
      ids,
      { timeout: 10_000 },
    );
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "desc-preview-pw-"));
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
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("description preview keeps links working, edits on non-link click and switches by focus", async () => {
    // Step: stays open when clicking a #task reference link in markdown preview
    {
    const taskA = await createTask({
      title: "Panel host task",
      description: "",
    });
    const taskB = await createTask({
      title: "Panel linked task",
      description: "",
    });
    await openBoardWith(taskA, taskB);

    await page.click(`[data-task-id="${taskA}"]`);
    await page.waitForSelector("#detail-panel.open");
    await page.click("#dp-tab-details");

    await page.click("#dp-desc-preview");
    await page.waitForSelector("#dp-desc", { timeout: 3_000 });
    await page.fill("#dp-desc", `#${taskB} `);
    await page.evaluate(() => {
      (document.getElementById("dp-desc") as HTMLTextAreaElement | null)?.blur();
    });
    await page.waitForSelector(`#dp-desc-preview a[data-task-ref="${taskB}"]`, {
      timeout: 5_000,
    });

    await page.click(`#dp-desc-preview a[data-task-ref="${taskB}"]`);

    expect(
      await page.evaluate(
        () =>
          document.getElementById("detail-panel")?.classList.contains("open") ??
          false,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() => window.location.pathname + window.location.hash),
    ).toBe(`/kanban/${taskB}`);
    await page.waitForFunction(
      (expectedTitle) =>
        (document.getElementById("dp-title") as HTMLInputElement | null)
          ?.value === expectedTitle,
      "Panel linked task",
      { timeout: 5_000 },
    );
    }

    // Step: clicking the non-link area of a preview enters edit mode
    {
    const taskId = await createTask({
      title: "Preview click task",
      description: "Some description text",
    });
    await openBoardWith(taskId);

    await page.click(`[data-task-id="${taskId}"]`);
    await page.waitForSelector("#detail-panel.open");
    await page.click("#dp-tab-details");

    await page.waitForSelector("#dp-desc-preview", { state: "visible" });
    expect(await page.isHidden("#dp-desc")).toBe(true);

    await page.click("#dp-desc-preview");
    await page.waitForSelector("#dp-desc", { state: "visible", timeout: 3_000 });
    expect(await page.inputValue("#dp-desc")).toBe("Some description text");
    }

    // Step: switches between preview and editor based on focus (Grammarly regression)
    {
    const title = `Preview tab test ${Date.now()}`;
    const taskId = await createTask({
      title,
      description: "**Bold** text",
    });
    await openBoardWith(taskId);

    await page.click(`[data-task-id="${taskId}"]`);
    await page.waitForSelector("#dp-desc-preview", { timeout: 5_000 });
    await page.waitForFunction(() => !document.getElementById("dp-desc"), {
      timeout: 3_000,
    });

    await page.click("#dp-desc-preview");
    await page.waitForSelector("#dp-desc", { timeout: 3_000 });
    expect(await page.isVisible("#dp-desc")).toBe(true);

    await page.click("#dp-title");
    await page.waitForSelector("#dp-desc-preview", { timeout: 3_000 });
    const previewRendered = await page.evaluate(() => {
      const strong = document
        .getElementById("dp-desc-preview")
        ?.querySelector("strong");
      return !!strong && /bold/i.test(strong.textContent || "");
    });
    expect(previewRendered).toBe(true);
    }
  }, 120000);
});
