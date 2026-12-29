/**
 * Playwright e2e — feature `task-panel.paste-an-image-onto-a-task`:
 * pasting an image into a task uploads it as a file on that task.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { openActivityTab } from "./kanban-helpers.js";

let BASE = "";
let API = "";

const PNG_BYTES = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120,
  156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 90, 186, 57, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
];

describe("pasting an image onto a task", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "paste-image-pw-"));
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

  async function pasteImageIntoPanel(name: string): Promise<void> {
    await page.evaluate(
      ({ bytes, fileName }) => {
        const panel = document.getElementById("detail-panel");
        if (!panel) return;
        const file = new File([new Uint8Array(bytes)], fileName, {
          type: "image/png",
        });
        const dt = new DataTransfer();
        dt.items.add(file);
        panel.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          }),
        );
      },
      { bytes: PNG_BYTES, fileName: name },
    );
  }

  it("pasting an image in the detail panel uploads it as a task file", async () => {
    const title = `Paste image regression task ${Date.now()}`;
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, description: "paste", selector: "/" }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);
    const taskId = data.task!.id;

    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await page.click(`[data-task-id="${taskId}"]`);
    await page.waitForSelector("#detail-panel.open");

    await pasteImageIntoPanel("clipboard.png");
    await page.waitForFunction(
      async (args) => {
        const r = await fetch(`${args.api}/${args.id}/files`);
        const body = (await r.json()) as { files?: Array<{ name: string }> };
        return (body.files || []).some((f) =>
          /^paste-.*\.(png|jpg)$/i.test(f.name),
        );
      },
      { api: API, id: taskId },
      { timeout: 10_000 },
    );

    expect(
      await page.evaluate(
        () =>
          document
            .getElementById("dp-tab-details")
            ?.classList.contains("active") ?? false,
      ),
    ).toBe(true);

    await openActivityTab(page);
    await page.waitForSelector("#dp-comment-input");
    await pasteImageIntoPanel("clipboard-2.png");

    await page.waitForFunction(
      async (args) => {
        const r = await fetch(`${args.api}/${args.id}/files`);
        const body = (await r.json()) as { files?: Array<{ name: string }> };
        return (
          (body.files || []).filter((f) =>
            /^paste-.*\.(png|jpg)$/i.test(f.name),
          ).length >= 2
        );
      },
      { api: API, id: taskId },
      { timeout: 10_000 },
    );
    expect(
      await page.evaluate(
        () =>
          document
            .getElementById("dp-tab-activity")
            ?.classList.contains("active") ?? false,
      ),
    ).toBe(true);

    // The first image becomes the task's card thumbnail.
    await page.waitForFunction(
      (id) => {
        const card = document.querySelector(`[data-task-id="${id}"]`);
        return !!card?.querySelector('img[alt="Task screenshot"]');
      },
      taskId,
      { timeout: 8_000 },
    );

    await page.click(`[data-task-id="${taskId}"]`);
    await page.waitForSelector("#detail-panel.open");
    await page.click("#dp-tab-details");
    await page.waitForSelector("#dp-screenshot-preview img[alt='Task screenshot']", {
      timeout: 8_000,
    });
    const actions = await page.$$eval("#dp-screenshot-preview button", (btns) =>
      btns.map((b) => b.textContent?.trim() ?? ""),
    );
    expect(actions).toContain("Preview");
    expect(actions).toContain("Remove");
  }, 60_000);
});
