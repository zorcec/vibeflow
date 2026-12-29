/**
 * Playwright e2e — the Files pane's full file cycle: upload → preview →
 * confirm-delete, each step verified against the server, not just the DOM.
 *
 * The pane is the only place a user can manage a task's attachments, and
 * every half of the cycle has shipped broken somewhere else:
 *  - an upload that renders a row but never lands on disk (assert the API
 *    list, not just the row),
 *  - a preview that opens for the wrong file or never closes,
 *  - a delete that removes the row but leaves the file served (the row is
 *    re-listed from disk, so a reload is the honest check) — and the delete
 *    goes through ConfirmModal, so the confirm step is pinned here too.
 *
 * Hermetic: own scratch project, own ephemeral port, own temp upload file —
 * every byte removed in `afterAll`. Selectors are ids, roles and stable
 * `title` attributes; no CSS classes.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { getFreePort } from "../ports.js";
import { guardContext, type ErrorGuard } from "./error-guard";

let PORT = 0;
let BASE = "";
let API = "";

let tempDir: string;
let uploadDir: string;
let instance: ServeInstance;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let guard: ErrorGuard;
let taskId = "";

const FILE_NAME = "notes.md";
const FILE_BODY = "# Cycle notes\n\nUploaded by kanban-files-pane.test.ts\n";

interface FileListResponse {
  files?: Array<{ name: string }>;
}

async function listFiles(): Promise<Array<{ name: string }>> {
  const res = await fetch(`${API}/${taskId}/files`);
  const body = (await res.json()) as FileListResponse;
  return body.files ?? [];
}

async function createTask(title: string): Promise<string> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, selector: "/" }),
  });
  const body = (await res.json()) as { task?: { id: string } };
  if (!body.task) throw new Error(`create failed: ${JSON.stringify(body)}`);
  return body.task.id;
}

/** Open the task in the panel and switch to the Files pane. */
async function openFilesPane(): Promise<void> {
  await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#kanban-board", { timeout: 15_000 });
  await page.evaluate((id) => {
    (document.querySelector(`[data-task-id="${id}"]`) as HTMLElement | null)?.click();
  }, taskId);
  await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
  await page.click("#dp-tab-files");
  await page.waitForSelector("#dp-files-pane:not([style*='none'])", {
    timeout: 5_000,
  });
}

function rowCount(): Promise<number> {
  return page.locator(`#dp-files-pane [title="${FILE_NAME}"]`).count();
}

describe("files pane upload → preview → delete (CLI)", () => {
  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-files-pane-"));
    uploadDir = mkdtempSync(join(tmpdir(), "vibeflow-files-pane-upload-"));
    writeFileSync(join(uploadDir, FILE_NAME), FILE_BODY);

    let lastErr: unknown;
    const opened: ServeInstance[] = [];
    for (let attempt = 0; attempt < 3 && !instance; attempt++) {
      try {
        PORT = await getFreePort();
        opened.push(
          await serve(undefined, {
            port: PORT,
            open: false,
            projectDir: tempDir,
          }),
        );
        instance = opened[opened.length - 1];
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
    taskId = await createTask("File cycle task");

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // Pin the first-run tour as seen — its backdrop swallows clicks
    // (measured in kanban.test.ts).
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable: the tour will open and the specs below will say so */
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
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it("[task-panel.files-attach-preview-and-delete] uploads a picked file, previews it, and deletes it for real", async () => {
    await openFilesPane();
    await expect
      .poll(() => page.getByText("No files attached.").isVisible(), {
        timeout: 10_000,
      })
      .toBe(true);

    // ── Upload ──
    await page.setInputFiles("#dp-file-upload", join(uploadDir, FILE_NAME));
    await expect
      .poll(async () => (await listFiles()).some((f) => f.name === FILE_NAME), {
        timeout: 10_000,
      })
      .toBe(true);
    // The row is re-listed from disk, so the row and the API can't disagree.
    await expect.poll(rowCount, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(await page.getByText("No files attached.").count()).toBe(0);

    // ── Preview: opens for THIS file, then closes ──
    await page.locator(`#dp-files-pane [title="${FILE_NAME}"]`).first().click();
    await page.waitForSelector("#file-preview-modal", { timeout: 10_000 });
    await page.waitForSelector("#file-preview-md", { timeout: 10_000 });
    await expect
      .poll(() => page.locator("#file-preview-md").innerText(), {
        timeout: 5_000,
      })
      .toContain("Uploaded by kanban-files-pane.test.ts");
    await page.click("#file-preview-close");
    await page.waitForFunction(
      () => !document.getElementById("file-preview-modal"),
      { timeout: 5_000 },
    );

    // ── Delete: names the file, confirms, row AND server both drop it ──
    await page.click(`#dp-files-pane button[title="Delete"]`);
    await page.waitForSelector("#confirm-modal", { timeout: 5_000 });
    await expect
      .poll(() => page.locator("#confirm-modal").innerText(), { timeout: 5_000 })
      .toContain(FILE_NAME);
    await page.click("#confirm-modal-confirm");
    await page.waitForFunction(() => !document.getElementById("confirm-modal"), {
      timeout: 5_000,
    });

    await expect
      .poll(async () => (await listFiles()).length, { timeout: 10_000 })
      .toBe(0);
    await expect.poll(rowCount, { timeout: 10_000 }).toBe(0);

    // ── Reload: the delete survived — no resurrection from disk ──
    await openFilesPane();
    await expect
      .poll(() => page.getByText("No files attached.").isVisible(), {
        timeout: 10_000,
      })
      .toBe(true);
    expect((await listFiles()).length).toBe(0);
  }, 60_000);
});
