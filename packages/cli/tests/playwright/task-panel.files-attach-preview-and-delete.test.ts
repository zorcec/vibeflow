/**
 * Playwright e2e — feature `task-panel.files-attach-preview-and-delete`:
 * upload, preview (Markdown / sandboxed HTML) and delete a task file for real,
 * including a named download with the exact uploaded bytes.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

let BASE = "";
let API = "";
const NOTES_NAME = "notes.md";
const NOTES_BODY = "# Cycle notes\n\nUploaded by kanban-files-pane.test.ts\n";
const HTML_NAME = "proposal-agent-visibility.html";
const HTML_BODY =
  "<!doctype html><html><head><title>Proposal</title></head><body>agent visibility proposal</body></html>";

const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

describe("task files attach, preview and delete", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let uploadDir: string;
  let instance: BootedBoard;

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

  async function listFiles(taskId: string): Promise<Array<{ name: string }>> {
    const res = await fetch(`${API}/${taskId}/files`);
    const body = (await res.json()) as { files?: Array<{ name: string }> };
    return body.files ?? [];
  }

  async function openFilesPane(taskId: string): Promise<void> {
    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.evaluate((id) => {
      (
        document.querySelector(`[data-task-id="${id}"]`) as HTMLElement | null
      )?.click();
    }, taskId);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    await page.click("#dp-tab-files");
    await page.waitForSelector("#dp-files-pane:not([style*='none'])", {
      timeout: 5_000,
    });
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "files-pane-pw-"));
    uploadDir = mkdtempSync(join(tmpdir(), "files-pane-upload-"));
    writeFileSync(join(uploadDir, NOTES_NAME), NOTES_BODY);
    writeFileSync(join(uploadDir, HTML_NAME), HTML_BODY);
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
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it("files upload, preview sandboxed, download with real bytes and delete for real", async () => {
    // Step: uploads a picked file, previews it, and deletes it for real
    {
    const taskId = await createTask("File cycle task");
    await openFilesPane(taskId);
    await expect
      .poll(() => page.getByText("No files attached.").isVisible(), {
        timeout: 10_000,
      })
      .toBe(true);

    await page.setInputFiles("#dp-file-upload", join(uploadDir, NOTES_NAME));
    await expect
      .poll(
        async () =>
          (await listFiles(taskId)).some((f) => f.name === NOTES_NAME),
        { timeout: 10_000 },
      )
      .toBe(true);
    await expect
      .poll(
        () => page.locator(`#dp-files-pane [title="${NOTES_NAME}"]`).count(),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(0);
    expect(await page.getByText("No files attached.").count()).toBe(0);

    await page
      .locator(`#dp-files-pane [title="${NOTES_NAME}"]`)
      .first()
      .click();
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

    await page.click(`#dp-files-pane button[title="Delete"]`);
    await page.waitForSelector("#confirm-modal", { timeout: 5_000 });
    await expect
      .poll(() => page.locator("#confirm-modal").innerText(), { timeout: 5_000 })
      .toContain(NOTES_NAME);
    await page.click("#confirm-modal-confirm");
    await page.waitForFunction(() => !document.getElementById("confirm-modal"), {
      timeout: 5_000,
    });

    await expect
      .poll(async () => (await listFiles(taskId)).length, { timeout: 10_000 })
      .toBe(0);
    await expect
      .poll(
        () => page.locator(`#dp-files-pane [title="${NOTES_NAME}"]`).count(),
        { timeout: 10_000 },
      )
      .toBe(0);

    // Reload: the delete survived — no resurrection from disk.
    await openFilesPane(taskId);
    await expect
      .poll(() => page.getByText("No files attached.").isVisible(), {
        timeout: 10_000,
      })
      .toBe(true);
    expect((await listFiles(taskId)).length).toBe(0);
    }

    // Step: previews HTML in a fully sandboxed iframe and downloads with the real name and bytes
    {
    const taskId = await createTask("HTML preview task");
    await openFilesPane(taskId);
    await page.setInputFiles("#dp-file-upload", join(uploadDir, HTML_NAME));
    await expect
      .poll(
        async () => (await listFiles(taskId)).some((f) => f.name === HTML_NAME),
        { timeout: 10_000 },
      )
      .toBe(true);

    await page
      .locator(`#dp-files-pane [title="${HTML_NAME}"]`)
      .first()
      .click();
    await page.waitForSelector("#file-preview-modal", { timeout: 10_000 });
    const frame = await page.waitForSelector("#file-preview-html", {
      timeout: 10_000,
    });

    const sandbox = await frame.getAttribute("sandbox");
    expect(sandbox).not.toBeNull();
    expect(sandbox).toBe("");
    expect(sandbox).not.toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    const src = (await frame.getAttribute("src")) ?? "";
    expect(src.startsWith("blob:")).toBe(true);
    expect(context.pages()).toHaveLength(1);

    const pending = page.waitForEvent("download", { timeout: 10_000 });
    await page
      .locator('#file-preview-modal a[title="Download"]')
      .first()
      .click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(HTML_NAME);

    const saved = join(tmpdir(), `files-download-${Date.now()}-${HTML_NAME}`);
    await download.saveAs(saved);
    try {
      expect(sha256(readFileSync(saved))).toBe(sha256(Buffer.from(HTML_BODY)));
      expect(readFileSync(saved, "utf8")).toBe(HTML_BODY);
    } finally {
      rmSync(saved, { force: true });
    }
    }
  }, 180000);
});
