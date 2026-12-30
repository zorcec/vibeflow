/**
 * Playwright e2e — feature `agents-team.agent-row-notification-filter-editor`:
 * the Team panel row edits one filter dimension and shows the server's
 * read-back; clearing the last dimension answers `no filter` and leaves the
 * model chip alone.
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
import { guardContext, type ErrorGuard } from "./error-guard.js";

const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";

describe("team panel notification-filter editor", () => {
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  let instance: BootedBoard;
  let tempDir: string;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "team-panel-filter-pw-"));
    createTask(tempDir, {
      title: "Boarded task",
      description:
        "seeded by agents-team.agent-row-notification-filter-editor.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Probe" });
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

  const openPanel = async (): Promise<Page> => {
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`http://localhost:${instance.port}/`, {
      waitUntil: "domcontentloaded",
    });
    await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
    await page.click(TEAM_TOGGLE);
    await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
    return page;
  };

  it("sets one dimension from the team row and clearing the last dimension answers no filter", async () => {
    // Step: sets one dimension from the row and shows the server's own read-back
    {
    const page = await openPanel();
    try {
      const panel = page.locator(PANEL);
      const chip = panel.getByRole("button", {
        name: "Notification filter for Probe: no filter",
      });
      await chip.waitFor({ state: "visible", timeout: 10_000 });
      await chip.click();

      const editor = panel.getByRole("form", {
        name: "Notification filter editor for Probe",
      });
      await editor.waitFor({ state: "visible", timeout: 5_000 });
      await editor
        .getByText(/CLI flags \/ filter files override this row/i)
        .waitFor({ state: "visible", timeout: 5_000 });

      const input = editor.getByLabel(
        "Set one notification filter dimension for Probe",
        { exact: true },
      );
      await input.fill("taskType=bug");
      await editor
        .getByLabel("Set notification filter dimension for Probe", {
          exact: true,
        })
        .click();

      await editor.getByText("stored: taskType=bug").waitFor({
        state: "visible",
        timeout: 5_000,
      });
      expect(
        await panel
          .getByRole("button", { name: /^Notification filter for Probe:/ })
          .getAttribute("aria-label"),
      ).toBe("Notification filter for Probe: taskType=bug");
    } finally {
      await page.close();
    }
    }

    // Step: clearing the last dimension answers `no filter` and leaves the model alone
    {
    const page = await openPanel();
    try {
      const panel = page.locator(PANEL);
      const chip = panel.getByRole("button", {
        name: /^Notification filter for Probe:/,
      });
      await chip.waitFor({ state: "visible", timeout: 10_000 });
      await chip.click();
      const editor = panel.getByRole("form", {
        name: "Notification filter editor for Probe",
      });
      const input = editor.getByLabel(
        "Set one notification filter dimension for Probe",
        { exact: true },
      );
      await input.fill("taskType=bug");
      await editor
        .getByLabel("Set notification filter dimension for Probe", {
          exact: true,
        })
        .click();
      await editor.getByText("stored: taskType=bug").waitFor({
        state: "visible",
        timeout: 5_000,
      });

      await expect
        .poll(async () => input.inputValue(), { timeout: 5_000 })
        .toBe("");

      await input.fill("taskType=");
      await editor
        .getByLabel("Set notification filter dimension for Probe", {
          exact: true,
        })
        .click();
      await editor.getByText("stored: no filter").waitFor({
        state: "visible",
        timeout: 5_000,
      });

      await panel
        .getByRole("button", { name: "Model for Probe: default" })
        .waitFor({ state: "visible", timeout: 5_000 });
    } finally {
      await page.close();
    }
    }
  }, 120000);
});
