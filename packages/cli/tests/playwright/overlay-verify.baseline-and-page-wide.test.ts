/**
 * Playwright e2e — feature `overlay-verify.baseline-and-page-wide`:
 * verify captures an element + page-wide baseline, writes the full evidence
 * set after a real browser capture, answers page-wide queries, and treats an
 * absolute task URL verbatim.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { spawn } from "node:child_process";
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
import {
  capturePageWideElements,
  MAX_ELEMENTS,
} from "../../src/commands/verify.js";
import type { DomSnapshot } from "../../src/core/verification-types.js";
import { getFreePort } from "../ports.js";
import { CLI_ENTRY as CLI, isolatedCliEnv } from "../e2e/spawn-isolated.js";

process.env.VIBEFLOW_TELEMETRY = "0";

const BEFORE_TITLE = "Card title as captured in the baseline";
const AFTER_TITLE = "Card title rewritten after the baseline was captured";
const BOGUS_PATH = "/this-path-does-not-exist-on-the-board";
const BROWSERS_PATH =
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
  join(homedir(), ".cache", "ms-playwright");

const EVIDENCE_FILES = [
  "verify-after.json",
  "verify-diff.json",
  "verify-console.txt",
  "verify-page.html",
  "verify-all-styles.json",
  "verify-screenshot.webp",
  "verify-element.html",
  "verify-page-diff.json",
  "baseline.json",
];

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
    // Spawn in its own process group so a timeout can kill the CLI AND any
    // descendant Chromium it launched. Killing only the direct child leaves
    // Chromium holding stdout/stderr open, so the runner hangs past its
    // timeout under load.
    const child = spawn("node", [CLI, ...args], {
      cwd: tempDir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...isolatedCliEnv({ home, cwd: tempDir }),
        PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH,
      },
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    const timer = setTimeout(() => {
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // Group already exited.
        }
      }
      child.kill("SIGKILL");
      // Even if a descendant escaped the group, never wait on its pipes.
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(124);
    }, timeoutMs);
    child.stdout?.setEncoding("utf-8");
    child.stderr?.setEncoding("utf-8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", () => finish(1));
    child.on("close", (code, signal) => {
      finish(typeof code === "number" ? code : signal ? 1 : 0);
    });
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

function readEvidenceJson(id: string, name: string): any {
  const path = join(filesDir(id), name);
  expect(existsSync(path), `missing evidence file: ${name}`).toBe(true);
  return JSON.parse(readFileSync(path, "utf-8"));
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "verify-page-wide-pw-"));
  home = mkdtempSync(join(tmpdir(), "verify-page-wide-home-"));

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
    "task for the verify page-wide harness",
  ]);
  expect(created.ok).toBe(true);
  taskId = created.task.id as string;
  expect(taskId).toBeTruthy();

  selector = `article.task-card[data-task-id="${taskId}"]`;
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
      const parts: string[] = [];
      for (
        let cur: Element | null = el;
        cur && cur !== document.documentElement;
        cur = cur.parentElement
      ) {
        let index = 1;
        let sib: Element | null = cur.previousElementSibling;
        while (sib) {
          if (sib.tagName === cur.tagName) index++;
          sib = sib.previousElementSibling;
        }
        parts.unshift(`${cur.tagName.toLowerCase()}[${index}]`);
      }
      const rect = el.getBoundingClientRect();
      const parent = el.parentElement;
      return {
        outerHTML: el.outerHTML,
        computedStyles,
        selector: sel,
        xpath: "/" + parts.join("/"),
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
        parentSnippet:
          parent && parent !== document.body
            ? parent.outerHTML.slice(0, 500)
            : undefined,
        browser: navigator.userAgent,
        consoleErrors: [],
        capturedAt: new Date().toISOString(),
      };
    },
    { sel: selector, styles: RELEVANT_STYLES },
  )) as DomSnapshot;

  const pageBaseline = await page.evaluate(capturePageWideElements, {
    styles: RELEVANT_STYLES,
    maxElements: MAX_ELEMENTS,
  });

  const post = async (endpoint: string, body: unknown) => {
    const res = await fetch(`${base}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status, `POST ${endpoint} → ${res.status}`).toBe(200);
  };
  await post(`/api/tasks/${taskId}/baseline`, { baseline: elementBaseline });
  await post(`/api/tasks/${taskId}/baseline-page`, { page: pageBaseline });

  const patched = await fetch(`${base}/api/tasks/${taskId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: AFTER_TITLE }),
  });
  expect(patched.status).toBe(200);
}, 120_000);

afterEach(() => guard.assertNoErrors());

afterAll(async () => {
  await context?.close();
  await browser?.close();
  await instance?.close();
  rmSync(tempDir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("verify baseline and page-wide evidence", () => {
  it("verify writes page-wide evidence, answers queries and uses an absolute url verbatim", async () => {
    // Step: writes the full evidence set and back-fills the page-wide baselines
    {
    const result = await runCliJson(["verify", taskId, "--json"]);
    expect(result.taskId).toBe(taskId);
    expect(result.ok).toBe(true);
    expect(result.diff.selectorResolves).toBe(true);
    expect(result.captureTruncated).toBe(false);
    expect(result.diff.htmlChanged).toBe(true);
    expect(result.verdict).toContain("HTML changed");

    for (const name of EVIDENCE_FILES) {
      const path = join(filesDir(taskId), name);
      expect(existsSync(path), `missing evidence file: ${name}`).toBe(true);
      expect(
        statSync(path).size,
        `empty evidence file: ${name}`,
      ).toBeGreaterThan(0);
    }
    const reported = (result.evidenceFiles as string[]).map(
      (f) => f.split("/").pop() as string,
    );
    for (const name of EVIDENCE_FILES) {
      expect(reported).toContain(name);
    }

    const allStyles = readEvidenceJson(taskId, "verify-all-styles.json");
    expect(allStyles.version).toBe(1);
    expect(allStyles.truncated).toBe(false);
    const elements = Object.values(allStyles.elements) as any[];
    expect(elements.length).toBeGreaterThan(0);

    const card = elements.find((e) => e.dataAttrs?.["task-id"] === taskId);
    expect(card).toBeDefined();
    expect(card.selector).toContain("task-card");
    expect(card.tag).toBe("article");
    expect(card.text).toContain(AFTER_TITLE);
    expect(Object.keys(card.baseline)).toHaveLength(RELEVANT_STYLES.length);

    const pageBaseline = readEvidenceJson(taskId, "baseline-page.json");
    expect(Object.keys(pageBaseline.elements).length).toBeGreaterThan(0);
    expect(Date.parse(allStyles.capturedAt)).toBeGreaterThanOrEqual(
      Date.parse(pageBaseline.capturedAt),
    );

    const pageDiff = readEvidenceJson(taskId, "verify-page-diff.json");
    expect(typeof pageDiff.totalChanged).toBe("number");
    expect(pageDiff.truncated).toBe(false);
    expect(typeof pageDiff.elements).toBe("object");

    const shot = readFileSync(
      join(filesDir(taskId), "verify-screenshot.webp"),
    );
    expect([...shot.subarray(0, 4)]).toEqual([0x52, 0x49, 0x46, 0x46]);
    expect(shot.subarray(8, 12).toString("ascii")).toBe("WEBP");

    const after = readEvidenceJson(taskId, "verify-after.json");
    expect(after.outerHTML).toContain(`data-task-id="${taskId}"`);
    expect(after.computedStyles).toHaveProperty("display");
    expect(after.position.viewport.width).toBeGreaterThan(0);
    }

    // Step: html_query text reports the change made after the baseline
    {
    const parsed = await runCliJson([
      "verify",
      "html_query",
      taskId,
      "text",
      "--json",
    ]);
    expect(parsed.ok).toBe(true);
    expect(parsed.tool).toBe("html_query");
    expect(parsed.queryType).toBe("text");
    expect(parsed.truncated).toBe(false);
    expect(Array.isArray(parsed.matches)).toBe(true);
    expect(parsed.matches.length).toBeGreaterThan(0);
    expect(
      parsed.matches.some((m: { details: string }) =>
        m.details.includes(AFTER_TITLE),
      ),
    ).toBe(true);
    }

    // Step: style_query, style_diff and element_info read the captured evidence
    {
    const query = await runCliJson([
      "verify",
      "style_query",
      taskId,
      "color",
      "--json",
    ]);
    expect(query.ok).toBe(true);
    expect(query.tool).toBe("style_query");
    expect(query.property).toBe("color");
    expect(query.truncated).toBe(false);
    expect(Array.isArray(query.matches)).toBe(true);

    const diff = await runCliJson(["verify", "style_diff", taskId, "--json"]);
    expect(diff.ok).toBe(true);
    expect(diff.tool).toBe("style_diff");
    expect(typeof diff.total).toBe("number");
    expect(typeof diff.matched).toBe("number");
    expect(typeof diff.styles).toBe("object");

    const info = await runCliJson(["verify", "element_info", taskId, "--json"]);
    expect(info.ok).toBe(true);
    expect(info.selector).toBe(selector);
    expect(info.position.viewport.width).toBeGreaterThan(0);
    expect(Array.isArray(info.consoleErrors)).toBe(true);
    }

    // Step: uses an absolute url verbatim when it cannot resolve the selector
    {
    updateTask(tempDir, taskId, { url: `${base}${BOGUS_PATH}` });
    const res = await runCli(["verify", taskId, "--json"]);
    expect(res.code).toBe(0);
    const result = JSON.parse(res.stdout);
    expect(result.diff.selectorResolves).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.verdict).toContain("no longer resolves");
    }
  }, 600000);
});
