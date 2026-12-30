/**
 * Playwright e2e — feature `overlay-verify.pixel-diff`:
 * the first --pixels run bootstraps the baseline, an unchanged board reports a
 * small delta, --min-pixel-delta fails on unchanged pixels and passes after a
 * visible change.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { ensureTaskDirs, updateTask } from "../../src/core/tasks.js";
import { writeConfig } from "../../src/core/config.js";
import { RELEVANT_STYLES } from "../../src/core/page-selector.js";
import type { DomSnapshot } from "../../src/core/verification-types.js";
import { getFreePort } from "../ports.js";
import { CLI_ENTRY as CLI, isolatedCliEnv } from "../e2e/spawn-isolated.js";

process.env.VIBEFLOW_TELEMETRY = "0";

const BEFORE_TITLE = "Pixel probe card alpha";
const AFTER_TITLE = "Pixel probe card omega";
const BROWSERS_PATH =
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
  join(homedir(), ".cache", "ms-playwright");

let tempDir: string;
let home: string;
let port: number;
let base: string;
let instance: ServeInstance;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let guard: ErrorGuard;
let taskId: string;
let selector: string;

function runCli(
  args: string[],
  timeoutMs = 90_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      "node",
      [CLI, ...args],
      {
        cwd: tempDir,
        encoding: "utf-8",
        timeout: timeoutMs,
        env: {
          ...isolatedCliEnv({ home, cwd: tempDir }),
          PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH,
        },
      },
      (err, stdout, stderr) => {
        const code =
          err && typeof (err as NodeJS.ErrnoException).code === "number"
            ? (err as NodeJS.ErrnoException).code
            : err
              ? 1
              : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

async function runCliJson(args: string[]): Promise<any> {
  const res = await runCli(args);
  expect(
    res.stderr,
    `\`${args.join(" ")}\` wrote to stderr: ${res.stderr}`,
  ).toBe("");
  expect(res.code, `\`${args.join(" ")}\` exit ${res.code}`).toBe(0);
  let parsed: unknown;
  expect(
    () => {
      parsed = JSON.parse(res.stdout);
    },
    `\`${args.join(" ")}\` stdout is not JSON:\n${res.stdout}`,
  ).not.toThrow();
  return parsed;
}

function filesDir(id: string): string {
  return join(tempDir, ".vibeflow", "tasks", "files", id);
}

function pngBytes(id: string, name: string): Buffer {
  const path = join(filesDir(id), name);
  expect(existsSync(path), `missing evidence file: ${name}`).toBe(true);
  const bytes = readFileSync(path);
  expect(statSync(path).size, `empty evidence file: ${name}`).toBeGreaterThan(0);
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  return bytes;
}

beforeAll(async () => {
  expect(BEFORE_TITLE.length).toBe(AFTER_TITLE.length);
  tempDir = mkdtempSync(join(tmpdir(), "verify-pixels-pw-"));
  home = mkdtempSync(join(tmpdir(), "verify-pixels-home-"));

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      port = await getFreePort();
      instance = await serve(undefined, {
        port,
        open: false,
        projectDir: tempDir,
        _testToken: null,
        _testWorkspace: null,
      });
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!instance) throw lastErr;
  base = `http://localhost:${port}`;
  writeConfig(tempDir, { port });

  ensureTaskDirs(tempDir);
  const created = await runCliJson([
    "tasks",
    "--add",
    "--json",
    "--title",
    BEFORE_TITLE,
    "--description",
    "task for the verify --pixels harness",
  ]);
  expect(created.ok).toBe(true);
  taskId = created.task.id as string;
  expect(taskId).toBeTruthy();

  selector = `article.task-card[data-task-id="${taskId}"] [data-role="card-title"]`;
  updateTask(tempDir, taskId, {
    url: "/kanban",
    selector,
    cssSelector: selector,
  });

  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  page = await context.newPage();
  guard = guardContext(context);
  await page.goto(`${base}/kanban`);
  await page.waitForSelector(selector, { state: "visible", timeout: 15_000 });

  const elementBaseline = (await page.evaluate(
    ({ sel, styles }: { sel: string; styles: string[] }): DomSnapshot => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`annotation target not found: ${sel}`);
      const computed = window.getComputedStyle(el);
      const computedStyles: Record<string, string> = {};
      for (const prop of styles) {
        computedStyles[prop] = computed.getPropertyValue(prop);
      }
      const rect = el.getBoundingClientRect();
      return {
        outerHTML: el.outerHTML,
        computedStyles,
        selector: sel,
        position: {
          boundingBox: {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          },
          scrollPosition: { x: window.scrollX, y: window.scrollY },
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            dpr: window.devicePixelRatio,
          },
          stackingContext: {
            zIndex: computed.zIndex,
            position: computed.position,
          },
        },
        browser: navigator.userAgent,
        consoleErrors: [],
        capturedAt: new Date().toISOString(),
      };
    },
    { sel: selector, styles: RELEVANT_STYLES },
  )) as DomSnapshot;

  const res = await fetch(`${base}/api/tasks/${taskId}/baseline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseline: elementBaseline }),
  });
  expect(res.status, `POST baseline → ${res.status}`).toBe(200);
}, 120_000);

afterEach(() => guard.assertNoErrors());

afterAll(async () => {
  await context?.close();
  await browser?.close();
  await instance?.close();
  rmSync(tempDir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("verify --pixels (real browser, real evidence)", () => {
  it("pixel verification bootstraps a baseline, reports deltas and enforces a minimum demand", async () => {
    // Step: bootstraps the pixel baseline on the first --pixels run
    {
    const result = await runCliJson(["verify", taskId, "--pixels", "--json"]);
    expect(result.taskId).toBe(taskId);
    expect(result.ok).toBe(true);
    expect(result.pixelDelta).toEqual({ max: 0, pct: 0, sameSize: true });
    expect(result.verdict).toContain("baseline captured this run");

    const baseline = pngBytes(taskId, "verify-baseline-pixels.png");
    const after = pngBytes(taskId, "verify-after-pixels.png");
    expect(after.equals(baseline)).toBe(true);

    const reported = (result.evidenceFiles as string[]).map(
      (f) => f.split("/").pop() as string,
    );
    expect(reported).toContain("verify-baseline-pixels.png");
    expect(reported).toContain("verify-after-pixels.png");
    }

    // Step: reports a small delta when nothing visible changed
    {
    const result = await runCliJson(["verify", taskId, "--pixels", "--json"]);
    expect(result.ok).toBe(true);
    expect(result.pixelDelta.sameSize).toBe(true);
    expect(result.pixelDelta.max).toBeLessThanOrEqual(15);
    expect(result.verdict).toContain(
      `PIXEL_DELTA=${result.pixelDelta.max}/255`,
    );
    }

    // Step: fails a --min-pixel-delta demand on the unchanged board
    {
    const result = await runCliJson([
      "verify",
      taskId,
      "--pixels",
      "--min-pixel-delta",
      "40",
      "--json",
    ]);
    expect(result.ok).toBe(false);
    expect(result.pixelDelta.sameSize).toBe(true);
    expect(result.pixelDelta.max).toBeLessThanOrEqual(15);
    expect(result.verdict).toContain("NOT met");
    }

    // Step: reports a large delta after a visible change and satisfies the demand
    {
    const patched = await fetch(`${base}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: AFTER_TITLE }),
    });
    expect(patched.status).toBe(200);

    const result = await runCliJson(["verify", taskId, "--pixels", "--json"]);
    expect(result.pixelDelta.sameSize).toBe(true);
    expect(result.pixelDelta.max).toBeGreaterThanOrEqual(40);
    expect(result.pixelDelta.pct).toBeGreaterThan(0);
    expect(result.verdict).toContain(
      `PIXEL_DELTA=${result.pixelDelta.max}/255`,
    );

    const demanded = await runCliJson([
      "verify",
      taskId,
      "--pixels",
      "--min-pixel-delta",
      "40",
      "--json",
    ]);
    expect(demanded.ok).toBe(true);
    expect(demanded.pixelDelta.max).toBeGreaterThanOrEqual(40);
    }
  }, 600000);
});
