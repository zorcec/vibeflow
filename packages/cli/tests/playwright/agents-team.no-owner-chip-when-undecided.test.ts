/**
 * Playwright e2e — feature `agents-team.no-owner-chip-when-undecided`:
 * a board that decided nothing invents no owner agent in the header, opens no
 * chat, and its Team panel shows an empty roster.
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

const CHIP = "[data-front-door]";
const WATCHING = "#watching-badge";
const TEAM = "#btn-team-panel";
const PANEL = "#agent-stream-panel";

describe("undecided board invents no owner agent", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "no-owner-chip-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description:
        "seeded by agents-team.no-owner-chip-when-undecided.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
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
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("keeps no header agent, opens no chat, and invents no agent", async () => {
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

      expect(await page.locator(CHIP).count()).toBe(0);
      expect(await page.locator(WATCHING).count()).toBe(0);
      expect(await page.locator("[data-agent-intercom]").count()).toBe(0);
      expect(await page.locator("#agent-intercom").count()).toBe(0);

      const team = page.locator(TEAM);
      await team.waitFor({ timeout: 10_000 });
      expect((await team.innerText()).trim()).toBe("Team 0");
      await team.click();
      const panel = page.locator("#team-panel");
      await panel.waitFor({ state: "visible", timeout: 10_000 });
      await panel
        .getByText("No agents yet")
        .waitFor({ state: "visible", timeout: 10_000 });
      expect(await panel.innerText()).toContain("No agents yet");
      expect(await page.locator('[aria-label^="Chat with "]').count()).toBe(0);
      expect(posts).toEqual([]);
      expect(await page.locator(PANEL).count()).toBe(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
