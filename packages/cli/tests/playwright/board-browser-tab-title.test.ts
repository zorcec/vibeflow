/**
 * Playwright e2e — the browser-tab title of the local boards (`/kanban` and
 * `/v2/kanban`, feature `local-board.browser-tab-title`).
 *
 * The tab names the resolved project (`<Project> — Vibeflow Board`) and never
 * the header's loading placeholder ("Proto Board" / "Board"). Until
 * `/api/project` answers with a real name — still pending, failed, or empty —
 * the shell's static title (`Vibeflow — Board`) stands; dev boards carry the
 * ` (dev)` suffix on both the fallback and the resolved title.
 *
 * Real boards on ephemeral ports; `/api/project` is held open or failed at the
 * browser route boundary so the pending/failed states are observed live.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";

const ROUTES = [
  { path: "/kanban", boardSelector: "#kanban-board", label: "/kanban" },
  { path: "/v2/kanban", boardSelector: ".vf2", label: "/v2/kanban" },
] as const;

const STATIC_TITLE = "Vibeflow — Board";
const STATIC_DEV_TITLE = "Vibeflow — Board (dev)";
// The fixture package.json's name is deliberately spaced + lowercase so the
// title proves trimming and first-letter uppercasing (Header's convention).
const PROD_PROJECT_NAME = "  lane board title  ";
const PROD_RESOLVED_TITLE = "Lane board title — Vibeflow Board";
const DEV_PROJECT_NAME = "  dev project  ";
const DEV_RESOLVED_TITLE = "Dev project — Vibeflow Board (dev)";

interface ProjectOutcome {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Open `path` with `/api/project` held at the route until `release()` is
 * called. Returns the release hook and the response promise so the test can
 * assert the pre-resolution title and then await the settled response.
 */
async function openWithHeldProject(
  page: Page,
  base: string,
  path: string,
  boardSelector: string,
  outcome: ProjectOutcome,
): Promise<{ release: () => void; response: Promise<unknown> }> {
  let markRequested!: () => void;
  const requested = new Promise<void>((resolve) => {
    markRequested = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/project", async (route) => {
    markRequested();
    await gate;
    await route.fulfill({
      status: outcome.status,
      contentType: "application/json",
      body: JSON.stringify(outcome.body),
    });
  });
  const response = page.waitForResponse((res) =>
    res.url().endsWith("/api/project"),
  );
  await page.goto(`${base}${path}`, { waitUntil: "domcontentloaded" });
  await requested;
  await page.waitForSelector(boardSelector, { timeout: 15_000 });
  return { release, response };
}

