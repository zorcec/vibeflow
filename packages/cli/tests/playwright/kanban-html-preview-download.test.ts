/**
 * Playwright e2e — an HTML attachment previews INSIDE the modal and the
 * download it offers keeps the real filename and the exact bytes
 * (ticket ra4b0ckvwcbzza3m8qvwrhkk: "downloading an html file locally got
 * 8257bad7-78ad-483e-9720-ec706849d407 not the real file name").
 *
 * The preview used to open in a new tab as a `blob:` URL — saving that tab
 * named the file after the blob's v4 id. Now:
 *   - clicking the file opens `#file-preview-modal` with an IFRAME whose
 *     `sandbox` grants nothing (`""` — no allow-scripts, no
 *     allow-same-origin), so stored HTML renders but never executes;
 *   - the modal's Download link saves `suggestedFilename() === file.name`
 *     and the saved bytes hash equal to the uploaded bytes.
 *
 * Hermetic: own scratch project, own ephemeral port, own temp upload file.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { getFreePort } from "../ports.js";
import { guardContext, type ErrorGuard } from "./error-guard";

const FILE_NAME = "proposal-agent-visibility.html";
const FILE_BODY =
  "<!doctype html><html><head><title>Proposal</title></head><body>agent visibility proposal</body></html>";

let PORT = 0;
let BASE = "";
let tempDir: string;
let uploadDir: string;
let instance: ServeInstance;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let guard: ErrorGuard;
let taskId = "";

const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

async function createTask(title: string): Promise<string> {
  const res = await fetch(`${BASE}/api/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, selector: "/" }),
  });
  const body = (await res.json()) as { task?: { id: string } };
  if (!body.task) throw new Error(`create failed: ${JSON.stringify(body)}`);
  return body.task.id;
}

describe("html attachment: in-modal sandboxed preview + named download", () => {
  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "vibeflow-html-preview-"));
    uploadDir = mkdtempSync(join(tmpdir(), "vibeflow-html-preview-upload-"));
    writeFileSync(join(uploadDir, FILE_NAME), FILE_BODY);

    let lastErr: unknown;
    for (let attempt = 0; attempt < 3 && !instance; attempt++) {
      try {
        PORT = await getFreePort();
        instance = await serve(undefined, {
          port: PORT,
          open: false,
          projectDir: tempDir,
        });
      } catch (err) {
        lastErr = err;
      }
    }
    if (!instance) throw lastErr;
    BASE = `http://localhost:${PORT}`;
    taskId = await createTask("HTML preview task");

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* first-run tour may swallow clicks — same guard as the files-pane spec */
      }
    });
    page = await context.newPage();
    guard = guardContext(context);

    await page.goto(`${BASE}/kanban`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board", { timeout: 15_000 });
    await page.evaluate((id) => {
      (document.querySelector(`[data-task-id="${id}"]`) as HTMLElement | null)?.click();
    }, taskId);
    await page.waitForSelector("#detail-panel.open", { timeout: 15_000 });
    await page.click("#dp-tab-files");
    await page.waitForSelector("#dp-files-pane:not([style*='none'])", { timeout: 5_000 });
    await page.setInputFiles("#dp-file-upload", join(uploadDir, FILE_NAME));

    const deadline = Date.now() + 10_000;
    for (;;) {
      const res = await fetch(`${BASE}/api/tasks/${taskId}/files`);
      const body = (await res.json()) as { files?: Array<{ name: string }> };
      if (body.files?.some((f) => f.name === FILE_NAME)) break;
      if (Date.now() > deadline) throw new Error("upload never landed");
      await new Promise((r) => setTimeout(r, 100));
    }
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it("[task-panel.files-attach-preview-and-delete] previews in a fully sandboxed iframe and downloads with the real name and bytes", async () => {
    // Preview: the file NAME opens the modal (not a new tab).
    await page.locator(`#dp-files-pane [title="${FILE_NAME}"]`).first().click();
    await page.waitForSelector("#file-preview-modal", { timeout: 10_000 });
    const frame = await page.waitForSelector("#file-preview-html", { timeout: 10_000 });

    // The frame grants nothing: no scripts, no same origin.
    const sandbox = await frame.getAttribute("sandbox");
    expect(sandbox).not.toBeNull();
    expect(sandbox).toBe("");
    expect(sandbox).not.toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    // It renders the stored bytes from an object URL — never a navigation.
    const src = (await frame.getAttribute("src")) ?? "";
    expect(src.startsWith("blob:")).toBe(true);
    // No second tab: the blob/new-tab preview is gone.
    expect(context.pages()).toHaveLength(1);

    // Download: the modal's named link, not the URL's id.
    const pending = page.waitForEvent("download", { timeout: 10_000 });
    await page.locator('#file-preview-modal a[title="Download"]').first().click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(FILE_NAME);

    const saved = join(tmpdir(), `html-preview-${FILE_NAME}`);
    await download.saveAs(saved);
    expect(sha256(readFileSync(saved))).toBe(sha256(Buffer.from(FILE_BODY)));
    expect(readFileSync(saved, "utf8")).toBe(FILE_BODY);
    rmSync(saved, { force: true });
  }, 60_000);
});
