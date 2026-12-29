/**
 * Playwright e2e — feature `agents-team.front-door-opens-owner-chat`:
 * a board with a connected orchestrator shows one header chat badge and opens
 * the chat on that orchestrator — no agent picker.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { attachLiveAgent, type LiveAgent } from "./live-agent.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const CHIP = "[data-front-door]";
const WATCHING = "#watching-badge";
const TEAM = "#btn-team-panel";
const PANEL = "#agent-stream-panel";
const PICKERS =
  'header select, header [role="listbox"], header [role="combobox"]';

describe("front door opens the owner chat", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  let liveAda: LiveAgent | null = null;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "front-door-owner-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description:
        "seeded by agents-team.front-door-opens-owner-chat.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Ada", role: "orchestrator" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    liveAda = await attachLiveAgent(instance.port, "Ada");
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    guard = guardContext(context);
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    expect(
      pageErrors,
      `uncaught page errors: ${pageErrors.join("; ")}`,
    ).toEqual([]);
    pageErrors.length = 0;
  });

  afterAll(async () => {
    await browser?.close();
    await liveAda?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("a board with an orchestrator opens the chat on it, with no picker", async () => {
    const page: Page = await context.newPage();
    const posts: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/chats")) {
        posts.push(request.url());
      }
    });
    try {
      const registryRead = page.waitForResponse(
        (response) => response.url().includes("/api/v0/agents"),
        { timeout: 20_000 },
      );
      await page.goto(`http://localhost:${instance.port}/`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForSelector(".kb-header-actions", { timeout: 20_000 });
      await registryRead;
      await page.waitForTimeout(300);

      const chip = page.locator(CHIP);
      await chip.waitFor({ timeout: 10_000 });
      expect(await chip.count()).toBe(1);
      expect((await chip.innerText()).trim()).toBe("Ada");
      expect(await chip.getAttribute("aria-label")).toContain(
        "Open chat with Ada",
      );
      expect(await chip.locator("svg").count()).toBe(1);
      expect(await page.locator(WATCHING).count()).toBe(0);
      expect(await page.locator(PICKERS).count()).toBe(0);
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
      expect(await page.locator("#agent-intercom").count()).toBe(0);

      await chip.click();
      await page.waitForSelector(PANEL, { timeout: 15_000 });
      expect(await page.locator(PANEL).getAttribute("aria-label")).toBe(
        "Chat with Ada",
      );
      expect(posts).toEqual([
        `http://localhost:${instance.port}/api/stream/agents/Ada/chats`,
      ]);
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
