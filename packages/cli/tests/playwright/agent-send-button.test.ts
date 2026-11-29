/**
 * #5b — the Send→agent button and roster picker, in a real browser (coverage
 * ticket x2ljcgn4envn6tu74jaux56o; surface ticket vk4k14rtd255cb3t4l5nixp).
 *
 * This spec pins the browser-only promises through the REAL message route:
 *   - the popover lists the live roster with its STATUS (mock #2's field
 *     riding inside mock #5b's picker) and the `live` tag;
 *   - selecting the target POSTs an ADDRESSED comment (`@agent <title> …`) —
 *     exactly ONE comment and exactly ONE task.comment event afterwards;
 *   - once the writer unregisters, reopening the picker shows the empty
 *     roster — a ghost roster would mean the surface outlived its writer.
 *
 * The follower is registered through the REAL route and UNREGISTERED in
 * `finally`/`afterAll`.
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
import { guardContext, type ErrorGuard } from "./error-guard";
import { openTaskByTitle } from "./kanban-helpers";

const PORT = 3944;
const BASE = `http://localhost:${PORT}`;
const SUBSCRIBERS_PATH = "/api/notifications/subscribers";
const SUBSCRIBER_ID = "sub_pw_send";
const AGENT = "pi-send";
const ROSTER_STATUS = "triaging the send spec";

describe("#5b send-to-agent button", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;
  let taskId: string;
  const registered: string[] = [];

  async function unregister(subscriberId: string): Promise<void> {
    const index = registered.indexOf(subscriberId);
    if (index !== -1) registered.splice(index, 1);
    await fetch(`${BASE}${SUBSCRIBERS_PATH}/${subscriberId}`, {
      method: "DELETE",
    });
  }

  async function commentsOnTask(): Promise<{ id: string; text: string }[]> {
    const res = await fetch(`${BASE}/api/tasks/${taskId}/comments`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { comments: { id: string; text: string }[] };
    return body.comments;
  }

  async function until<T>(
    read: () => Promise<T>,
    predicate: (value: T) => boolean,
    label: string,
    timeoutMs = 10_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let last = await read();
    while (!predicate(last)) {
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${label}; last: ${JSON.stringify(last)}`);
      }
      await new Promise((r) => setTimeout(r, 100));
      last = await read();
    }
    return last;
  }

  beforeAll(async () => {
    // The suite setup pins VIBEFLOW_EVENTS=0; the send's `task.comment`
    // event must actually append — this spec asserts it through the feed.
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "send-to-agent-pw-"));
    taskId = createTask(tempDir, {
      title: "Send button target",
      description: "seeded by agent-send-button.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    instance = await serve(undefined, { port: PORT, open: false, projectDir: tempDir });

    // Live follower with a status, both through the REAL routes.
    let res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscriberId: SUBSCRIBER_ID, agent: AGENT }),
    });
    expect(res.status).toBe(200);
    registered.push(SUBSCRIBER_ID);
    res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subscriberId: SUBSCRIBER_ID,
        status: { text: ROSTER_STATUS, at: Date.now() },
      }),
    });
    expect(res.status).toBe(200);

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    guard = guardContext(context);
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    for (const subscriberId of registered.splice(0)) {
      await fetch(`${BASE}${SUBSCRIBERS_PATH}/${subscriberId}`, {
        method: "DELETE",
      });
    }
    await context?.close();
    await browser?.close();
    await instance?.close();
    delete process.env.VIBEFLOW_EVENTS;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("picks the live roster target, sends ONE addressed comment, and empties once the writer leaves", async () => {
    await openTaskByTitle(page, "Send button target");

    // The panel-header twin of the card's button (same shared component).
    const trigger = page.locator('#detail-panel [data-role="send-to-agent"]');
    await trigger.waitFor({ state: "visible", timeout: 8_000 });
    await trigger.click();
    const popover = page.locator('[data-role="send-to-agent-popover"]');
    await popover.waitFor({ state: "visible", timeout: 8_000 });

    // The roster row: agent + status (mock #2's field) + the `live` tag.
    const target = page.locator('[data-role="send-to-agent-target"]');
    await target.waitFor({ state: "visible", timeout: 8_000 });
    expect(await target.count()).toBe(1);
    expect((await target.textContent()) ?? "").toContain(AGENT);
    const status = page.locator('[data-role="send-to-agent-status"]');
    await status.waitFor({ state: "visible", timeout: 8_000 });
    expect((await status.textContent()) ?? "").toContain(ROSTER_STATUS);
    expect((await popover.textContent()) ?? "").toContain("live");

    // Cursor BEFORE the click: everything the send produces is "newer".
    const before = await fetch(`${BASE}/api/notifications?limit=100`);
    expect(before.status).toBe(200);
    const beforeBody = (await before.json()) as {
      notifications: { id: string; type: string }[];
      nextTs: string | null;
    };
    expect(await commentsOnTask()).toHaveLength(0);

    // Select ⇒ POST the addressed comment; the popover closes on success.
    await target.click();
    await popover.waitFor({ state: "detached", timeout: 8_000 });

    // Exactly ONE comment, addressed to the picked agent, carrying the title.
    const comments = await until(
      commentsOnTask,
      (list) => list.length > 0,
      "the addressed comment to be stored",
    );
    expect(comments).toHaveLength(1);
    expect(comments[0]!.text).toContain(`@${AGENT}`);
    expect(comments[0]!.text).toContain("Send button target");

    // Exactly ONE task.comment event after the cursor.
    const params = new URLSearchParams({ limit: "100", type: "task.comment" });
    if (beforeBody.nextTs !== null) params.set("since", beforeBody.nextTs);
    const after = await fetch(`${BASE}/api/notifications?${params.toString()}`);
    expect(after.status).toBe(200);
    const afterBody = (await after.json()) as {
      notifications: { type: string; taskId: string }[];
    };
    expect(afterBody.notifications).toHaveLength(1);
    expect(afterBody.notifications[0]!.taskId).toBe(taskId);

    // The writer dies: the next picker read must show the EMPTY roster —
    // a ghost roster would mean the surface outlived its writer.
    await unregister(SUBSCRIBER_ID);
    await trigger.click();
    await popover.waitFor({ state: "visible", timeout: 8_000 });
    await page.waitForSelector('[data-role="send-to-agent-empty"]', {
      timeout: 8_000,
    });
  }, 60_000);
});
