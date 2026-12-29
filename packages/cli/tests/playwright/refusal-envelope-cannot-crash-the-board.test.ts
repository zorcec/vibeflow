/**
 * A board refusal is a sentence, never a crash — feature
 * agents-team.refusal-envelope-cannot-crash-the-board.
 *
 * The board answers a refused team action in two legal shapes: a nested
 * `{ error: { code, message } }` and a flat `{ error: "<sentence>", code }`.
 * In a real browser this spec intercepts the Team panel's promote/remove
 * request with each shape and proves:
 *   - the nested shape renders the sentence + its own code chip, and the board
 *     behind the panel keeps working (a card still opens);
 *   - the flat shape renders the same sentence with no raw object anywhere;
 *   - neither refusal takes the kanban board down.
 *
 * Hermetic: scratch project, ephemeral board port, one browser page with a
 * route fixture that intercepts only the mutating agent URL.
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
      description: "seeded by refusal-envelope-cannot-crash-the-board.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    addAgent(tempDir, { name: "Lead", role: "orchestrator" });
    addAgent(tempDir, { name: "Ada", role: "worker" });
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    guard = guardContext(context, {
      allowedFailedRequests: {
        refusalFixture: {
          urlPattern: /\/api\/v0\/agents\//,
          status: 409,
          reason: "the test intercepts the team action to answer the deliberate nested/flat refusal",
        },
      },
    });
  }, 60_000);

  afterEach(() => {
    guard.assertNoErrors();
    expect(pageErrors, `uncaught page errors: ${pageErrors.join("; ")}`).toEqual([]);
    pageErrors.length = 0;
  });

  afterAll(async () => {
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("[agents-team.refusal-envelope-cannot-crash-the-board] renders a nested refusal as sentence + code chip, keeps the board usable, and renders a flat one as text", async () => {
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
      await page.waitForSelector('[data-agent-row="Ada"]', { timeout: 10_000 });

      // 1. NESTED envelope: the sentence and its code chip render as text.
      await page.getByRole("button", { name: "Promote Ada (replaces Lead)" }).click();
      const nestedAlert = page.locator(`${PANEL} [role="alert"]`);
      await nestedAlert.waitFor({ state: "visible", timeout: 8_000 });
      const nestedText = await nestedAlert.innerText();
      expect(nestedText).toContain("The board refused this promotion in a nested envelope.");
      expect(nestedText).toContain("NESTED_REFUSAL");
      expect(
        await nestedAlert.locator('[data-code="NESTED_REFUSAL"]').count(),
      ).toBeGreaterThan(0);
      expect(nestedText).not.toContain("[object Object]");

      // The board behind the panel still works: close the panel and open a card.
      await page.click(`${PANEL} button[aria-label="Close team panel"]`);
      await page.waitForSelector(PANEL, { state: "detached", timeout: 5_000 });
      await page.waitForSelector("#kanban-board", { timeout: 10_000 });
      await openTaskByTitle(page, "Survivor task");
      await page.waitForSelector("#detail-panel", { state: "visible", timeout: 10_000 });

      // 2. FLAT envelope: the same sentence renders with no raw object anywhere.
      await page.click(TEAM_TOGGLE);
      await page.waitForSelector(PANEL, { state: "visible", timeout: 10_000 });
      mode = "flat";
      await page.getByRole("button", { name: "Remove Lead" }).click();
      const flatAlert = page.locator(`${PANEL} [role="alert"]`);
      await flatAlert.waitFor({ state: "visible", timeout: 8_000 });
      const flatText = await flatAlert.innerText();
      expect(flatText).toContain("The board refused this removal as a flat sentence.");
      expect(flatText).toContain("FLAT_REFUSAL");
      expect(flatText).not.toContain("[object Object]");
      expect(await flatAlert.locator('[data-code="FLAT_REFUSAL"]').count()).toBeGreaterThan(0);

      // The refused remove wrote nothing, and the board is still standing.
      await page.waitForSelector('[data-agent-row="Lead"]', { timeout: 5_000 });
      expect(await page.locator("#kanban-board").count()).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  }, 60_000);
});
