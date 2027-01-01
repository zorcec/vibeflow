/**
 * Playwright e2e — feature `agents-team.send-task-to-agent`:
 * the task panel's send button lists live roster targets, sends exactly ONE
 * addressed comment, and empties once the writer leaves.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { openTaskByTitle } from "./kanban-helpers.js";

let BASE = "";
const SUBSCRIBERS_PATH = "/api/notifications/subscribers";
const SUBSCRIBER_ID = "sub_pw_send";
const SUBSCRIBER_ID_2 = "sub_pw_send_b";
const AGENT = "pi-send";
const AGENT_2 = "pi-send-two";
const ROSTER_STATUS = "triaging the send spec";

describe("send-to-agent task handoff", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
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
    const body = (await res.json()) as {
      comments: { id: string; text: string }[];
    };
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
        throw new Error(
          `timed out waiting for ${label}; last: ${JSON.stringify(last)}`,
        );
      }
      await new Promise((r) => setTimeout(r, 100));
      last = await read();
    }
    return last;
  }

  beforeAll(async () => {
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "send-to-agent-pw-"));
    taskId = createTask(tempDir, {
      title: "Send button target",
      description: "seeded by agents-team.send-task-to-agent.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;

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
    // A second live agent keeps the picker open (one agent of the viewer's
    // sends straight away after the roster is known).
    res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscriberId: SUBSCRIBER_ID_2, agent: AGENT_2 }),
    });
    expect(res.status).toBe(200);
    registered.push(SUBSCRIBER_ID_2);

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

    const trigger = page.locator('#detail-panel [data-role="send-to-agent"]');
    await trigger.waitFor({ state: "visible", timeout: 8_000 });
    await trigger.click();
    const popover = page.locator('[data-role="send-to-agent-popover"]');
    await popover.waitFor({ state: "visible", timeout: 8_000 });

    const target = page.locator(
      `[data-role="send-to-agent-target"][data-subscriber-id="${SUBSCRIBER_ID}"]`,
    );
    await target.waitFor({ state: "visible", timeout: 8_000 });
    expect(await page.locator('[data-role="send-to-agent-target"]').count()).toBe(2);
    expect((await target.textContent()) ?? "").toContain(AGENT);
    const status = page.locator('[data-role="send-to-agent-status"]');
    await status.waitFor({ state: "visible", timeout: 8_000 });
    expect((await status.textContent()) ?? "").toContain(ROSTER_STATUS);
    expect((await popover.textContent()) ?? "").toContain("live");

    const before = await fetch(`${BASE}/api/notifications?limit=100`);
    expect(before.status).toBe(200);
    const beforeBody = (await before.json()) as {
      notifications: { id: string; type: string }[];
      nextTs: string | null;
    };
    expect(await commentsOnTask()).toHaveLength(0);

    await target.click();
    await popover.waitFor({ state: "detached", timeout: 8_000 });

    const comments = await until(
      commentsOnTask,
      (list) => list.length > 0,
      "the addressed comment to be stored",
    );
    expect(comments).toHaveLength(1);
    expect(comments[0]!.text).toContain(`@${AGENT}`);
    expect(comments[0]!.text).toContain("Send button target");

    const params = new URLSearchParams({ limit: "100", type: "task.comment" });
    if (beforeBody.nextTs !== null) params.set("since", beforeBody.nextTs);
    const after = await fetch(`${BASE}/api/notifications?${params.toString()}`);
    expect(after.status).toBe(200);
    const afterBody = (await after.json()) as {
      notifications: { type: string; taskId: string }[];
    };
    expect(afterBody.notifications).toHaveLength(1);
    expect(afterBody.notifications[0]!.taskId).toBe(taskId);

    await unregister(SUBSCRIBER_ID);
    await unregister(SUBSCRIBER_ID_2);
    await trigger.click();
    await popover.waitFor({ state: "visible", timeout: 8_000 });
    await page.waitForSelector('[data-role="send-to-agent-empty"]', {
      timeout: 8_000,
    });
  }, 60_000);
});
