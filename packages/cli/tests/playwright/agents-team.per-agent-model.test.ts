/**
 * Playwright e2e — feature `agents-team.per-agent-model`:
 * the Team panel row shows an agent's model (default when unset) and can set
 * and clear it per agent.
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

const TEAM = "#btn-team-panel";

describe("per-agent model in the Team panel", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  let liveAda: LiveAgent | null = null;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "per-agent-model-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description: "seeded by agents-team.per-agent-model.test.ts",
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

  it("shows an agent's model and sets and clears it", async () => {
    const page: Page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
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

      await page.click(TEAM);
      const panel = page.locator("#team-panel");
      await panel.waitFor({ state: "visible", timeout: 10_000 });
      const row = panel.locator('li[data-agent-row="Ada"]');
      const chip = (label: string) =>
        row.getByRole("button", {
          name: `Model for Ada: ${label}`,
          exact: true,
        });

      await chip("default").waitFor({ state: "visible", timeout: 10_000 });
      await chip("default").click();

      const input = row.locator('input[aria-label="Model for Ada"]');
      await input.fill("opencode-go/mimo-v2.6-flash");
      await row
        .getByRole("button", { name: "Set model for Ada", exact: true })
        .click();

      await chip("opencode-go/mimo-v2.6-flash").waitFor({
        state: "visible",
        timeout: 10_000,
      });
      const afterSet = (await (
        await page.request.get(
          `http://localhost:${instance.port}/api/v0/agents`,
        )
      ).json()) as { agents?: Array<{ name?: string; model?: string | null }> };
      expect(afterSet.agents?.find((a) => a.name === "Ada")?.model).toBe(
        "opencode-go/mimo-v2.6-flash",
      );

      await chip("opencode-go/mimo-v2.6-flash").click();
      await row
        .getByRole("button", { name: "Clear model for Ada", exact: true })
        .click();
      await chip("default").waitFor({ state: "visible", timeout: 10_000 });
      const afterClear = (await (
        await page.request.get(
          `http://localhost:${instance.port}/api/v0/agents`,
        )
      ).json()) as { agents?: Array<{ name?: string; model?: string | null }> };
      expect(afterClear.agents?.find((a) => a.name === "Ada")?.model).toBeNull();
    } finally {
      await page.close();
    }
  }, 60_000);
});
