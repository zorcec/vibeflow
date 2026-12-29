/**
 * Playwright e2e — feature `agents-team.refusal-envelope-cannot-crash-the-board`:
 * a nested refusal renders as a sentence + code chip, a flat refusal renders
 * as text, and neither takes the kanban board down.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page, Route } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent } from "../../src/core/agents/registry.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { openTaskByTitle } from "./kanban-helpers.js";

const TEAM_TOGGLE = "#btn-team-panel";
const PANEL = "#team-panel";

describe("a board refusal is shown as a sentence and never crashes the board", () => {
  let tempDir: string;
  let instance: BootedBoard;
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "refusal-envelope-pw-"));
    createTask(tempDir, {
      title: "Survivor task",
      description:
        "seeded by agents-team.refusal-envelope-cannot-crash-the-board.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Lead", role: "orchestrator" });
    addAgent(tempDir, { name: "Ada", role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    guard = guardContext(context, {
      allowedFailedRequests: {
        refusalFixture: {
          urlPattern: /\/api\/v0\/agents\//,
          status: 409,
          reason:
            "the test intercepts the team action to answer the deliberate nested/flat refusal",
        },
      },
    });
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

  it("renders a nested refusal as sentence + code chip, keeps the board usable, and renders a flat one as text", async () => {
    const page: Page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      let mode: "nested" | "flat" = "nested";
      await page.route(/\/api\/v0\/agents\/[^/?]+$/, async (route: Route) => {
        if (route.request().method() === "GET") {
          await route.continue();
          return;
        }
        if (mode === "nested") {
          await route.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "NESTED_REFUSAL",
                message: "The board refused this promotion in a nested envelope.",
              },
            }),
          });
          return;
        }
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: "The board refused this removal as a flat sentence.",
            code: "FLAT_REFUSAL",
          }),
        });
      });

      await page.goto(`http://localhost:${instance.port}/`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForSelector(TEAM_TOGGLE, { timeout: 20_000 });
      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
      await page.waitForSelector('[data-agent-row="Ada"]', {
        timeout: 10_000,
      });

      await page
        .getByRole("button", { name: "Promote Ada (replaces Lead)" })
        .click();
      const nestedAlert = page.locator(`${PANEL} [role="alert"]`);
      await nestedAlert.waitFor({ state: "visible", timeout: 8_000 });
      const nestedText = await nestedAlert.innerText();
      expect(nestedText).toContain(
        "The board refused this promotion in a nested envelope.",
      );
      expect(nestedText).toContain("NESTED_REFUSAL");
      expect(
        await nestedAlert.locator('[data-code="NESTED_REFUSAL"]').count(),
      ).toBeGreaterThan(0);
      expect(nestedText).not.toContain("[object Object]");

      await page.click(`${PANEL} button[aria-label="Close team panel"]`);
      await page.waitForSelector(PANEL, { state: "detached", timeout: 5_000 });
      await page.waitForSelector("#kanban-board", { timeout: 10_000 });
      await openTaskByTitle(page, "Survivor task");
      await page.waitForSelector("#detail-panel", {
        state: "visible",
        timeout: 10_000,
      });

      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
      mode = "flat";
      await page.getByRole("button", { name: "Remove Lead" }).click();
      const flatAlert = page.locator(`${PANEL} [role="alert"]`);
      await flatAlert.waitFor({ state: "visible", timeout: 8_000 });
      const flatText = await flatAlert.innerText();
      expect(flatText).toContain(
        "The board refused this removal as a flat sentence.",
      );
      expect(flatText).toContain("FLAT_REFUSAL");
      expect(flatText).not.toContain("[object Object]");
      expect(
        await flatAlert.locator('[data-code="FLAT_REFUSAL"]').count(),
      ).toBeGreaterThan(0);

      await page.waitForSelector('[data-agent-row="Lead"]', {
        timeout: 5_000,
      });
      expect(await page.locator("#kanban-board").count()).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
