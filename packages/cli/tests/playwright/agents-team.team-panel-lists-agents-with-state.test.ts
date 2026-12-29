/**
 * Playwright/ws e2e — feature `agents-team.team-panel-lists-agents-with-state`:
 * the Team panel lists every board agent with its working / available /
 * unavailable status.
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
const AGENT2 = "pw-worker-stream";
const TEAM = "#btn-team-panel";
const TEAM_PANEL = "#team-panel";

describe("Team panel lists agents with live state", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: BootedBoard;
  let guard: ErrorGuard;
  let agent: WebSocket;
  let agent2: WebSocket;
  let base = "";

  async function attach(name: string, pid: number): Promise<WebSocket> {
    const socket = new WebSocket(`ws://localhost:${instance.port}/api/stream/agent`);
    await new Promise((resolve) => socket.once("open", resolve));
    socket.send(
      JSON.stringify({
        t: "hello",
        v: 1,
        token: "pw-token",
        agent: name,
        harness: "pi",
        pid,
      }),
    );
    return socket;
  }

  async function openRoster(): Promise<void> {
    if ((await page.$(TEAM_PANEL)) === null) await page.click(TEAM);
    await page.waitForSelector(TEAM_PANEL, { state: "visible", timeout: 10_000 });
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "team-panel-state-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description:
        "seeded by agents-team.team-panel-lists-agents-with-state.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: AGENT, role: "orchestrator" });
    addAgent(tempDir, { name: AGENT2, role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    base = `http://localhost:${instance.port}`;
    agent = await attach(AGENT, 4242);
    agent2 = await attach(AGENT2, 4243);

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
    await page.goto(`${base}/kanban`);
    await page.waitForSelector("#kanban-board");
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    agent?.close();
    agent2?.close();
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("lists every agent with available, working, and unavailable state", async () => {
    const boardStatus = async (name: string): Promise<string | undefined> => {
      const res = await fetch(`${base}/api/v0/agents`);
      const body = (await res.json()) as {
        agents?: Array<{ name?: string; status?: string }>;
      };
      return body.agents?.find((row) => row.name === name)?.status;
    };
    const rowFor = (name: string) =>
      page.locator(`${TEAM_PANEL} li[data-agent-row="${name}"]`);
    const rowStatus = async (
      name: string,
    ): Promise<{ state: string | null; label: string }> => {
      const row = rowFor(name);
      await row.waitFor({ timeout: 10_000 });
      return {
        state: await row
          .locator("[data-agent-status]")
          .getAttribute("data-agent-status"),
        label: await row.locator("[data-agent-status-label]").innerText(),
      };
    };

    agent.send(JSON.stringify({ t: "heartbeat" }));
    agent2.send(JSON.stringify({ t: "heartbeat" }));
    await expect
      .poll(
        async () => ({
          [AGENT]: await boardStatus(AGENT),
          [AGENT2]: await boardStatus(AGENT2),
        }),
        { timeout: 15_000 },
      )
      .toEqual({ [AGENT]: "available", [AGENT2]: "available" });

    await openRoster();
    expect(await rowStatus(AGENT)).toEqual({
      state: "available",
      label: "available",
    });
    expect(await rowStatus(AGENT2)).toEqual({
      state: "available",
      label: "available",
    });

    await page.click(`[aria-label="Chat with ${AGENT2}"]`);
    await page.waitForSelector("#agent-stream-panel", { timeout: 10_000 });
    const chatId = await page.getAttribute(
      "#agent-stream-panel",
      "data-chat-id",
    );
    expect(chatId).toMatch(/^chat_/);
    agent2.send(
      JSON.stringify({
        t: "frames",
        chatId,
        frames: [
          { kind: "message", role: "agent", text: "picking up the task" },
        ],
      }),
    );
    await page.waitForFunction(
      () => document.body.innerText.includes("picking up the task"),
      undefined,
      { timeout: 8_000 },
    );
    await openRoster();
    await expect
      .poll(() => rowStatus(AGENT2), { timeout: 10_000 })
      .toEqual({ state: "working", label: "working" });

    await page.click('#team-panel button[aria-label="Close team panel"]');
    await page.waitForSelector(TEAM_PANEL, { state: "detached", timeout: 5_000 });
    await page.click('#agent-stream-panel button[aria-label="Close chat"]');
    await page.waitForSelector("#agent-stream-panel", {
      state: "detached",
      timeout: 5_000,
    });
    await openRoster();
    await expect
      .poll(() => rowStatus(AGENT2), { timeout: 10_000 })
      .toEqual({ state: "available", label: "available" });

    await page.click('#team-panel button[aria-label="Close team panel"]');
    await page.waitForSelector(TEAM_PANEL, { state: "detached", timeout: 5_000 });
    agent2.close();
    await expect
      .poll(() => boardStatus(AGENT2), { timeout: 15_000 })
      .toBe("unavailable");
    await openRoster();
    await expect
      .poll(() => rowStatus(AGENT2), { timeout: 10_000 })
      .toEqual({ state: "unavailable", label: "unavailable" });
  }, 60_000);
});
