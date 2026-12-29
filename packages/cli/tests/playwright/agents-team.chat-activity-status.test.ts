/**
 * Playwright/ws e2e — feature `agents-team.chat-activity-status`:
 * chat shows one minimal activity status tracking the stream (idle →
 * thinking → working → idle) with zero input layout shift.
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

const AGENT = "pw-worker-activity";
const TEAM = "#btn-team-panel";
const TEAM_PANEL = "#team-panel";

describe("chat activity status", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let guard: ErrorGuard;
  let agent: WebSocket;

  async function openRoster(): Promise<void> {
    if ((await page.$(TEAM_PANEL)) === null) await page.click(TEAM);
    await page.waitForSelector(TEAM_PANEL, { state: "visible", timeout: 10_000 });
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "chat-activity-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agents-team.chat-activity-status.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: AGENT, role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    agent = new WebSocket(`ws://localhost:${instance.port}/api/stream/agent`);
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

  it("shows one status line tracking the stream with zero layout shift", async () => {
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute(
      "#agent-stream-panel",
      "data-chat-id",
    );
    expect(chatId).toMatch(/^chat_/);
    const inputTop = () =>
      page.evaluate(() => {
        const input = document.querySelector("#agent-stream-input");
        return input instanceof HTMLElement
          ? input.getBoundingClientRect().top
          : -1;
      });
    try {
      const idleTop = await inputTop();
      expect(idleTop).toBeGreaterThan(0);
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-testid="chat-activity"]')
            ?.getAttribute("data-state") === "idle",
        undefined,
        { timeout: 8_000 },
      );
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(0);

      agent.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [{ kind: "status", role: "agent", text: "thinking" }],
        }),
      );
      await page.waitForFunction(
        () => {
          const status = document.querySelector(
            '[data-testid="chat-activity"]',
          );
          return (
            status?.getAttribute("data-state") === "thinking" &&
            status?.getAttribute("data-moving") === "true" &&
            status?.textContent?.includes("thinking") === true &&
            status?.querySelectorAll(".vf-chat-thinking-dot").length === 3
          );
        },
        undefined,
        { timeout: 8_000 },
      );
      expect(
        await page.locator('[data-testid="chat-activity"]').count(),
      ).toBe(1);
      expect(await page.locator(".vf-chat-thinking").count()).toBe(1);
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(3);
      expect(await inputTop()).toBe(idleTop);

      agent.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [
            {
              kind: "tool",
              role: "agent",
              tool: { name: "read", callId: "status_call", status: "running" },
            },
          ],
        }),
      );
      await page.waitForFunction(
        () => {
          const status = document.querySelector(
            '[data-testid="chat-activity"]',
          );
          return (
            status?.getAttribute("data-state") === "working" &&
            status?.textContent?.includes("reading file…") === true
          );
        },
        undefined,
        { timeout: 8_000 },
      );
      expect(await page.locator(".vf-chat-thinking").count()).toBe(1);
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(3);
      expect(
        await page
          .locator('[data-testid="chat-tool-run"] .vf-chat-thinking-dot')
          .count(),
      ).toBe(0);
      expect(await inputTop()).toBe(idleTop);

      agent.send(
        JSON.stringify({
          t: "frames",
          chatId,
          frames: [
            {
              kind: "tool",
              role: "agent",
              tool: { name: "read", callId: "status_call", status: "ok" },
            },
            { kind: "message", role: "agent", text: "done reading" },
          ],
        }),
      );
      await page.waitForFunction(
        () => {
          const status = document.querySelector(
            '[data-testid="chat-activity"]',
          );
          return (
            status?.getAttribute("data-state") === "idle" &&
            status?.getAttribute("data-moving") === "false" &&
            status?.textContent?.trim() === ""
          );
        },
        undefined,
        { timeout: 8_000 },
      );
      expect(await page.locator(".vf-chat-thinking-dot").count()).toBe(0);
      expect(await inputTop()).toBe(idleTop);
    } finally {
      await page.click('#agent-stream-panel button[aria-label="Close chat"]');
      await page.waitForSelector("#agent-stream-panel", {
        state: "detached",
        timeout: 5_000,
      });
    }
  }, 60_000);
});
