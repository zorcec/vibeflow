/**
 * #5a — the card activity line, in a real browser (coverage ticket
 * x2ljcgn4envn6tu74jaux56o; surface ticket c5n5rgg4j8dhodyllzxv1dsy).
 *
 * The reducer is unit-pinned; this spec pins what only the served board can:
 *   - a REAL board comment (POST /api/tasks/:id/comments) paints a FRESH line
 *     on the right card — `board · commented · age`, by title attr;
 *   - a delivery older than CARD_ACTIVITY_IDLE_AFTER_MS renders the idle line
 *     and NO LONGER NAMES the writer — the card line cannot outlive its
 *     freshness window (the writer-side "TTL" for this surface; the fed
 *     events are persisted board facts, so what must age out is the NAMED
 *     activity, per CardActivityLine.tsx);
 *   - a task with no delivery at all gets NO line node (absence ⇒ no line).
 *
 * The backdated delivery is appended through the SAME core write every event
 * goes through (`appendNotification` → `.vibeflow/notifications.jsonl`);
 * the assertions all read the REAL board-scoped route the component fetches.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { createTask } from "../../src/core/tasks.js";
import { appendNotification } from "../../src/core/notifications.js";
import { guardContext, type ErrorGuard } from "./error-guard";

const PORT = 3943;
const BASE = `http://localhost:${PORT}`;
/** Past CARD_ACTIVITY_IDLE_AFTER_MS (5 min) — the line must read idle. */
const SIX_MINUTES_MS = 6 * 60_000;

describe("#5a card activity line", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;
  let freshTaskId: string;
  let idleTaskId: string;
  let plainTaskId: string;

  beforeAll(async () => {
    // The suite setup pins VIBEFLOW_EVENTS=0; this spec's route writes must
    // actually append to the feed the component reads.
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "card-activity-pw-"));
    freshTaskId = createTask(tempDir, {
      title: "Card line fresh target",
      description: "seeded by agent-card-activity.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    idleTaskId = createTask(tempDir, {
      title: "Card line idle target",
      description: "seeded by agent-card-activity.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    plainTaskId = createTask(tempDir, {
      title: "Card line silent target",
      description: "seeded by agent-card-activity.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;

    // A delivery by an agent that is (by now) long gone, six minutes old:
    // past the 5-minute fade the line must stop naming it.
    appendNotification(tempDir, {
      id: "evt_pw_card_idle",
      ts: new Date(Date.now() - SIX_MINUTES_MS).toISOString(),
      type: "task.comment",
      taskId: idleTaskId,
      actor: "board",
      agent: "pi-idle",
      to: { commentId: "c_pw_card_idle", text: "written by a gone agent" },
    });

    instance = await serve(undefined, { port: PORT, open: false, projectDir: tempDir });

    // A REAL board comment for the fresh card, through the real route.
    const posted = await fetch(`${BASE}/api/tasks/${freshTaskId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "painted while the board is open", source: "web" }),
    });
    expect(posted.status).toBe(200);

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    delete process.env.VIBEFLOW_EVENTS;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("names a fresh delivery, idles the aged one without its writer, and renders nothing for an untouched card", async () => {
    // Fresh: the real comment paints `board · commented · age`.
    const fresh = page.locator(
      `[data-task-id="${freshTaskId}"] [data-role="card-activity"]`,
    );
    await fresh.waitFor({ state: "visible", timeout: 10_000 });
    expect(await fresh.getAttribute("data-state")).toBe("fresh");
    const freshTitle = (await fresh.getAttribute("title")) ?? "";
    expect(freshTitle).toContain("board");
    expect(freshTitle).toContain("commented");

    // Aged: still a line, but the named activity is GONE — it reads
    // `idle, watching`, and the dead writer's name is nowhere on the card.
    const idle = page.locator(
      `[data-task-id="${idleTaskId}"] [data-role="card-activity"]`,
    );
    await idle.waitFor({ state: "visible", timeout: 10_000 });
    expect(await idle.getAttribute("data-state")).toBe("idle");
    const idleText = (await idle.textContent()) ?? "";
    expect(idleText).toContain("idle, watching");
    expect(idleText).not.toContain("pi-idle");
    const idleTitle = (await idle.getAttribute("title")) ?? "";
    expect(idleTitle).toBe("idle, watching");

    // Absent delivery ⇒ NO line node at all, never a placeholder.
    const plainLines = await page
      .locator(`[data-task-id="${plainTaskId}"] [data-role="card-activity"]`)
      .count();
    expect(plainLines).toBe(0);
  }, 30_000);
});
