/**
 * Playwright e2e — feature `overlay.paste-a-file-into-the-report`:
 * pasting a file into the overlay report shows a chip, saving uploads it onto
 * the created task, non-image files keep their name, and × clears the chip.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const FIXTURE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Paste fixture</title>
  <style>
    body { font-family: sans-serif; background: #0f172a; color: #e2e8f0; }
  </style>
</head>
<body>
  <main data-vibeflow-id="paste-main">
    <h1 data-vibeflow-id="paste-title">Paste target</h1>
    <button data-vibeflow-id="paste-cta">Paste Action</button>
  </main>
</body>
</html>`;

const PNG_BYTES = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120,
  156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 90, 186, 57, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
];

describe("overlay popover paste-to-attach", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let base = "";

  async function isAnnotating(): Promise<boolean> {
    return page.evaluate(() =>
      document.body.classList.contains("vibeflow-overlay-active"),
    );
  }

  async function openPopover(targetId: string): Promise<void> {
    if (!(await isAnnotating())) await page.keyboard.press("Alt+a");
    await page.click(`[data-vibeflow-id="${targetId}"]`);
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !!host?.shadowRoot?.querySelector(".vibeflow-popover");
      },
      undefined,
      { timeout: 5_000 },
    );
  }

  async function closePopover(): Promise<void> {
    if (await isAnnotating()) await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return !host?.shadowRoot?.querySelector(".vibeflow-popover");
      },
      undefined,
      { timeout: 5_000 },
    );
    if (await isAnnotating()) await page.keyboard.press("Escape");
  }

  async function pasteIntoPopover(kind: "image" | "csv"): Promise<void> {
    await page.evaluate(
      ({ bytes, pasteKind }) => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        const textarea = host?.shadowRoot?.querySelector(
          ".vibeflow-popover textarea",
        ) as HTMLElement | null;
        if (!textarea) throw new Error("popover textarea not found");
        const dt = new DataTransfer();
        if (pasteKind === "image") {
          dt.items.add(
            new File([new Uint8Array(bytes)], "clipboard.png", {
              type: "image/png",
            }),
          );
        } else {
          dt.items.add(new File(["a,b\n1,2\n"], "data.csv", { type: "text/csv" }));
        }
        textarea.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          }),
        );
      },
      { bytes: PNG_BYTES, pasteKind: kind },
    );
  }

  async function chipCount(): Promise<number> {
    return page.evaluate(() => {
      const host = document.querySelector(
        "#vibeflow-studio-root",
      ) as HTMLElement;
      return (
        host?.shadowRoot?.querySelectorAll(".vibeflow-paste-chip").length ?? 0
      );
    });
  }

  async function waitForChips(n: number): Promise<void> {
    await page.waitForFunction(
      (expected) => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return (
          (host?.shadowRoot?.querySelectorAll(".vibeflow-paste-chip").length ??
            0) >= expected
        );
      },
      n,
      { timeout: 10_000 },
    );
  }

  async function taskIdByTitle(title: string): Promise<string> {
    const tasks = (await fetch(`${base}/api/tasks`).then((r) =>
      r.json(),
    )) as { tasks: Array<{ id: string; title: string }> };
    const task = tasks.tasks.find((t) => t.title === title);
    expect(task).toBeDefined();
    return task!.id;
  }

  async function waitForFile(
    taskId: string,
    match: RegExp,
  ): Promise<Array<{ name: string }>> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const res = await fetch(`${base}/api/tasks/${taskId}/files`);
      const data = (await res.json()) as {
        files?: Array<{ name: string }>;
      };
      const matching = (data.files ?? []).filter((f) => match.test(f.name));
      if (matching.length > 0) return matching;
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for file ${match}; files=${JSON.stringify(data.files ?? [])}`,
        );
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function savePopoverWithTitle(title: string): Promise<void> {
    await page.evaluate((value) => {
      const host = document.querySelector(
        "#vibeflow-studio-root",
      ) as HTMLElement;
      const input = host?.shadowRoot?.querySelector(
        ".vibeflow-popover input[type='text']",
      ) as HTMLInputElement | null;
      if (input) input.value = value;
      (
        host?.shadowRoot?.querySelector(
          ".vibeflow-popover .btn-primary",
        ) as HTMLElement | null
      )?.click();
    }, title);
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "overlay-paste-pw-"));
    writeFileSync(join(tempDir, "index.html"), FIXTURE_HTML, "utf-8");
    instance = await bootBoard(join(tempDir, "index.html"), { open: false });
    base = `http://localhost:${instance.port}`;
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(base);
    await page.waitForFunction(
      () =>
        !!(document.querySelector("#vibeflow-studio-root") as HTMLElement)
          ?.shadowRoot,
      undefined,
      { timeout: 10_000 },
    );
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("pasted images and csv files show chips, upload on save and clear on remove", async () => {
    // Step: pasting an image shows a thumbnail chip with the pasted name
    {
    await openPopover("paste-cta");
    await pasteIntoPopover("image");
    await waitForChips(1);
    const name = await page.evaluate(() => {
      const host = document.querySelector(
        "#vibeflow-studio-root",
      ) as HTMLElement;
      return (
        host?.shadowRoot?.querySelector(".vibeflow-paste-name")?.textContent ??
        ""
      );
    });
    expect(name).toMatch(/^paste-.*\.webp$/);
    const thumb = await page.evaluate(() => {
      const host = document.querySelector(
        "#vibeflow-studio-root",
      ) as HTMLElement;
      const img = host?.shadowRoot?.querySelector(
        ".vibeflow-paste-chip img",
      ) as HTMLImageElement | null;
      return {
        src: img?.getAttribute("src") ?? "",
        w: img?.getBoundingClientRect().width ?? 0,
      };
    });
    expect(thumb.src.startsWith("blob:")).toBe(true);
    expect(thumb.w).toBeGreaterThan(0);
    await closePopover();
    }

    // Step: saving uploads the pasted screenshot onto the created task
    {
    await openPopover("paste-cta");
    await pasteIntoPopover("image");
    await waitForChips(1);
    await savePopoverWithTitle("Overlay paste screenshot task");

    const taskId = await taskIdByTitle("Overlay paste screenshot task");
    const files = await waitForFile(taskId, /^paste-.*\.webp$/);
    expect(files).toHaveLength(1);
    const bytes = new Uint8Array(
      await fetch(
        `${base}/api/tasks/${taskId}/files/${encodeURIComponent(files[0].name)}`,
      ).then((r) => r.arrayBuffer()),
    );
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe("WEBP");
    await closePopover();
    }

    // Step: pasting a csv attaches it with its name kept
    {
    await openPopover("paste-title");
    await pasteIntoPopover("csv");
    await waitForChips(1);
    const chip = await page.evaluate(() => {
      const host = document.querySelector(
        "#vibeflow-studio-root",
      ) as HTMLElement;
      const el = host?.shadowRoot?.querySelector(".vibeflow-paste-chip");
      return {
        name:
          el?.querySelector(".vibeflow-paste-name")?.textContent ?? "",
        hasImg: !!el?.querySelector("img"),
        icon: el?.querySelector(".vibeflow-paste-fileicon")?.textContent ?? "",
      };
    });
    expect(chip.name).toBe("data.csv");
    expect(chip.hasImg).toBe(false);
    expect(chip.icon).not.toBe("");

    await savePopoverWithTitle("Overlay paste csv task");
    const taskId = await taskIdByTitle("Overlay paste csv task");
    const files = await waitForFile(taskId, /^data\.csv$/);
    expect(files).toHaveLength(1);
    await closePopover();
    }

    // Step: × removes the buffered screenshot without creating a task
    {
    const before = (await fetch(`${base}/api/tasks`).then((r) =>
      r.json(),
    )) as { tasks: unknown[] };
    await openPopover("paste-cta");
    await pasteIntoPopover("image");
    await waitForChips(1);
    await page.evaluate(() => {
      const host = document.querySelector(
        "#vibeflow-studio-root",
      ) as HTMLElement;
      (
        host?.shadowRoot?.querySelector(
          ".vibeflow-paste-remove",
        ) as HTMLElement | null
      )?.click();
    });
    await page.waitForFunction(
      () => {
        const host = document.querySelector(
          "#vibeflow-studio-root",
        ) as HTMLElement;
        return (
          (host?.shadowRoot?.querySelectorAll(".vibeflow-paste-chip").length ??
            0) === 0
        );
      },
      undefined,
      { timeout: 5_000 },
    );
    expect(await chipCount()).toBe(0);
    await closePopover();
    const after = (await fetch(`${base}/api/tasks`).then((r) =>
      r.json(),
    )) as { tasks: unknown[] };
    expect(after.tasks).toHaveLength(before.tasks.length);
    }
  }, 180000);
});
