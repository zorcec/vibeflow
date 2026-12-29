/**
 * Playwright/ws e2e — feature `agents-team.live-chat-session`:
 * clicking an agent row opens a fresh live session that streams frames,
 * carries typed input to the agent socket, and ends cleanly on close.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const AGENT = "pi-pw-stream";
const TEAM = "#btn-team-panel";
const TEAM_PANEL = "#team-panel";

describe("click an agent -> live chat session", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let guard: ErrorGuard;
  let agent: WebSocket;
  const agentMessages: Array<Record<string, unknown>> = [];

  async function openRoster(): Promise<void> {
    if ((await page.$(TEAM_PANEL)) === null) await page.click(TEAM);
    await page.waitForSelector(TEAM_PANEL, { state: "visible", timeout: 10_000 });
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "live-chat-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agents-team.live-chat-session.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: AGENT, role: "orchestrator" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    agent = new WebSocket(`ws://localhost:${instance.port}/api/stream/agent`);
    agent.on("message", (raw) =>
      agentMessages.push(JSON.parse(String(raw)) as Record<string, unknown>),
    );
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
    await page.goto(`http://localhost:${instance.port}/kanban`);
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

  it("opens a fresh session, streams, carries typing, and ends on close", async () => {
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute(
      "#agent-stream-panel",
      "data-chat-id",
    );
    expect(chatId).toMatch(/^chat_/);
    expect(await page.textContent("#agent-stream-state")).toBe("live");

    await expect
      .poll(
        () => agentMessages.filter((m) => m.t === "open").length,
        { timeout: 5_000 },
      )
      .toBeGreaterThan(0);
    const open = agentMessages.find((m) => m.t === "open");
    expect(open?.chatId).toBe(chatId);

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
    await page.waitForFunction(
      () => document.body.innerText.includes("reading the spec"),
      undefined,
      { timeout: 8_000 },
    );
    const panelText = await page.innerText("#agent-stream-panel");
    expect(panelText.split("reading the spec").length - 1).toBe(1);

    const run = await page.waitForSelector('[data-testid="chat-tool-run"]', {
      timeout: 8_000,
    });
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="chat-tool-run"]')
          ?.getAttribute("data-running") === "false",
      undefined,
      { timeout: 8_000 },
    );
    expect(await run.evaluate((el) => el.textContent ?? "")).toContain("bash");
    expect(await page.$('[data-testid="chat-tool-card"]')).toBeNull();
    await page.click('[data-testid="chat-tool-run"] button');
    await page.waitForSelector(
      '[data-testid="chat-tool-card"][data-tool-name="bash"]',
      { timeout: 8_000 },
    );

    await page.fill("#agent-stream-input", "run the tests");
    await page.click('#agent-stream-panel button[type="submit"]');
    await expect
      .poll(
        () => agentMessages.find((m) => m.t === "input")?.text,
        { timeout: 5_000 },
      )
      .toBe("run the tests");

    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", {
      state: "detached",
      timeout: 5_000,
    });
    await expect
      .poll(
        () =>
          agentMessages.some(
            (m) => m.t === "close" && m.reason === "viewer-gone",
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
  }, 60_000);
});
