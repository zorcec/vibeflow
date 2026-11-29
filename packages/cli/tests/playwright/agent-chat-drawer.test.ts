/**
 * #3 — the chat drawer on the detail panel, in a real browser (coverage
 * ticket x2ljcgn4envn6tu74jaux56o; surface tickets owcp3ed9kvqngsg2ggzsvuax +
 * bu7y0yk3zrxwue7od8jcgtrz).
 *
 * The route's security matrix is pinned by the e2e/unit half; this spec pins
 * the browser-only promises:
 *   - a live roster preselects the agent (`to pi-drawer`) and enables the
 *     composer — the drawer never opens as a chat that cannot deliver;
 *   - a send round-trips into exactly ONE bubble (the optimistic line and the
 *     feed echo must dedupe by comment id) and exactly ONE comment server-side;
 *   - once the writer unregisters, the reopened drawer says `no live agent`
 *     and the composer is DISABLED — the surface cannot outlive its writer.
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
import { openTaskByTitle, openActivityTab } from "./kanban-helpers";

const PORT = 3942;
const BASE = `http://localhost:${PORT}`;
const SUBSCRIBERS_PATH = "/api/notifications/subscribers";
const SUBSCRIBER_ID = "sub_pw_drawer";
const AGENT = "pi-drawer";
const DRAFT = "ping from the drawer spec";

describe("#3 agent chat drawer", () => {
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

  /** Bounded poll: wait for a state, never sleep-and-hope. */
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
    // The suite setup pins VIBEFLOW_EVENTS=0; the message route's
    // `task.comment` event must actually append for the drawer's stream.
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "agent-chat-drawer-pw-"));
    taskId = createTask(tempDir, {
      title: "Chat drawer target",
      description: "seeded by agent-chat-drawer.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    instance = await serve(undefined, { port: PORT, open: false, projectDir: tempDir });

    // The live follower, through the REAL route (the follower's own POST).
    const res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscriberId: SUBSCRIBER_ID, agent: AGENT }),
    });
    expect(res.status).toBe(200);
    registered.push(SUBSCRIBER_ID);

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

  it("round-trips one message into one bubble and one comment, then refuses once the agent is gone", async () => {
    await openTaskByTitle(page, "Chat drawer target");
    await openActivityTab(page);
    await page.waitForSelector("#dp-chat-drawer", { timeout: 8_000 });

    // The roster preselects the live agent — a chat that CAN deliver.
    await page.waitForFunction(
      (agent) =>
        (document.getElementById("dp-chat-target")?.textContent ?? "").includes(agent),
      AGENT,
      { timeout: 8_000 },
    );
    await page.waitForSelector("#dp-chat-empty", { timeout: 5_000 });

    const composer = page.locator('textarea[aria-label="Message the agent"]');
    await composer.waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const box = document.querySelector(
        'textarea[aria-label="Message the agent"]',
      ) as HTMLTextAreaElement | null;
      return box !== null && !box.disabled;
    }, undefined, { timeout: 8_000 });

    await composer.fill(DRAFT);
    await page.click("#dp-chat-send");

    // Exactly ONE bubble: the optimistic append and the feed/history echo
    // must dedupe by comment id — a double-rendered message is the failure.
    await page.waitForFunction(
      (text) =>
        [...document.querySelectorAll('li[data-testid="chat-line"]')].some((line) =>
          (line.textContent ?? "").includes(text),
        ),
      DRAFT,
      { timeout: 8_000 },
    );
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const bubbleCount = await page.evaluate(
      (text) =>
        [...document.querySelectorAll('li[data-testid="chat-line"]')].filter((line) =>
          (line.textContent ?? "").includes(text),
        ).length,
      DRAFT,
    );
    expect(bubbleCount, "one bubble per comment id, feed echo deduped").toBe(1);

    // Server-side truth: exactly ONE comment was written.
    const comments = await until(
      commentsOnTask,
      (list) => list.some((comment) => comment.text === DRAFT),
      "the comment to be stored",
    );
    expect(comments.filter((comment) => comment.text === DRAFT)).toHaveLength(1);

    // The writer dies (SIGINT unregister equivalent: the real DELETE).
    await unregister(SUBSCRIBER_ID);

    // Reopened drawer must NOT pretend it can deliver: no live agent, and a
    // disabled composer — the surface cannot outlive its writer.
    await page.click("#dp-close");
    await page.waitForSelector("#detail-panel", { state: "detached", timeout: 5_000 }).catch(() => undefined);
    await openTaskByTitle(page, "Chat drawer target");
    await openActivityTab(page);
    await page.waitForFunction(
      (gone) =>
        (document.getElementById("dp-chat-target")?.textContent ?? "").includes(gone),
      "no live agent",
      { timeout: 8_000 },
    );
    await page.waitForFunction(
      () => {
        const box = document.querySelector(
          'textarea[aria-label="Message the agent"]',
        ) as HTMLTextAreaElement | null;
        return box !== null && box.disabled;
      },
      undefined,
      { timeout: 8_000 },
    );
  }, 60_000);
});
