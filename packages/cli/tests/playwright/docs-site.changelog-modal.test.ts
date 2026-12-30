/**
 * Playwright e2e — feature `docs-site.changelog-modal`:
 * the changelog modal opens once when the served version is newer than the
 * stored one, closing marks it seen, and the full changelog toggles.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import {
  readChangelogContent,
  parseChangelogSections,
} from "../../src/core/changelog.js";

let BASE = "";
const LS_KEY = "vibeflow-last-seen-version";
const sections = parseChangelogSections(readChangelogContent() ?? "");
const TOP_VERSION = sections[0]?.version ?? "";
const SECOND_VERSION = sections[1]?.version ?? "";

let browser: Browser;
let instance: BootedBoard;
let tempDir: string;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "vf-changelog-pw-"));
  instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
  BASE = `http://localhost:${instance.port}`;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await instance?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function openBoard(seedStoredVersion: string | null): Promise<{
  context: BrowserContext;
  page: Page;
  guard: ErrorGuard;
}> {
  const context = await browser.newContext();
  const guard = guardContext(context);
  const page = await context.newPage();
  await page.goto(`${BASE}/kanban`);
  await page.waitForSelector("#kanban-board");
  if (seedStoredVersion !== null) {
    await page.waitForFunction(
      (key) => localStorage.getItem(key) !== null,
      LS_KEY,
      { timeout: 5_000 },
    );
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [LS_KEY, seedStoredVersion],
    );
    await page.reload();
    await page.waitForSelector("#kanban-board");
  }
  return { context, page, guard };
}

async function storedVersion(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), LS_KEY);
}

async function modalText(page: Page): Promise<string> {
  return (await page.textContent("#whats-new-modal")) ?? "";
}

describe("What's New changelog modal", () => {
  it("baselines first visit, opens on newer versions, toggles full changelog and remembers dismissal", async () => {
    // Step: baselines first visit without showing the modal.
    {
      const { context, page, guard } = await openBoard(null);
      try {
        await page.waitForTimeout(750);
        expect(await page.locator("#whats-new-modal").count()).toBe(0);
        expect(await storedVersion(page)).toBe(TOP_VERSION);
        guard.assertNoErrors();
      } finally {
        await context.close();
      }
    }

    // Step: opens the modal when the served version is newer than stored.
    {
      const seedVersion = SECOND_VERSION || "0.0.1";
      const { context, page, guard } = await openBoard(seedVersion);
      try {
        await page.waitForSelector("#whats-new-modal", { timeout: 5_000 });
        const text = await modalText(page);
        expect(text).toContain("What's new in Vibeflow");
        expect(text).toContain(TOP_VERSION);
        if (SECOND_VERSION && seedVersion !== "0.0.1") {
          expect(text).not.toContain(SECOND_VERSION);
        }
        guard.assertNoErrors();
      } finally {
        await context.close();
      }
    }

    // Step: toggles to the full changelog and back.
    {
      const { context, page, guard } = await openBoard("0.0.1");
      try {
        await page.waitForSelector("#whats-new-modal");
        await page.click("#whats-new-toggle");
        const text = await modalText(page);
        expect(text).toContain("Changelog");
        if (SECOND_VERSION) {
          expect(text).toContain(SECOND_VERSION);
        }
        await page.click("#whats-new-toggle");
        expect(await modalText(page)).toContain("What's new in Vibeflow");
        guard.assertNoErrors();
      } finally {
        await context.close();
      }
    }

    // Step: closing marks the version seen — reload stays quiet.
    {
      const { context, page, guard } = await openBoard("0.0.1");
      try {
        await page.waitForSelector("#whats-new-modal");
        await page.click("#whats-new-close");
        await page.waitForSelector("#whats-new-modal", { state: "detached" });
        expect(await storedVersion(page)).toBe(TOP_VERSION);
        await page.reload();
        await page.waitForSelector("#kanban-board");
        await page.waitForTimeout(750);
        expect(await page.locator("#whats-new-modal").count()).toBe(0);
        guard.assertNoErrors();
      } finally {
        await context.close();
      }
    }

    // Step: header Changelog button opens the full changelog without an update.
    {
      const { context, page, guard } = await openBoard(null);
      try {
        await page.waitForSelector("#settings-modal", { timeout: 5_000 });
        await page.click("#settings-cancel");
        await page.waitForSelector("#settings-modal", { state: "detached" });
        await page.click("#changelog-btn");
        await page.waitForSelector("#whats-new-modal", { timeout: 5_000 });
        const text = await modalText(page);
        expect(text).toContain("Changelog");
        if (SECOND_VERSION) {
          expect(text).toContain(SECOND_VERSION);
        }
        guard.assertNoErrors();
      } finally {
        await context.close();
      }
    }
  }, 120_000);
});