describe("board browser-tab title (local)", () => {
  let prodTempDir = "";
  let devTempDir = "";
  let prodBoard: BootedBoard;
  let devBoard: BootedBoard;
  let prodBase = "";
  let devBase = "";
  let browser: Browser;
  let context: BrowserContext;
  let guard: ErrorGuard;

  beforeAll(async () => {
    prodTempDir = mkdtempSync(join(tmpdir(), "vibeflow-tab-title-"));
    writeFileSync(
      join(prodTempDir, "package.json"),
      JSON.stringify({ name: PROD_PROJECT_NAME }),
    );
    devTempDir = mkdtempSync(join(tmpdir(), "vibeflow-tab-title-dev-"));
    writeFileSync(
      join(devTempDir, "package.json"),
      JSON.stringify({ name: DEV_PROJECT_NAME }),
    );

    prodBoard = await bootBoard(undefined, {
      open: false,
      projectDir: prodTempDir,
    });
    devBoard = await bootBoard(undefined, {
      open: false,
      projectDir: devTempDir,
      dev: true,
    });
    prodBase = `http://localhost:${prodBoard.port}`;
    devBase = `http://localhost:${devBoard.port}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable — first-run modal may open; title is unaffected */
      }
    });
    guard = guardContext(context, {
      allowedFailedRequests: {
        projectMetadataFailure: {
          urlPattern: /\/api\/project$/,
          status: 500,
          reason:
            "the test deliberately fails /api/project to assert the static browser-tab title fallback",
        },
      },
    });
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await prodBoard?.close();
    await devBoard?.close();
    rmSync(prodTempDir, { recursive: true, force: true });
    rmSync(devTempDir, { recursive: true, force: true });
  });

  it("[local-board.browser-tab-title] /kanban and /v2/kanban take the resolved /api/project name (trimmed, first letter uppercased)", async () => {
    for (const route of ROUTES) {
      const page = await context.newPage();
      try {
        await page.goto(`${prodBase}${route.path}`, {
          waitUntil: "domcontentloaded",
        });
        await page.waitForSelector(route.boardSelector, { timeout: 15_000 });
        await expect
          .poll(() => page.title(), { timeout: 5_000 })
          .toBe(PROD_RESOLVED_TITLE);
      } finally {
        await page.close();
      }
    }
  }, 60_000);

  it("[local-board.browser-tab-title] /kanban and /v2/kanban keep the static shell title while /api/project is pending, then update", async () => {
    for (const route of ROUTES) {
      const page = await context.newPage();
      try {
        const { release, response } = await openWithHeldProject(
          page,
          prodBase,
          route.path,
          route.boardSelector,
          { status: 200, body: { name: "  delayed project  " } },
        );

        const pendingTitle = await page.title();
        expect(pendingTitle).toBe(STATIC_TITLE);
        // The header's loading placeholder must never drive the tab title.
        expect(pendingTitle).not.toContain("Proto Board");
        expect(pendingTitle).not.toContain("Board — Vibeflow Board");

        release();
        await response;
        await expect
          .poll(() => page.title(), { timeout: 5_000 })
          .toBe("Delayed project — Vibeflow Board");
      } finally {
        await page.close();
      }
    }
  }, 60_000);

  it("[local-board.browser-tab-title] /kanban and /v2/kanban keep the static shell title when /api/project fails or returns no name", async () => {
    for (const route of ROUTES) {
      for (const outcome of [
        {
          label: "failure",
          status: 500,
          body: { error: "metadata unavailable" },
        },
        { label: "empty name", status: 200, body: { name: "" } },
      ]) {
        const page = await context.newPage();
        try {
          const { release, response } = await openWithHeldProject(
            page,
            prodBase,
            route.path,
            route.boardSelector,
            outcome,
          );
          expect(await page.title(), outcome.label).toBe(STATIC_TITLE);

          release();
          await response;
          // Let the rejected/empty metadata settle before asserting it left
          // the title alone (a later placeholder write would be caught here).
          await page.waitForTimeout(100);
          expect(await page.title(), outcome.label).toBe(STATIC_TITLE);
        } finally {
          await page.close();
        }
      }
    }
  }, 60_000);

  it("[local-board.browser-tab-title] /kanban and /v2/kanban dev shells fall back to the dev static title and append (dev) after resolution", async () => {
    for (const route of ROUTES) {
      // The served shell itself carries the dev static title before JS runs.
      const shell = await (await fetch(`${devBase}${route.path}`)).text();
      expect(shell).toContain(`<title>${STATIC_DEV_TITLE}</title>`);

      const page = await context.newPage();
      try {
        const { release, response } = await openWithHeldProject(
          page,
          devBase,
          route.path,
          route.boardSelector,
          { status: 200, body: { name: "  dev project  " } },
        );
        expect(
          await page.evaluate(
            () =>
              (window as unknown as { __VIBEFLOW_DEV__?: boolean })
                .__VIBEFLOW_DEV__,
          ),
        ).toBe(true);
        expect(await page.title()).toBe(STATIC_DEV_TITLE);

        release();
        await response;
        await expect
          .poll(() => page.title(), { timeout: 5_000 })
          .toBe(DEV_RESOLVED_TITLE);
      } finally {
        await page.close();
      }
    }
  }, 60_000);
});
