/**
 * Team panel notification-filter editor pin — ticket d7hb4f5iqbrpn82ym5awls07,
 * "Team panel: minimalistic notification-filter editor on the agent row".
 *
 * The board UI used to show only the per-row Bell on/off toggle; the dimension
 * filter (which events reach the agent) could only be set with `vibeflow
 * notifications filter`, `--filter-*` flags, or a raw PATCH. This spec drives
 * the inline editor in a real browser: open the chip, set ONE dimension, read
 * the SERVER's read-back in the editor, then clear it and confirm the model
 * chip is still untouched.
 *
 * Hermetic: seeds a scratch project under /tmp, serves it on an ephemeral port
 * (bootBoard), closes the browser and the server afterwards.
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

/** The header button that toggles the Team panel (both boards). */
const TEAM_TOGGLE = "#btn-team-panel";
/** The floating panel itself. */
const PANEL = "#team-panel";

describe("team panel notification-filter editor (d7hb4f5iqbrpn82ym5awls07)", () => {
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
      description: "seeded by team-panel-notification-filter.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Probe" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    guard = guardContext(context);
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    expect(pageErrors, `uncaught page errors: ${pageErrors.join("; ")}`).toEqual([]);
    pageErrors.length = 0;
  });

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    if (tempDir !== undefined) rmSync(tempDir, { recursive: true, force: true });
  });

  /** A page on the board with the Team panel OPEN. */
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

  it("[agents-team.agent-row-notification-filter-editor] sets one dimension from the row and shows the server's own read-back", async () => {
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
      // The precedence honesty line is part of the editor.
      await editor.getByText(/CLI flags \/ filter files override this row/i).waitFor({
        state: "visible",
        timeout: 5_000,
      });

      const input = editor.getByLabel("Set one notification filter dimension for Probe", {
        exact: true,
      });
      await input.fill("taskType=bug");
      await editor
        .getByLabel("Set notification filter dimension for Probe", { exact: true })
        .click();

      // The read-back is the server's own answer, not a client-side guess.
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
  }, 30_000);

  it("[agents-team.agent-row-notification-filter-editor] clearing the last dimension answers `no filter` and leaves the model alone", async () => {
    const page = await openPanel();
    try {
      const panel = page.locator(PANEL);
      // State-independent: the previous case leaves the filter stored in the
      // shared temp project, so the chip is located by prefix, not by "no
      // filter". Setting the same value again is idempotent.
      const chip = panel.getByRole("button", {
        name: /^Notification filter for Probe:/,
      });
      await chip.waitFor({ state: "visible", timeout: 10_000 });
      await chip.click();
      const editor = panel.getByRole("form", {
        name: "Notification filter editor for Probe",
      });
      const input = editor.getByLabel("Set one notification filter dimension for Probe", {
        exact: true,
      });
      await input.fill("taskType=bug");
      await editor
        .getByLabel("Set notification filter dimension for Probe", { exact: true })
        .click();
      await editor.getByText("stored: taskType=bug").waitFor({
        state: "visible",
        timeout: 5_000,
      });

      // Wait for the first write's own `setFilterDraft("")` to land before
      // typing the clear — otherwise that pending state update wipes the
      // draft and the second submit sees an empty string (the race this test
      // hit on a cold run).
      await expect
        .poll(async () => input.inputValue(), { timeout: 5_000 })
        .toBe("");

      // `dim=` clears that one dimension.
      await input.fill("taskType=");
      await editor
        .getByLabel("Set notification filter dimension for Probe", { exact: true })
        .click();
      await editor.getByText("stored: no filter").waitFor({
        state: "visible",
        timeout: 5_000,
      });

      // The model chip is untouched — the filter write deep-merged, it did not
      // replace the settings blob (the premise this ticket corrected).
      await panel
        .getByRole("button", { name: "Model for Probe: default" })
        .waitFor({ state: "visible", timeout: 5_000 });
    } finally {
      await page.close();
    }
  }, 30_000);
});
