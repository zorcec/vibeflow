/**
 * Playwright e2e — feature `board-ui.verify-badge-persists`:
 * the verified badge renders before interaction and survives opening the card,
 * an idle window, and closing the panel; no payload drops the verified field.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { createTask, writeTaskJson } from "../../src/core/tasks.js";

let BASE = "";

interface PayloadCulprit {
  origin: string;
  keys: string[];
}

describe("verify badge persists through card open", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let rootTaskId: string;
  let guard: ErrorGuard;
  const httpCulprits: PayloadCulprit[] = [];
  const wsCulprits: PayloadCulprit[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "verify-badge-pw-"));
    const root = createTask(tempDir, {
      title: "Verified root task",
      description: "seeded by board-ui.verify-badge-persists.test.ts",
      selector: "/",
      type: "Task",
      status: "review",
    });
    createTask(tempDir, {
      title: "Child of verified root",
      description: "child for panel relations",
      selector: "/",
      type: "Task",
      status: "todo",
      links: [{ taskId: root.id, type: "parent" }],
    });
    rootTaskId = root.id;
    writeTaskJson(tempDir, { ...root, verified: true });

    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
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

    const inspectTask = (task: unknown, origin: string) => {
      if (!task || typeof task !== "object") return;
      const t = task as Record<string, unknown>;
      if (t.id !== rootTaskId) return;
      if (!("verified" in t)) {
        httpCulprits.push({ origin, keys: Object.keys(t) });
      }
    };
    page.on("response", (res) => {
      const url = res.url();
      if (!url.includes("/api/tasks")) return;
      const ct = res.headers()["content-type"] ?? "";
      if (!ct.includes("json")) return;
      void res
        .json()
        .then(
          (body: unknown) => {
            const b = body as { task?: unknown; tasks?: unknown[] };
            if (b?.task) {
              inspectTask(b.task, `HTTP ${res.request().method()} ${url} → .task`);
            }
            if (Array.isArray(b?.tasks)) {
              for (const t of b.tasks) {
                inspectTask(t, `HTTP GET ${url} → .tasks[]`);
              }
            }
          },
          () => {},
        );
    });
    page.on("websocket", (ws) => {
      ws.on("framereceived", (frame) => {
        try {
          const msg = JSON.parse(String(frame.payload)) as {
            type?: string;
            task?: unknown;
          };
          if (msg?.task) {
            inspectTask(msg.task, `WS frame type=${msg.type ?? "unknown"}`);
          }
        } catch {
          /* ignore malformed frames */
        }
      });
    });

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

  it("renders the verified badge before any interaction", async () => {
    const badgeSel = `[data-task-id="${rootTaskId}"] [data-verify-state="verified"]`;
    await page.waitForSelector(badgeSel, { state: "visible", timeout: 8_000 });
    expect(await page.getAttribute(badgeSel, "aria-label")).toBe(
      "Verified — implemented correctly",
    );
  });

  it("keeps the verified badge after opening the card, idling, and closing the panel", async () => {
    const badgeSel = `[data-task-id="${rootTaskId}"] [data-verify-state="verified"]`;
    const panelOpen = page.waitForSelector("#detail-panel.open", {
      timeout: 8_000,
    });
    await page.click(
      `article.task-card[data-task-id="${rootTaskId}"] span[data-role="card-title"]`,
    );
    await panelOpen;

    await page.waitForSelector(badgeSel, { state: "visible", timeout: 8_000 });
    await page.waitForTimeout(5_200);
    await page.waitForSelector(badgeSel, { state: "visible", timeout: 3_000 });
    expect(await page.getAttribute(badgeSel, "aria-label")).toBe(
      "Verified — implemented correctly",
    );

    await page.click("#dp-close");
    await page.waitForSelector(badgeSel, { state: "visible", timeout: 5_000 });

    const report = (label: string, culprits: PayloadCulprit[]) =>
      culprits
        .map(
          (c) =>
            `${label} culprit: ${c.origin} — payload keys: ${c.keys.join(", ")}`,
        )
        .join("\n");
    const culpritsReport = [
      report("HTTP", httpCulprits),
      report("WebSocket", wsCulprits),
    ]
      .filter(Boolean)
      .join("\n");
    expect(
      httpCulprits.length + wsCulprits.length,
      culpritsReport || "some HTTP endpoint or WS frame dropped the verified field",
    ).toBe(0);
  });
});
