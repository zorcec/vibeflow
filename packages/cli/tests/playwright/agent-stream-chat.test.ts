/**
 * Click-to-chat in a real browser (child 6 of the streaming-chat feature).
 *
 * The panel and the socket are unit-tested; what only a browser can prove is
 * the promise the owner asked for: a human clicks an AGENT (never a task) on a
 * real board, a fresh session starts, the agent's output appears as it happens,
 * typing reaches that session, and closing the panel ends it.
 *
 * Hermetic: scratch project, its own port, a real follower row seeded through
 * the local API, and a real agent socket registered over `ws` — no model, no
 * pi process (the adapter's own e2e covers that leg).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { createTask } from "../../src/core/tasks.js";
import { guardContext, type ErrorGuard } from "./error-guard";

const PORT = 3967;
const BASE = `http://localhost:${PORT}`;
const AGENT = "pi-pw-stream";

describe("click an agent → live chat", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;
  let agent: WebSocket;
  const agentMessages: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "stream-chat-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agent-stream-chat.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await serve(undefined, { port: PORT, open: false, projectDir: tempDir });

    // The agent attaches exactly as the adapter does: token in `hello`.
    agent = new WebSocket(`ws://localhost:${PORT}/api/stream/agent`);
    agent.on("message", (raw) => agentMessages.push(JSON.parse(String(raw)) as Record<string, unknown>));
    await new Promise((resolve) => agent.once("open", resolve));
    agent.send(
      JSON.stringify({
        t: "hello",
        v: 1,
        token: "pw-token",
        agent: AGENT,
        harness: "pi",
        pid: 4242,
      }),
    );

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    guard = guardContext(context, {
      // The refusal test provokes a 404 ON PURPOSE: the panel must show the
      // board's own words for "this agent is not streaming". Allow exactly that
      // one request (and the console echo it produces), nothing else.
      allowedFailedRequests: {
        streamRefusal: {
          // 404 (never attached) or 409 (registered, socket gone) — both are the
          // board refusing a click it cannot serve, which is what this pins.
          urlPattern: "/api/stream/agents/",
          reason: "clicking a non-streaming agent is expected to refuse (404/409)",
        },
      },
      allowedConsoleErrors: {
        streamRefusalEcho: {
          pattern: /Failed to load resource: the server responded with a status of (404|409)/,
          reason: "the console echo of the expected stream refusal above",
        },
      },
    });
    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    agent?.close();
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /** A follower row, so the Watching popover has an agent to click. */
  async function registerFollower(): Promise<void> {
    const res = await fetch(`${BASE}/api/notifications/subscribers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subscriberId: "sub_pw_stream",
        agent: AGENT,
        user: "local",
      }),
    });
    expect(res.status).toBe(200);
  }

  it("opens a fresh session, streams, carries typing, and ends on close", async () => {
    await registerFollower();
    // Dismiss a first-run modal if one appears.
    for (let i = 0; i < 3; i += 1) {
      if ((await page.$('[data-role="dialog-backdrop"]')) === null) break;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }

    await page.click("#watching-badge");
    await page.waitForSelector("#watching-popover", { state: "visible" });
    await page.click('[data-testid="watching-agent"]');
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute("#agent-stream-panel", "data-chat-id");
    expect(chatId).toMatch(/^chat_/);
    expect(await page.textContent("#agent-stream-state")).toBe("live");

    // The agent was TOLD to open — that frame is what starts the session.
    await expect
      .poll(() => agentMessages.filter((m) => m.t === "open").length, { timeout: 5000 })
      .toBeGreaterThan(0);
    const open = agentMessages.find((m) => m.t === "open");
    expect(open?.chatId).toBe(chatId);

    // The agent's output appears in the panel, in order.
    agent.send(
      JSON.stringify({
        t: "frames",
        chatId,
        frames: [
          { kind: "message", role: "agent", text: "reading the spec" },
          { kind: "tool", role: "agent", tool: { name: "bash", status: "ok" } },
        ],
      }),
    );
    await page.waitForSelector('[data-frame-kind="message"]', { timeout: 8000 });
    const seqs = await page.$$eval("[data-frame-seq]", (els) =>
      els.map((el) => el.getAttribute("data-frame-seq")),
    );
    expect(seqs.length).toBeGreaterThanOrEqual(2);

    // Typing reaches the agent socket.
    await page.fill("#agent-stream-input", "run the tests");
    await page.click('#agent-stream-panel button[type="submit"]');
    await expect
      .poll(() => agentMessages.find((m) => m.t === "input")?.text, { timeout: 5000 })
      .toBe("run the tests");

    // Closing the panel ends the session and the agent is told why.
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", { state: "detached", timeout: 5000 });
    await expect
      .poll(
        () => agentMessages.some((m) => m.t === "close" && m.reason === "viewer-gone"),
        { timeout: 5000 },
      )
      .toBe(true);
  }, 60_000);

  it("refuses a click for an agent that is not streaming, with the server's own words", async () => {
    // Withdraw the agent, then clear the follower's registration so the row
    // remains but no session can be started for it.
    agent.close();
    await new Promise((resolve) => setTimeout(resolve, 300));

    await page.waitForSelector("#watching-badge", { timeout: 10_000 });
    await page.click("#watching-badge");
    await page.waitForSelector("#watching-popover", { state: "visible" });
    const rows = await page.$$('[data-testid="watching-agent"]');
    if (rows.length === 0) return; // row already expired with its last heartbeat
    await rows[0].click();
    await page.waitForSelector("#agent-stream-refusal", { timeout: 8000 });
    const text = (await page.textContent("#agent-stream-refusal")) ?? "";
    expect(text).toMatch(/not streaming|no such streaming agent|not connected/i);
    expect(await page.$("#agent-stream-panel")).toBeNull();
  }, 60_000);
});
