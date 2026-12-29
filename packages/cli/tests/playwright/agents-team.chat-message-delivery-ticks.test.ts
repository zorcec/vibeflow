/**
 * Playwright/ws e2e — feature `agents-team.chat-message-delivery-ticks`:
 * chat messages show sent → delivered → read ticks with a hover status
 * toolbar, and the read state survives a reload.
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

const AGENT = "pi-pw-ticks";
const TEAM = "#btn-team-panel";
const TEAM_PANEL = "#team-panel";

describe("chat message delivery ticks", () => {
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
    tempDir = mkdtempSync(join(tmpdir(), "chat-ticks-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agents-team.chat-message-delivery-ticks.test.ts",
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

  it("shows sent, delivered and read ticks, hover status, and survives reload", async () => {
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute(
      "#agent-stream-panel",
      "data-chat-id",
    );
    expect(chatId).toMatch(/^chat_/);
    await expect
      .poll(
        () =>
          agentMessages.some(
            (m) => m.t === "open" && m.chatId === chatId,
          ),
        { timeout: 5_000 },
      )
      .toBe(true);

    await page.fill("#agent-stream-input", "tick transition check");
    await page.click('#agent-stream-panel button[type="submit"]');
    await expect
      .poll(
        () =>
          agentMessages.find(
            (m) => m.t === "input" && m.text === "tick transition check",
          )?.seq ?? 0,
        { timeout: 5_000 },
      )
      .toBeGreaterThan(0);
    const lineSeq = Number(
      agentMessages.find(
        (m) => m.t === "input" && m.text === "tick transition check",
      )?.seq,
    );

    const liveRow = page
      .locator(".vf-chat-msg-user")
      .filter({ hasText: "tick transition check" });
    const liveReceipt = liveRow.locator('[data-testid="chat-receipt"]');

    await liveRow.waitFor({ timeout: 8_000 });
    await liveReceipt
      .and(page.locator('[data-status="sent"]'))
      .waitFor({ timeout: 8_000 });
    const sentColor = await liveReceipt
      .locator(".vf-chat-receipt-ticks")
      .evaluate((el) => getComputedStyle(el).color);
    expect(sentColor).not.toBe("");

    const statusBar = liveRow.locator('[data-testid="chat-receipt-status"]');
    expect(await statusBar.evaluate((el) => getComputedStyle(el).opacity)).toBe(
      "0",
    );
    await liveRow.hover();
    await page.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll(".vf-chat-msg-user")];
        const live = rows.find((row) =>
          (row.textContent ?? "").includes("tick transition check"),
        );
        const el = live?.querySelector('[data-testid="chat-receipt-status"]');
        return (
          el !== null &&
          el !== undefined &&
          getComputedStyle(el).opacity === "1"
        );
      },
      undefined,
      { timeout: 5_000 },
    );
    expect(await statusBar.innerText()).toBe("Sent");

    agent.send(
      JSON.stringify({ t: "ack", chatId, seq: lineSeq, status: "delivered" }),
    );
    await liveReceipt
      .and(page.locator('[data-status="delivered"]'))
      .waitFor({ timeout: 8_000 });

    agent.send(
      JSON.stringify({ t: "ack", chatId, seq: lineSeq, status: "read" }),
    );
    await liveReceipt
      .and(page.locator('[data-status="read"]'))
      .waitFor({ timeout: 8_000 });
    const readState = await liveReceipt.evaluate((receipt) => {
      const ticks = receipt.querySelector(".vf-chat-receipt-ticks");
      const status = receipt.querySelector(
        '[data-testid="chat-receipt-status"]',
      );
      return {
        color: ticks === null ? "" : getComputedStyle(ticks).color,
        label: status?.textContent ?? "",
        aria: receipt.getAttribute("aria-label") ?? "",
      };
    });
    expect(readState.label).toBe("Read");
    expect(readState.aria).toBe("Message status: read");
    expect(readState.color).not.toBe(sentColor);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#kanban-board");
    await openRoster();
    await page.click(`[aria-label="Chat with ${AGENT}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    await page
      .locator(".vf-chat-msg-user")
      .filter({ hasText: "tick transition check" })
      .locator('[data-testid="chat-receipt"][data-status="read"]')
      .waitFor({ timeout: 8_000 });
    expect(await page.innerText("#agent-stream-panel")).toContain(
      "tick transition check",
    );

    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", {
      state: "detached",
      timeout: 5_000,
    });
  }, 60_000);
});
