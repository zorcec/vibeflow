/**
 * Playwright e2e — feature `board-ui.attention-bell`:
 * a flagged task shows a breathing amber bell on the card title row and detail
 * header; clicking it opens Activity, and the reason comment keeps its amber
 * tint even when newer plain comments arrive.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { guardContext, type ErrorGuard } from "./error-guard.js";
import { createTask, writeTaskJson } from "../../src/core/tasks.js";

let BASE = "";

describe("needs-attention renders as a bell icon", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let guard: ErrorGuard;
  let tempDir: string;
  let instance: BootedBoard;
  let rootTaskId: string;
  let childTaskId: string;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "attention-bell-pw-"));
    const root = createTask(tempDir, {
      title: "Flagged root task",
      description: "seeded by board-ui.attention-bell.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    });
    const child = createTask(tempDir, {
      title: "Flagged child task",
      description: "flagged child for the row pin",
      selector: "/",
      type: "Task",
      status: "todo",
      links: [{ taskId: root.id, type: "parent" }],
    });
    rootTaskId = root.id;
    childTaskId = child.id;
    writeTaskJson(tempDir, { ...root, needsAttention: true });
    writeTaskJson(tempDir, { ...child, needsAttention: true });

    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    BASE = `http://localhost:${instance.port}`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
    });
    page = await context.newPage();
    guard = guardContext(context);

    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
    await page.waitForSelector(
      `article.task-card[data-task-id="${rootTaskId}"]`,
      { timeout: 15_000 },
    );
  }, 60_000);

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("shows the bell on the card and detail header, opens Activity on click, and pins the amber reason", async () => {
    // Step: the card title row renders the bell icon, not a pill.
    {
      const sel = `article.task-card[data-task-id="${rootTaskId}"] [data-attention-state="flagged"]`;
      await page.waitForSelector(sel, { state: "visible", timeout: 8_000 });
      const probe = await page.$eval(sel, (el) => ({
        label: el.getAttribute("aria-label"),
        role: el.getAttribute("role"),
        title: el.getAttribute("title") ?? "",
        text: (el.textContent ?? "").trim(),
        hasSvg: !!el.querySelector("svg"),
      }));
      expect(probe.label).toBe("Needs attention");
      expect(probe.role).toBe("img");
      expect(probe.title).toContain("activity feed");
      expect(probe.hasSvg).toBe(true);
      expect(probe.text).toBe("");
      const svgAnimation = await page.$eval(
        `${sel} svg`,
        (el) => getComputedStyle(el).animationName,
      );
      expect(svgAnimation).toContain("attention-breathe");
    }

    // Step: the detail header renders the bell icon when the flagged card is opened.
    {
      const panelOpen = page.waitForSelector("#detail-panel.open", {
        timeout: 8_000,
      });
      await page.click(
        `article.task-card[data-task-id="${rootTaskId}"] span[data-role="card-title"]`,
      );
      await panelOpen;
      const sel = `#dp-attention-row [data-attention-state="flagged"]`;
      await page.waitForSelector(sel, { state: "visible", timeout: 8_000 });
      const probe = await page.$eval(sel, (el) => ({
        text: (el.textContent ?? "").trim(),
        hasSvg: !!el.querySelector("svg"),
      }));
      expect(probe.hasSvg).toBe(true);
      expect(probe.text).toBe("");
      await page.click("#dp-close");
    }

    // Step: clicking the card bell opens the detail panel directly on Activity.
    {
      const panelOpen = page.waitForSelector("#detail-panel.open", {
        timeout: 8_000,
      });
      await page.click(
        `article.task-card[data-task-id="${rootTaskId}"] button[data-attention-press="true"]`,
      );
      await panelOpen;
      await page.waitForSelector("#dp-tab-activity.active", { timeout: 8_000 });
      await page.click("#dp-close");
    }

    // Step: the reason link pins the amber tint when newer plain comments arrive.
    {
      const reason = "THE REASON: awaiting design tokens for the empty state.";
      const linked = createTask(tempDir, {
        title: "Link-pinned task",
        description: "reason-link pin by board-ui.attention-bell.test.ts",
        selector: "/",
        type: "Task",
        status: "todo",
      });
      const reasonAt = new Date().toISOString();
      writeTaskJson(tempDir, {
        ...linked,
        needsAttention: true,
        attentionReasonId: "c-true-reason",
        comments: [
          {
            id: "c-true-reason",
            author: "agent",
            text: reason,
            createdAt: reasonAt,
          },
        ],
      });
      const after = (ms: number) =>
        new Date(new Date(reasonAt).getTime() + ms).toISOString();
      writeTaskJson(tempDir, {
        ...linked,
        needsAttention: true,
        attentionReasonId: "c-true-reason",
        comments: [
          {
            id: "c-true-reason",
            author: "agent",
            text: reason,
            createdAt: reasonAt,
          },
          {
            id: "c-plain-after-1",
            author: "agent",
            text: "A newer plain follow-up, not the reason.",
            createdAt: after(60_000),
          },
          {
            id: "c-plain-after-2",
            author: "agent",
            text: "An even newer plain follow-up, not the reason.",
            createdAt: after(120_000),
          },
        ],
      });
      const cardSel = `article.task-card[data-task-id="${linked.id}"]`;
      await page.waitForSelector(cardSel, { timeout: 15_000 });
      const panelOpen = page.waitForSelector("#detail-panel.open", {
        timeout: 8_000,
      });
      await page.click(`${cardSel} button[data-attention-press="true"]`);
      await panelOpen;
      await page.waitForSelector("#dp-tab-activity.active", { timeout: 8_000 });

      const reasonSel = `#detail-panel [data-attention="reason"]`;
      await page.waitForSelector(reasonSel, { state: "visible", timeout: 15_000 });
      expect(
        await page.locator(`#detail-panel [data-attention="reason"]`).count(),
      ).toBe(1);
      expect(
        await page.$eval(reasonSel, (el) => el.getAttribute("data-comment-id")),
      ).toBe("c-true-reason");
      for (const plainId of ["c-plain-after-1", "c-plain-after-2"]) {
        const plainSel = `#detail-panel [data-comment-id="${plainId}"]`;
        await page.waitForSelector(plainSel, { state: "visible", timeout: 15_000 });
        expect(
          await page.$eval(plainSel, (el) =>
            el.getAttribute("data-attention"),
          ),
        ).toBeNull();
      }
      await page.click("#dp-close");
    }
  }, 90_000);
});
