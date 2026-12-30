/**
 * Playwright e2e — feature `overlay-verify.csp-fallback`:
 * the overlay initialises under a strict CSP via an allowed external script or
 * a blob fallback, and reports a visible remedy plus console error when both
 * are blocked.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { guardPage, type ErrorGuard } from "./error-guard.js";
import { getOverlaySaasScript } from "../../src/client/overlay/index.js";
import { buildIntegrationGuide } from "../../src/server/startup-guide.js";

const ORIGIN = "https://app.vibeflow.tools";
const SCRIPT = `${ORIGIN}/api/overlay.js`;
const BOARD = "board-csp-test-123";
const REPORTED_CSP =
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.tailwindcss.com https://unpkg.com";
const guide = buildIntegrationGuide(
  { url: "http://localhost:3700", localUrl: null },
  { online: true, overlayBaseUrl: ORIGIN, boardId: BOARD },
);

function listen(server: Server): Promise<number> {
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      resolve((server.address() as { port: number }).port);
    }),
  );
}

describe("overlay loader under Content-Security-Policy", () => {
  let browser: Browser;
  let server: Server;
  let base: string;
  const guards = new WeakMap<Page, ErrorGuard>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const policy =
        req.url === "/allowed"
          ? `${REPORTED_CSP} ${ORIGIN}`
          : req.url === "/blocked"
            ? "script-src 'self' 'unsafe-inline'"
            : REPORTED_CSP;
      res.writeHead(200, {
        "Content-Type": "text/html",
        "Content-Security-Policy": policy,
      });
      res.end(
        "<!doctype html><html><head><title>CSP fixture</title></head><body><h1>Target app</h1></body></html>",
      );
    });
    base = `http://127.0.0.1:${await listen(server)}`;
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  async function fixture(path: string): Promise<Page> {
    const page = await browser.newPage();
    guards.set(
      page,
      guardPage(page, {
        allowedConsoleErrors: {
          deliberateScriptPolicyViolation: {
            pattern:
              /^Loading the script '(?:https:\/\/app\.vibeflow\.tools\/api\/overlay\.js|blob:http:\/\/127\.0\.0\.1:[^']+|http:\/\/localhost:\d+\/vibeflow-overlay\.js)' violates the following Content Security Policy/,
            reason:
              "These probes deliberately block the direct script and/or blob fallback to exercise browser CSP enforcement.",
          },
          ...(path === "/blocked"
            ? {
                expectedLoaderDiagnostic: {
                  pattern:
                    /^Vibeflow overlay could not initialise\. The page's Content-Security-Policy/,
                  reason:
                    "Both script paths are intentionally blocked; the test asserts this visible/console diagnostic.",
                },
              }
            : {}),
        },
      }),
    );
    await page.route(SCRIPT, (route) =>
      route.fulfill({
        body: getOverlaySaasScript(ORIGIN),
        contentType: "text/javascript",
        headers: { "Access-Control-Allow-Origin": base },
      }),
    );
    await page.route(`${ORIGIN}/api/overlay/tasks**`, (route) =>
      route.fulfill({
        body: JSON.stringify({ tasks: [] }),
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": base },
      }),
    );
    await page.goto(base + path);
    return page;
  }

  async function closePage(page: Page): Promise<void> {
    try {
      guards.get(page)!.assertNoErrors();
    } finally {
      await page.close();
    }
  }

  async function assertInitialised(page: Page, blob: boolean): Promise<void> {
    await page.waitForFunction(() =>
      !!document
        .getElementById("vibeflow-studio-root")
        ?.shadowRoot?.querySelector(".vibeflow-react-root"),
    );
    expect(
      await page.evaluate(
        "({boardId: PROTO_CONFIG.boardId, apiUrl: PROTO_CONFIG.apiUrl, wsUrl: PROTO_CONFIG.wsUrl})",
      ),
    ).toEqual({
      boardId: BOARD,
      apiUrl: `${ORIGIN}/api/overlay/tasks`,
      wsUrl: "",
    });
    expect(
      await page
        .locator("script[data-vibeflow-overlay]")
        .getAttribute("src"),
    ).toMatch(blob ? /^blob:/ : /^https:/);
    expect(await page.locator("#vibeflow-overlay-load-error").count()).toBe(0);
  }

  it("overlay initialises via external script or blob and shows a remedy when both are blocked", async () => {
    // Step: initialises the real overlay through the allowed external-script path
    {
    const page = await fixture("/allowed");
    try {
      await page.evaluate(guide.consoleSnippet);
      await assertInitialised(page, false);
    } finally {
      await closePage(page);
    }
    }

    // Step: initialises the real overlay via blob fallback under the reported header
    {
    const page = await fixture("/reported-new");
    try {
      await page.evaluate(guide.bookmarkletCode.slice("javascript:".length));
      await assertInitialised(page, true);
    } finally {
      await closePage(page);
    }
    }

    // Step: shows a visible CSP remedy and console error when both script paths are blocked
    {
    const page = await fixture("/blocked");
    try {
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      await page.evaluate(guide.consoleSnippet);
      await page.waitForSelector("#vibeflow-overlay-load-error");
      const message = await page.locator('[role="alert"]').textContent();
      expect(message).toContain("Content-Security-Policy (CSP)");
      expect(message).toContain("browser extension");
      expect(errors).toContain(message);
      expect(await page.locator("#vibeflow-studio-root").count()).toBe(0);
    } finally {
      await closePage(page);
    }
    }
  }, 180000);
});
