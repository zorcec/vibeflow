/**
 * Playwright e2e tests for the Kanban board (React version).
 *
 * Covers:
 *  - "+" button per column opens the detail panel with pre-filled status
 *  - Adding tasks via the panel creates them with the correct status
 *  - Task detail panel shows source info (file/line/col/component) when present
 *  - Comment auto-scroll and auto-submit on Save
 *  - Modal interactions (FilePreviewModal, SettingsModal) do not close the task detail panel
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page, Request } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "../../src/server/server.js";
import type { ServeInstance } from "../../src/server/server.js";
import { getFreePort } from "../ports.js";
import { CONTENT_WAIT_MS } from "./waits.js";
import { guardContext, guardPage, type ErrorGuard } from "./error-guard";
import {
  closePanelIfOpen,
  focusDescriptionEditor,
  openActivityTab,
  openAddTask,
  openFilesTab,
  openTaskByTitle,
  waitForTaskOnBoard,
} from "./kanban-helpers";

/**
 * Ports are NOT hardcoded: `getFreePort()` probes and releases, so a fixed
 * 3897/3898 can still be taken — by a sibling spec's retry, or by a leftover
 * process from a previous run — and the whole file then dies in `beforeAll`
 * with `EADDRINUSE`. Assigned in `beforeAll` and read by the tests afterwards,
 * so every BASE/API/url below stays a runtime value.
 */
let PORT = 0;
let BASE = "";
let API = "";


/**
 * Drag a card from the todo lane into another lane with the REAL pointer.
 *
 * Not `dragTo`: the board is a nowrap strip (owner reversal of s5dfufqs), so
 * at a laptop viewport the target lane starts beyond the right edge. A drop
 * outside the visible area is never delivered — the browser sends `dragend`,
 * not `drop` — and `dragTo` scrolls the TARGET into view, which scrolls the
 * SOURCE out, so nothing is ever dropped. A user scrolls while holding the
 * card; this does the same, then releases over the destination lane.
 */
async function dragCardToLane(
  page: import("@playwright/test").Page,
  taskId: string,
  laneId: string,
): Promise<boolean> {
  // WIDEN the viewport for the drag instead of scrolling mid-gesture.
  //
  // The board is a nowrap strip (owner reversal of s5dfufqs): five 320px lanes
  // are 1704px, so at this file's 1440px viewport the destination lane starts
  // beyond the right edge. A drop outside the visible area is never delivered
  // (the browser sends `dragend`, not `drop`) and `dragTo` scrolls the TARGET
  // into view, which scrolls the SOURCE out — the drop silently does nothing.
  // Holding the card and scrolling by hand is a real user path but inherently
  // racy in a synthetic pointer; 1800px makes the whole strip visible so the
  // guard tests the DROP, which is what it is about. The scroll behaviour has
  // its own guards (ui layout-contract pins + the stage browser contract).
  const original = page.viewportSize();
  await page.setViewportSize({ width: 1800, height: 900 });
  try {
    let patched = false;
    const onResponse = (res: import("@playwright/test").Response) => {
      if (res.request().method() === "PATCH" && res.url().includes(taskId)) {
        patched = res.status() < 400;
      }
    };
    page.on("response", onResponse);
    const card = page
      .locator(`[data-column-id="todo"] [data-task-id="${taskId}"]`)
      .first();
    const column = page.locator(`[data-column-id="${laneId}"] .column-scroll`);
    await card.dragTo(column);
    for (let i = 0; i < 20 && !patched; i++) {
      await page.waitForTimeout(100);
    }
    page.off("response", onResponse);
    return patched;
  } finally {
    if (original) await page.setViewportSize(original);
  }
}

describe("Kanban board", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "proto-kanban-pw-"));

    // Serve with no HTML file — API-only mode, kanban route registered.
    // Bounded retry on EADDRINUSE: `getFreePort()`'s probe-then-bind window is
    // real under the 4-8 fork pool, so a fresh port is asked for on collision
    // instead of failing the file. Mirrors the boot in
    // verify-page-wide.test.ts. A failed `serve()` opened nothing, but a
    // success on a later attempt is tracked so every opened instance is
    // closed by `afterAll` rather than only the last one.
    const opened: ServeInstance[] = [];
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        PORT = await getFreePort();
        const booted = await serve(undefined, {
          port: PORT,
          open: false,
          projectDir: tempDir,
        });
        opened.push(booted);
        instance = booted;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!instance) {
      await Promise.all(opened.map((i) => i.close()));
      throw lastErr;
    }
    BASE = `http://localhost:${PORT}`;
    API = `${BASE}/api/tasks`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      // The board now follows the system preference when no theme is stored, so
      // pin the dark scheme for the colour-sensitive assertions in this file.
      colorScheme: "dark",
    });
    // First-run tour: a board with zero tasks auto-opens the settings modal
    // (owner feature, covered by the e2e/Playwright suites). This file creates its tasks AFTER the page
    // has loaded, so the board it sees is empty and the modal opens on top of
    // everything — a full-viewport backdrop that silently swallowed clicks
    // (measured: `elementFromPoint` at the Activity tab returned
    // `div.modal-backdrop`, so `page.click("#dp-tab-activity")` never became
    // actionable and the spec timed out). Seed the flag so this file tests the
    // board, not the tour.
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem("vibeflow.kanban.onboarded", "1");
      } catch {
        /* storage unavailable: the tour will open and the specs below will say so */
      }
    });
    page = await context.newPage();
    // Allow-list entries are NAMED MAPS with a reason, never blanket ignores.
    // (Ticket 17d42681's temporary `removedFileImage404` entry lived here
    // while the removed file's image was still requested; it was deleted
    // with the fix — a pinned allowance left behind after a fix is the same
    // lie as an expected-failure pin.)
    guard = guardContext(context);

    await page.goto(`${BASE}/kanban`);
    await page.waitForSelector("#kanban-board");
  });

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("mobile kanban reflows controls and keeps task actions reachable at phone widths", async () => {
    const response = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Mobile layout task",
        description: "Check editing and status actions on mobile",
        selector: "/",
        status: "todo",
      }),
    });
    const result = (await response.json()) as { success: boolean; task?: { id: string } };
    expect(result.success).toBe(true);
    const taskId = result.task?.id;
    expect(taskId).toBeTruthy();

    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.reload();
      // MOBILE-KANBAN M1 (ticket k2x2agpos66jpsggi1owj1er): at <=767px the
      // phone renders the BOARD — one lane at a time, list/compact gone —
      // with the lane pills in the sticky header as the primary toggle.
      await page.waitForSelector("#kanban-board");
      expect(await page.locator("#kanban-board .board-column").count()).toBe(1);
      const pills = page.locator(
        "header.kb-header #kb-lane-pills .kb-lane-pill",
      );
      expect(await pills.count()).toBe(5);
      // Default mounted lane is the first visible one (Backlog); tapping a
      // pill swaps which single lane is mounted. The task starts in Todo
      // and pass 1 moves it to Review, so pass 2 must mount Review.
      const taskLane = width === 360 ? "Todo" : "Review";
      await pills.filter({ hasText: taskLane }).click();
      await page.waitForSelector(
        `#kanban-board .board-column[data-column-id="${taskLane.toLowerCase()}"]`,
      );
      const pageWidth = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      expect(pageWidth.document).toBeLessThanOrEqual(pageWidth.viewport);
      expect(await page.locator("#global-search").isVisible()).toBe(true);
      expect(await page.getByRole("button", { name: "Open board menu" }).isVisible()).toBe(true);
      await page.getByRole("button", { name: "Open board menu" }).click();
      expect(await page.locator("#btn-settings").isVisible()).toBe(true);
      await page.getByRole("button", { name: "Open board menu" }).click();

      // Non-drag status move on a phone: the detail panel's status buttons
      // (the list row's `select` left with the list view at <=767px). The
      // old list-row wait also covered the task fetch — wait for the card
      // itself before clicking it (case-insensitive: pass 2 retitles the
      // task to "Edited mobile layout task").
      await page.waitForFunction((t) => {
        const needle = t.toLowerCase();
        return [...document.querySelectorAll("#kanban-board article.task-card")].some(
          (c) => (c.textContent ?? "").toLowerCase().includes(needle),
        );
      }, "Mobile layout task");
      await openTaskByTitle(page, "Mobile layout task");
      await page.click('#detail-panel .dp-status-btn[data-status="review"]');
      await page.waitForFunction(async (id) => {
        const response = await fetch(`/api/tasks/${id}`);
        const value = await response.json();
        return value.task?.status === "review";
      }, taskId);
      const title = page.locator("#dp-title");
      await title.fill("Edited mobile layout task");
      await title.press("Tab");
      await page.waitForFunction(async (id) => {
        const response = await fetch(`/api/tasks/${id}`);
        const value = await response.json();
        return value.task?.title === "Edited mobile layout task";
      }, taskId);
      const panelWidth = await page.locator("#detail-panel-container").evaluate((element) => element.getBoundingClientRect().width);
      expect(panelWidth).toBeLessThanOrEqual(width);
      await closePanelIfOpen(page);
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    const desktop = await page.evaluate(() => ({
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(desktop.document).toBeLessThanOrEqual(desktop.viewport);
    expect(await page.isVisible("#header-shortcuts-hint")).toBe(true);
    expect(await page.isVisible("#btn-settings")).toBe(true);
  });

  // ── Basic kanban renders ───────────────────────────────────────────────────
  it("renders the kanban board with column headers", async () => {
    const hasBoard = await page.isVisible("#kanban-board");
    expect(hasBoard).toBe(true);
  });

  it("renders 5 columns (backlog, todo, in-progress, review, done)", async () => {
    await page.waitForFunction(
      () => {
        return document.querySelectorAll("[data-column-id]").length >= 5;
      },
      { timeout: 5_000 },
    );

    const colCount = await page.evaluate(
      () => document.querySelectorAll("[data-column-id]").length,
    );
    expect(colCount).toBe(5);
  });

  it("shows a placeholder in each empty column, but not a populated column", async () => {
    // Earlier tests share this board and may have added tasks. Wait for every
    // lane to finish loading, then check the actual empty/populated contract.
    await page.waitForFunction(
      () => {
        const columns = [...document.querySelectorAll("[data-column-id]")];
        return columns.length === 5 && columns.every((column) => {
          const scroll = column.querySelector(".column-scroll");
          return scroll && (
            scroll.querySelector("article.task-card") ||
            [...scroll.children].some((child) => /^No tasks in /i.test(child.textContent?.trim() ?? ""))
          );
        });
      },
      undefined,
      { timeout: 5_000 },
    );

    const lanes = await page.evaluate(() =>
      [...document.querySelectorAll("[data-column-id]")].map((column) => {
        const scroll = column.querySelector(".column-scroll")!;
        return {
          hasTask: !!scroll.querySelector("article.task-card"),
          hasPlaceholder: [...scroll.children].some((child) =>
            /^No tasks in /i.test(child.textContent?.trim() ?? ""),
          ),
        };
      }),
    );
    expect(lanes).toHaveLength(5);
    expect(lanes.some((lane) => !lane.hasTask)).toBe(true);
    for (const lane of lanes) {
      expect(lane.hasPlaceholder).toBe(!lane.hasTask);
    }
  });

  it("shows a visible keyboard shortcuts hint in the header", async () => {
    const hintVisible = await page.isVisible("#header-shortcuts-hint");
    expect(hintVisible).toBe(true);
  });

  // ── Header component regression tests ─────────────────────────────────────
  it("header renders project name, search input, and settings button", async () => {
    // Project name
    const projectName = await page.textContent("#header-project-name");
    expect(projectName).toBeTruthy();
    expect(projectName!.length).toBeGreaterThan(0);

    // Global search input
    const searchInput = await page.locator("#global-search").count();
    expect(searchInput).toBe(1);
    const searchPlaceholder = await page.getAttribute(
      "#global-search",
      "placeholder",
    );
    expect(searchPlaceholder).toBeTruthy();

    // Settings button
    const settingsBtn = await page.locator("#btn-settings").count();
    expect(settingsBtn).toBe(1);

    // Shortcuts hint button
    const shortcutsBtn = await page.locator("#header-shortcuts-hint").count();
    expect(shortcutsBtn).toBe(1);
  });

  it("header search input accepts text and clear button appears", async () => {
    // Search input should be empty initially
    const initialValue = await page.inputValue("#global-search");
    expect(initialValue).toBe("");

    // Type into search
    await page.fill("#global-search", "test search");
    const typedValue = await page.inputValue("#global-search");
    expect(typedValue).toBe("test search");

    // Clear button should appear when there is content
    const clearBtn = await page.locator("#global-search-clear").count();
    expect(clearBtn).toBe(1);

    // Click clear button
    await page.click("#global-search-clear");
    const clearedValue = await page.inputValue("#global-search");
    expect(clearedValue).toBe("");

    // Clear button should disappear
    const clearBtnAfter = await page.locator("#global-search-clear").count();
    expect(clearBtnAfter).toBe(0);
  });

  it("header layout: project name is left-aligned, search is centered, actions are right-aligned", async () => {
    const layout = await page.evaluate(() => {
      const header = document.querySelector("header") as HTMLElement | null;
      if (!header) return null;
      const rect = header.getBoundingClientRect();

      const projectName = document.getElementById(
        "header-project-name",
      ) as HTMLElement | null;
      const searchInput = document.getElementById(
        "global-search",
      ) as HTMLElement | null;
      const settingsBtn = document.getElementById(
        "btn-settings",
      ) as HTMLElement | null;

      if (!projectName || !searchInput || !settingsBtn) return null;

      const projectRect = projectName.getBoundingClientRect();
      const searchRect = searchInput.getBoundingClientRect();
      const settingsRect = settingsBtn.getBoundingClientRect();

      return {
        projectLeft: projectRect.left,
        searchCenter: searchRect.left + searchRect.width / 2,
        headerCenter: rect.width / 2,
        settingsRight: settingsRect.right,
        headerWidth: rect.width,
      };
    });

    expect(layout).not.toBeNull();
    // Project name should be on the left side (within first 40% of header)
    expect(
      (layout?.projectLeft ?? 999) < (layout?.headerWidth ?? 100) * 0.4,
    ).toBe(true);
    // Search should be roughly centered (within 20% of center)
    const centerDiff = Math.abs(
      (layout?.searchCenter ?? 0) - (layout?.headerCenter ?? 0),
    );
    expect(centerDiff < (layout?.headerWidth ?? 100) * 0.3).toBe(true);
    // Settings should be on the right side (within last 20% of header)
    expect(
      (layout?.settingsRight ?? 0) > (layout?.headerWidth ?? 100) * 0.8,
    ).toBe(true);
  });

  // ── "+" button per column ─────────────────────────────────────────────────
  it("each column has a '+' add button in the header", async () => {
    const addBtnCount = await page.evaluate(
      () =>
        document.querySelectorAll("[data-column-id] button[title^='Add task']")
          .length,
    );
    expect(addBtnCount).toBe(5);
  });

  it("[kanban-board.add-card-from-column] clicking '+' on the Todo column opens the detail panel with status 'To Do'", async () => {
    await openAddTask(page, "todo");

    // Detail panel opens
    await page.waitForSelector("#detail-panel.open");

    // Status button for 'todo' should be active
    const activeTodoExists = await page.isVisible(".dp-status-btn.active-todo");
    expect(activeTodoExists).toBe(true);
  });

  it("new-task panel autofocuses the title input (2abcec19)", async () => {
    await closePanelIfOpen(page);
    await openAddTask(page, "todo");
    // Focus must land in the title input on its own — no extra click.
    await page.waitForFunction(
      () => document.activeElement?.id === "dp-title",
      { timeout: 5_000 },
    );
    // Typing starts the task name immediately.
    await page.keyboard.type("Focused title probe");
    expect(await page.inputValue("#dp-title")).toContain(
      "Focused title probe",
    );
    await page.click("#dp-cancel");
  });

  it("existing-task panel does not steal focus from an in-panel control", async () => {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Focus existing task",
        description: "focus probe",
        selector: "/",
        status: "todo",
      }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);
    const taskId = data.task?.id;
    expect(taskId).toBeTruthy();
    await waitForTaskOnBoard(page, taskId!);

    await closePanelIfOpen(page);
    await openTaskByTitle(page, "Focus existing task");
    await page.waitForSelector("#dp-title");
    // Owner moves into the priority select, then a live update re-renders
    // the panel underneath (another actor patches the task). Focus must
    // stay where the owner put it — nothing yanks it back to the title.
    await page.click("#dp-priority");
    expect(
      await page.evaluate(() => document.activeElement?.id),
    ).toBe("dp-priority");
    await fetch(`${API}/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: "focus probe (updated)" }),
    });
    await page.waitForTimeout(800);
    expect(
      await page.evaluate(() => document.activeElement?.id),
    ).toBe("dp-priority");
    expect(await page.inputValue("#dp-title")).toBe("Focus existing task");
    await closePanelIfOpen(page);
  });

  it("typing a title and pressing Add Task creates a task with pre-filled status", async () => {
    await closePanelIfOpen(page);
    await openAddTask(page, "todo");
    await page.fill("#dp-title", "Test kanban add task");
    await focusDescriptionEditor(page);
    await page.fill("#dp-desc", "Created via + button");
    await page.click("#dp-save");

    // Panel closes
    await page.waitForFunction(
      () =>
        !document.getElementById("detail-panel")?.classList.contains("open"),
      { timeout: 5_000 },
    );

    // Wait for board to re-render with the new task
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("#kanban-board article.task-card")].some(
          (c) => c.textContent?.includes("Test kanban add task"),
        ),
      { timeout: 8_000 },
    );

    // Verify the task landed in the "todo" column
    const inTodo = await page.evaluate(() => {
      return [
        ...document.querySelectorAll(
          "[data-column-id='todo'] article.task-card",
        ),
      ].some((c) => c.textContent?.includes("Test kanban add task"));
    });
    expect(inTodo).toBe(true);
  });

  it("changes task status from the detail panel", async () => {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Inline status cycle task",
        description: "cycle",
        selector: "/",
        status: "todo",
      }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);
    const taskId = data.task?.id;
    expect(taskId).toBeTruthy();

    await waitForTaskOnBoard(page, taskId);

    await openTaskByTitle(page, "Inline status cycle task");
    await page.click(".dp-status-btn[data-status='in-progress']");
    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id='in-progress'] [data-task-id="${id}"]`,
        ),
      taskId,
      { timeout: 8_000 },
    );
  });

  it("cancel button closes the detail panel without creating a task", async () => {
    // Open panel on Backlog column
    await closePanelIfOpen(page);
    await openAddTask(page, "backlog");

    await page.fill("#dp-title", "This should not be saved");
    await page.click("#dp-cancel");

    await page.waitForFunction(
      () =>
        !document.getElementById("detail-panel")?.classList.contains("open"),
    );

    // The task should NOT appear — allow any pending network requests to settle
    await page
      .waitForLoadState("networkidle", { timeout: 2_000 })
      .catch(() => {});
    const hasCancelledTask = await page.evaluate(() =>
      [...document.querySelectorAll("#kanban-board article.task-card")].some(
        (c) => c.textContent?.includes("This should not be saved"),
      ),
    );
    expect(hasCancelledTask).toBe(false);
  });

  it("Enter key saves the add-task form", async () => {
    // Open In Progress column
    await closePanelIfOpen(page);
    await openAddTask(page, "in-progress");
    // Wait for the status to be correctly set to 'in-progress' before saving
    await page.waitForSelector(".dp-status-btn.active-in-progress", {
      timeout: 3_000,
    });

    await page.fill("#dp-title", "Enter key task");
    await page.keyboard.press("Enter");

    await page.waitForFunction(
      () =>
        !document.getElementById("detail-panel")?.classList.contains("open"),
      { timeout: 5_000 },
    );
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("#kanban-board article.task-card")].some(
          (c) => c.textContent?.includes("Enter key task"),
        ),
      { timeout: 8_000 },
    );

    const inInProgress = await page.evaluate(() => {
      return [
        ...document.querySelectorAll(
          "[data-column-id='in-progress'] article.task-card",
        ),
      ].some((c) => c.textContent?.includes("Enter key task"));
    });
    expect(inInProgress).toBe(true);
  });

  // ── Task detail panel shows source info ───────────────────────────────────
  it("[task-panel.where-the-task-was-flagged] task detail panel shows file/line/col/component when task has source info", async () => {
    // Create a task via API that has source metadata
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Task with source info",
        description: "Test",
        selector: "#submit-btn",
        file: "/src/components/SubmitButton.tsx",
        line: 42,
        col: 7,
        component: "SubmitButton",
      }),
    });
    const data = (await res.json()) as { success: boolean };
    expect(data.success).toBe(true);

    // The board should have the task via WebSocket live update
    await waitForTaskOnBoard(page, "Task with source info");

    // Click the task card to open the detail panel
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Task with source info")) as
        | HTMLElement
        | undefined;
      card?.click();
    });

    await page.waitForSelector("#detail-panel.open", { timeout: 5_000 });

    // Source row should contain file path + line and component chip text
    const rowText = await page.evaluate(() => {
      const row = document.getElementById("dp-meta-row");
      return row?.textContent ?? "";
    });
    expect(rowText).toContain("SubmitButton.tsx");
    expect(rowText).toContain("42");
    expect(rowText).toContain("SubmitButton");
  });

  it("[task-panel.where-the-task-was-flagged] task detail panel hides source section when task has no source info", async () => {
    // Create a plain task with no source fields
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Task without source",
        description: "No source",
        selector: "/",
      }),
    });
    const data = (await res.json()) as { success: boolean };
    expect(data.success).toBe(true);

    await waitForTaskOnBoard(page, "Task without source");

    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Task without source")) as
        | HTMLElement
        | undefined;
      card?.click();
    });

    await page.waitForSelector("#detail-panel.open", { timeout: 5_000 });

    // No source pill should be rendered
    const pillCount = await page.evaluate(
      () => document.querySelectorAll("#dp-meta-row .dp-source-pill").length,
    );
    expect(pillCount).toBe(0);
  });

  // ── Details-pane divider ownership (tickets 796f13e5, 6aa28fd6) ───────────
  // Geometry since 6aa28fd6: tiles → relations container → chip-row wrapper
  // (very bottom). The tiles→relations boundary is owned by
  // .relations-section's top divider (always rendered); the
  // relations→chip-row boundary is owned by the chip-row wrapper's top
  // divider (rendered only when the chip row has content — the wrapper
  // carries its divider with it wherever it sits). 796f13e5 round 1
  // ("too much") was an empty wrapper sandwiching TWO rules around
  // nothing; round 2 ("missing") was the wrapper's rule deleted outright,
  // leaving ZERO rules at its boundary. Both directions must fail: a
  // doubled rule AND a missing rule each fail.
  async function paneBoundaryRules(p: Page): Promise<{
    chipItems: number;
    wrapperTopWidth: number;
    relationsTopWidth: number;
    zoneRules: number[];
    wrapperIsLast: boolean;
    wrapperTop: number;
    relationsTop: number;
  }> {
    // Measure a SETTLED pane, never the first frame (ticket o870o58w).
    //
    // `openDetailsForTitle` only waits for the relations header, which React
    // renders before the tiles block and the chip-row wrapper exist. The
    // measurement used to run immediately after it, so under the gate's
    // parallel load it sometimes read a half-rendered pane: `chipItems` 0, a
    // 0px border for a rule that was styled a frame later, or a wrapper the
    // pane had not appended yet — and the failing ASSERTION differed from run
    // to run (the signature of a mid-render measurement, not of a broken
    // layout). Waiting for the structural precondition first costs a frame in
    // a healthy render and cannot hide a layout bug: every expectation below
    // is still evaluated on the same measurement and still fails on a doubled,
    // missing or mis-ordered rule.
    await p.waitForFunction(
      () => {
        const pane = document.getElementById("dp-details-pane");
        if (!pane) return false;
        const relations = pane.querySelector(".relations-section");
        // The tiles block is the pane's first child. NOTE: `#dp-meta-row` is
        // deliberately NOT required — an EMPTY chip row renders no wrapper
        // (its own spec asserts exactly that), so requiring it would hang the
        // empty case. The with-content case needs it, and its own assertion
        // (`chipItems > 0`) says so.
        const tiles = pane.children[0];
        return (
          !!relations &&
          !!tiles &&
          typeof document.fonts?.status === "string" &&
          document.fonts.status === "loaded"
        );
      },
      undefined,
      { timeout: CONTENT_WAIT_MS },
    );
    return p.evaluate(() => {
      const num = (v: string) => {
        const n = parseFloat(v);
        return Number.isFinite(n) ? n : 0;
      };
      const none = {
        chipItems: -1,
        wrapperTopWidth: 0,
        relationsTopWidth: 0,
        zoneRules: [],
        wrapperIsLast: false,
        wrapperTop: NaN,
        relationsTop: NaN,
      };
      const pane = document.getElementById("dp-details-pane");
      if (!pane) return none;
      const metaRow = document.getElementById("dp-meta-row");
      const chipItems = metaRow ? metaRow.childElementCount : 0;
      // The chip-row wrapper is the pane's LAST child when it renders (it
      // sits at the very bottom); the relations container precedes it (or
      // is the last child when the wrapper does not render).
      const kids = [...pane.children] as HTMLElement[];
      const wrapper =
        metaRow?.parentElement instanceof HTMLElement
          ? metaRow.parentElement
          : null;
      const wrapperTopWidth = wrapper
        ? num(getComputedStyle(wrapper).borderTopWidth)
        : 0;
      const relations = pane.querySelector(
        ".relations-section",
      ) as HTMLElement | null;
      const relationsTopWidth = relations
        ? num(getComputedStyle(relations).borderTopWidth)
        : 0;
      const wrapperRect = wrapper?.getBoundingClientRect();
      const relationsRect = relations?.getBoundingClientRect();
      const wrapperIsLast = wrapper
        ? pane.lastElementChild === wrapper
        : false;
      const wrapperTop = wrapperRect?.top ?? NaN;
      const relationsTop = relationsRect?.top ?? NaN;
      // Boundary zone: below the meta-tiles block, down through the bottom
      // of the chip-row wrapper when present (else the relations block).
      // Tile value underlines live above it; nothing owned lives below it.
      const tilesBottom = kids[0]?.getBoundingClientRect().bottom ?? NaN;
      const zoneBottom = wrapperRect
        ? wrapperRect.bottom
        : (relationsRect?.bottom ?? NaN);
      const zoneRules: number[] = [];
      if (relations && relationsRect) {
        if (
          relationsTopWidth >= 1 &&
          relationsRect.top > tilesBottom + 0.5 &&
          relationsRect.top <= zoneBottom
        )
          zoneRules.push(relationsRect.top);
      }
      if (wrapper && wrapperRect) {
        if (
          wrapperTopWidth >= 1 &&
          wrapperRect.top > tilesBottom + 0.5 &&
          wrapperRect.top <= zoneBottom
        )
          zoneRules.push(wrapperRect.top);
      }
      zoneRules.sort((a, b) => a - b);
      return {
        chipItems,
        wrapperTopWidth,
        relationsTopWidth,
        zoneRules,
        wrapperIsLast,
        wrapperTop,
        relationsTop,
      };
    });
  }

  async function openDetailsForTitle(title: string) {
    await openTaskByTitle(page, title);
    await page.click("#dp-tab-details");
    await page.waitForSelector("#dp-details-pane:not([style*='none'])");
    await page.waitForSelector(
      "#dp-details-pane .relations-area-header",
      { timeout: 5_000 },
    );
  }

  it("796f13e5/6aa28fd6: chip row with content sits at the very bottom, exactly one rule per boundary", async () => {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Delim chips task",
        description: "has source pills, no relations",
        selector: "#dp-details-pane > div:nth-child(2)",
        cssSelector: "#dp-details-pane > div:nth-child(2)",
        url: "/kanban",
      }),
    });
    expect(((await res.json()) as { success: boolean }).success).toBe(true);
    await waitForTaskOnBoard(page, "Delim chips task");
    await openDetailsForTitle("Delim chips task");

    const rules = await paneBoundaryRules(page);
    // Chip row rendered with pills…
    expect(rules.chipItems).toBeGreaterThan(0);
    // …its own top divider present (round-2 "missing" fails here)…
    expect(rules.wrapperTopWidth).toBeGreaterThanOrEqual(1);
    // …and the relations section keeps its divider (missing fails here)…
    expect(rules.relationsTopWidth).toBeGreaterThanOrEqual(1);
    // …with no second rule at either boundary (round-1 doubling fails here)…
    expect(rules.zoneRules.length).toBe(2);
    // …one rule at each owned boundary, in pane order…
    expect(rules.zoneRules[0]).toBeCloseTo(rules.relationsTop, 1);
    expect(rules.zoneRules[1]).toBeCloseTo(rules.wrapperTop, 1);
    // …and the chip row is BELOW relations, last in the pane (the move
    // itself — fails if the wrapper is ever stacked above relations again).
    expect(rules.wrapperTop).toBeGreaterThan(rules.relationsTop);
    expect(rules.wrapperIsLast).toBe(true);
    await closePanelIfOpen(page);
    // Budget, not assertion (ticket o870o58w): the four waits above
    // (create → on board → open → settled pane) each cost real time on a
    // gate-loaded box, and this spec's 15 s default was fully spent before
    // the assertions ran. The expectations themselves are unchanged.
  }, 60_000);

  it("796f13e5/6aa28fd6: empty chip row draws exactly one rule, never two or zero", async () => {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Delim minimal task",
        description: "no source, no relations",
        selector: "/",
      }),
    });
    expect(((await res.json()) as { success: boolean }).success).toBe(true);
    await waitForTaskOnBoard(page, "Delim minimal task");
    await openDetailsForTitle("Delim minimal task");

    const rules = await paneBoundaryRules(page);
    // No chip content: the wrapper must not render at all…
    expect(rules.chipItems).toBe(0);
    expect(rules.wrapperTopWidth).toBe(0);
    // …and the single tiles→relations boundary draws exactly one rule:
    // zero fails (missing), two fails (sandwich around nothing).
    expect(rules.relationsTopWidth).toBeGreaterThanOrEqual(1);
    expect(rules.zoneRules.length).toBe(1);
    await closePanelIfOpen(page);
    // Same budget as its twin above (ticket o870o58w).
  }, 60_000);

  it("keeps card icon controls right-aligned via flex spacer", async () => {
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Right aligned controls task",
        description: "Check control alignment",
        selector: "/",
      }),
    });
    const created = (await createRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(created.success).toBe(true);

    await fetch(`${API}/${created.task?.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author: "user", text: "comment" }),
    });

    await waitForTaskOnBoard(page, "Right aligned controls task");

    const layout = await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Right aligned controls task")) as
        | HTMLElement
        | undefined;
      if (!card) return null;
      // Bottom row: flex div containing icon buttons and a flex spacer.
      const rows = [
        ...card.querySelectorAll("div.flex.items-center"),
      ] as HTMLElement[];
      const bottomRow =
        rows
          .reverse()
          .find((row) => row.querySelectorAll("button").length > 0) ?? null;
      if (!bottomRow) return null;
      // Has a flex:1 spacer that pushes buttons to the right
      const spacer = bottomRow.querySelector(
        "div[style*='flex: 1'], div[style*='flex:1']",
      );
      return {
        hasIcons: bottomRow.querySelectorAll("button").length > 0,
        hasSpacer: spacer != null,
      };
    });

    expect(layout).not.toBeNull();
    expect(layout?.hasIcons).toBe(true);
    expect(layout?.hasSpacer).toBe(true);
  });

  it("opens the compact type picker next to title and stores selected type on add", async () => {
    // Close detail panel if still open from previous test
    await page.keyboard.press("Escape");
    await page
      .waitForFunction(() => !document.querySelector("#detail-panel.open"), {
        timeout: 2_000,
      })
      .catch(() => {});

    await openAddTask(page, "todo");

    const typeTriggerText = await page.textContent("#dp-type-picker > button");
    expect(typeTriggerText).toContain("Task");

    await page.click("#dp-type-picker > button");
    // The menu portals to document.body (c94cde70) so it escapes the title
    // field's overflow clip — its options are no longer under #dp-type-picker.
    await page.locator('[data-role="type-picker-menu"] button', { hasText: "Bug" }).click();
    await page.fill("#dp-title", "Compact type picker task");
    await focusDescriptionEditor(page);
    await page.fill("#dp-desc", "Type should be persisted as Bug");
    await page.click("#dp-save");

    await page.waitForFunction(
      () =>
        !document.getElementById("detail-panel")?.classList.contains("open"),
    );
    const created = await page.evaluate(async (api) => {
      const res = await fetch(api);
      const data = (await res.json()) as {
        tasks?: Array<{ title: string; type?: string }>;
      };
      return (
        (data.tasks || []).find(
          (t) => t.title === "Compact type picker task",
        ) || null
      );
    }, API);
    expect(created).not.toBeNull();
    expect(created?.type).toBe("Bug");
  });

  it("type picker menu opens visibly outside the clipped title field (c94cde70)", async () => {
    // REGRESSION (c94cde70): the menu mounted INSIDE .dp-title-field, which
    // owns `overflow: hidden` for the approved single-field look — so it
    // opened fully clipped and the user saw nothing happen. The previous
    // test still passed because Playwright scrolled the hidden box and
    // resolved the trigger without ever proving an option was VISIBLE.
    // This test asserts real visibility/geometry: the option must be in
    // the viewport, unclipped by any ancestor's overflow, and the actual
    // hit target at its centre — mere attachment is not enough.
    await page.keyboard.press("Escape");
    await page
      .waitForFunction(() => !document.querySelector("#detail-panel.open"), {
        timeout: 2_000,
      })
      .catch(() => {});

    await openAddTask(page, "todo");
    await page.click("#dp-type-picker > button");

    const menu = page.locator('[data-role="type-picker-menu"]');
    await menu.waitFor({ state: "attached" });

    const geometry = await page.evaluate(() => {
      const option = [...document.querySelectorAll('[data-role="type-picker-menu"] button')].find(
        (b) => (b.textContent ?? "").includes("Bug"),
      ) as HTMLElement | undefined;
      if (!option) return { found: false as const };
      const rect = option.getBoundingClientRect();
      // Walk every ancestor: an overflow corner that cuts the option rect
      // is exactly the shipped bug (menu clipped by .dp-title-field).
      const clips: string[] = [];
      let el: HTMLElement | null = option;
      while (el) {
        const cs = getComputedStyle(el);
        if (/(hidden|scroll|auto)/.test(cs.overflowX) || /(hidden|scroll|auto)/.test(cs.overflowY)) {
          const r = el.getBoundingClientRect();
          const inside =
            rect.left >= r.left &&
            rect.right <= r.right &&
            rect.top >= r.top &&
            rect.bottom <= r.bottom;
          if (!inside) clips.push(`${el.tagName}.${el.className} overflow=${cs.overflow}`);
        }
        el = el.parentElement;
      }
      // Hit test: what would a real click land on at the option's centre?
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      return {
        found: true as const,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        inViewport:
          rect.width > 0 &&
          rect.height > 0 &&
          rect.left >= 0 &&
          rect.top >= 0 &&
          rect.right <= window.innerWidth &&
          rect.bottom <= window.innerHeight,
        portalledOutsideTitleField: option.closest(".dp-title-field") === null,
        clips,
        hitIsOption: !!hit && (hit === option || option.contains(hit)),
      };
    });
    expect(geometry.found).toBe(true);
    if (geometry.found) {
      expect(geometry.inViewport).toBe(true);
      expect(geometry.portalledOutsideTitleField).toBe(true);
      expect(geometry.clips).toEqual([]);
      expect(geometry.hitIsOption).toBe(true);
    }

    // Keyboard: Enter opens, Escape closes, and the trigger reflects state.
    // (State is read via evaluate — plain DOM reads, no actionability waits.)
    const ariaExpanded = () =>
      page.evaluate(
        () => document.querySelector("#dp-type-picker > button")?.getAttribute("aria-expanded"),
      );
    const triggerText = () =>
      page.evaluate(() => document.querySelector("#dp-type-picker")?.textContent ?? "");
    const panelOpen = () =>
      page.evaluate(() => !!document.querySelector("#detail-panel.open"));
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    expect(await ariaExpanded()).toBe("false");
    expect(await panelOpen()).toBe(true);
    await page.locator("#dp-type-picker > button").focus();
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "attached" });
    expect(await ariaExpanded()).toBe("true");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    expect(await panelOpen()).toBe(true);

    // Clicking outside the menu (but inside the panel, so the panel itself
    // stays open) closes the menu without changing the type.
    await page.click("#dp-type-picker > button");
    await menu.waitFor({ state: "attached" });
    await page.click("#dp-title");
    await menu.waitFor({ state: "detached" });
    expect(await panelOpen()).toBe(true);
    expect(await triggerText()).toContain("Task");

    // Selecting an option changes the type and closes the menu.
    await page.click("#dp-type-picker > button");
    await page.locator('[data-role="type-picker-menu"] button', { hasText: "Research" }).click();
    await menu.waitFor({ state: "detached" });
    expect(await triggerText()).toContain("Research");
    expect(await panelOpen()).toBe(true);

    // Title editing still works alongside the picker (autosave path untouched).
    await page.fill("#dp-title", "Type picker visibility task");
    expect(await page.inputValue("#dp-title")).toBe("Type picker visibility task");
    await page.keyboard.press("Escape");
  });

  it("Bug task with console errors shows error section in detail panel", async () => {
    // Create a Bug task with console errors embedded in the description
    // (simulating what the overlay error-recorder produces)
    const errorSig = `vibeflow-err-task-test-${Date.now()}`;
    const description = `A bug occurred\n\n---\n**Console logs** (1 entry)\n- 🔴 \`00:00:00\` ${errorSig}`;
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bug with console errors",
        description,
        selector: "/",
        type: "Bug",
        status: "todo",
      }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);
    const taskId = data.task?.id;
    expect(taskId).toBeTruthy();

    await waitForTaskOnBoard(page, "Bug with console errors");

    // Open the task
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Bug with console errors")) as
        | HTMLElement
        | undefined;
      card?.click();
    });
    await page.waitForSelector("#detail-panel.open", { timeout: 5_000 });

    // Switch to Details tab
    await page.click("#dp-tab-details");
    await page.waitForSelector("#dp-details-pane:not([style*='none'])");

    // The ConsoleLogsSection should render with id="dp-console-logs"
    // and contain the error signature
    const consoleLogsExists = await page.locator("#dp-console-logs").count();
    expect(consoleLogsExists).toBeGreaterThanOrEqual(1);

    const consoleLogsText = await page.textContent("#dp-console-logs");
    expect(consoleLogsText).toContain(errorSig);
  });

  it("[task-panel.activity-opens-on-the-newest-message] auto-scrolls comments pane to latest comment", async () => {
    const taskRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Scroll comments task",
        description: "Scroll test",
        selector: "/",
      }),
    });
    const taskData = (await taskRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskData.success).toBe(true);
    const taskId = taskData.task?.id;
    expect(taskId).toBeTruthy();

    for (let i = 0; i < 20; i++) {
      await fetch(`${API}/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ author: "user", text: `comment-${i}` }),
      });
    }

    await waitForTaskOnBoard(page, "Scroll comments task");
    // Open on comments tab via the comment count badge button on the task card
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Scroll comments task")) as
        | HTMLElement
        | undefined;
      const commentBtn = card?.querySelector(
        "button[title*='comment']",
      ) as HTMLButtonElement | null;
      commentBtn?.click();
    });
    await page.waitForSelector("#detail-panel.open");
    await page.waitForSelector("#dp-activity-pane:not([style*='none'])");
    // Wait for CommentsList to finished loading the 20 comments
    await page.waitForFunction(
      () => document.querySelectorAll("#dp-activity-pane div div").length > 5,
      { timeout: 5_000 },
    );

    // CommentsList auto-scrolls its root div (first child with overflow-y: auto)
    const isAtBottom = await page.evaluate(() => {
      const pane = document.getElementById("dp-activity-pane");
      if (!pane) return false;
      const list = pane.querySelector<HTMLElement>("[style*='overflow-y']");
      if (!list) return false;
      return list.scrollTop + list.clientHeight >= list.scrollHeight - 6;
    });
    expect(isAtBottom).toBe(true);
  });

  it("[task-panel.unsent-comment-is-offered] offers to send a pending panel comment when closing", async () => {
    const taskRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Autosend panel comment task",
        description: "autosend",
        selector: "/",
      }),
    });
    const taskData = (await taskRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskData.success).toBe(true);
    const taskId = taskData.task?.id;
    expect(taskId).toBeTruthy();

    await waitForTaskOnBoard(page, "Autosend panel comment task");
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Autosend panel comment task")) as
        | HTMLElement
        | undefined;
      card?.click();
    });
    await page.waitForSelector("#detail-panel.open");
    await openActivityTab(page);
    await page.waitForSelector("#dp-comment-input");

    await page.fill("#dp-comment-input", "pending comment should be auto-sent");
    await page.click("#dp-close");
    await page.locator("button", { hasText: "Send & Close" }).click();

    await page.waitForFunction(() => !document.getElementById("detail-panel"), {
      timeout: 5_000,
    });
    const comments = await page.evaluate(
      async (args) => {
        const res = await fetch(`${args.api}/${args.id}/comments`);
        const data = (await res.json()) as {
          comments?: Array<{ text: string }>;
        };
        return data.comments || [];
      },
      { api: API, id: taskId },
    );
    expect(comments.some((c) => c.text.includes("auto-sent"))).toBe(true);
  });

  it("[task-panel.paste-an-image-onto-a-task] pasting an image in detail panel uploads it as a task file", async () => {
    const taskRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Paste image regression task",
        description: "paste",
        selector: "/",
      }),
    });
    const taskData = (await taskRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskData.success).toBe(true);
    const taskId = taskData.task?.id;
    expect(taskId).toBeTruthy();

    await waitForTaskOnBoard(page, "Paste image regression task");

    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Paste image regression task")) as
        | HTMLElement
        | undefined;
      card?.click();
    });
    await page.waitForSelector("#detail-panel.open");

    await page.evaluate(async () => {
      const panel = document.getElementById("detail-panel");
      if (!panel) return;

      const pngBytes = new Uint8Array([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0,
        1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65,
        84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 90, 186, 57, 0, 0,
        0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
      ]);

      const file = new File([pngBytes], "clipboard.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const event = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      panel.dispatchEvent(event);
    });

    await page.waitForFunction(
      async (args) => {
        const res = await fetch(`${args.api}/${args.id}/files`);
        const data = (await res.json()) as { files?: Array<{ name: string }> };
        return (data.files || []).some((f) =>
          /^paste-.*\.(png|jpg)$/i.test(f.name),
        );
      },
      { api: API, id: taskId },
      { timeout: 10_000 },
    );

    const detailsStillActive = await page.evaluate(() => {
      const details = document.getElementById("dp-tab-details");
      return details?.classList.contains("active") ?? false;
    });
    expect(detailsStillActive).toBe(true);

    await openActivityTab(page);
    await page.waitForSelector("#dp-comment-input");

    await page.evaluate(async () => {
      const panel = document.getElementById("detail-panel");
      if (!panel) return;
      const pngBytes = new Uint8Array([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0,
        1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65,
        84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 90, 186, 57, 0, 0,
        0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
      ]);
      const file = new File([pngBytes], "clipboard-2.png", {
        type: "image/png",
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      const event = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      panel.dispatchEvent(event);
    });

    await page.waitForFunction(
      async (args) => {
        const res = await fetch(`${args.api}/${args.id}/files`);
        const data = (await res.json()) as { files?: Array<{ name: string }> };
        return (
          (data.files || []).filter((f) =>
            /^paste-.*\.(png|jpg)$/i.test(f.name),
          ).length >= 2
        );
      },
      { api: API, id: taskId },
      { timeout: 10_000 },
    );

    const commentsStillActive = await page.evaluate(() => {
      const comments = document.getElementById("dp-tab-activity");
      return comments?.classList.contains("active") ?? false;
    });
    expect(commentsStillActive).toBe(true);

    // First image should be shown as task thumbnail on the board.
    await page.waitForFunction(
      (id) => {
        const card = document.querySelector(`[data-task-id="${id}"]`);
        return !!card?.querySelector('img[alt="Task screenshot"]');
      },
      taskId,
      { timeout: 5_000 },
    );

    // Thumbnail should be larger and render next to description section.
    const thumbSize = await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      const img = card?.querySelector(
        'img[data-role="task-thumb"]',
      ) as HTMLImageElement | null;
      if (!img) return null;
      const rect = img.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }, taskId);
    expect(thumbSize).not.toBeNull();
    expect((thumbSize?.width ?? 0) >= 50).toBe(true);

    // Hovering thumbnail should show enlarged preview.
    await page.hover(`[data-task-id="${taskId}"] img[data-role="task-thumb"]`);
    await page.waitForSelector(`img[data-role="task-thumb-preview"]`, {
      timeout: 3_000,
    });
    const previewScale = await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      const thumb = card?.querySelector(
        'img[data-role="task-thumb"]',
      ) as HTMLImageElement | null;
      const preview = document.querySelector(
        'img[data-role="task-thumb-preview"]',
      ) as HTMLImageElement | null;
      if (!thumb || !preview) return null;
      return {
        thumbWidth: thumb.getBoundingClientRect().width,
        previewWidth: preview.getBoundingClientRect().width,
      };
    }, taskId);
    expect(previewScale).not.toBeNull();
    expect(
      (previewScale?.previewWidth ?? 0) > (previewScale?.thumbWidth ?? 0),
    ).toBe(true);

    // Re-open details and ensure screenshot preview is shown there too.
    await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      card?.click();
    }, taskId);
    await page.waitForSelector("#detail-panel.open");
    await page.click("#dp-tab-details");
    await page.waitForSelector(
      "#dp-screenshot-preview img[alt='Task screenshot']",
      { timeout: 5_000 },
    );
    await page.waitForSelector("#dp-screenshot-preview button", {
      timeout: 5_000,
    });
    const screenshotActions = await page.$$eval(
      "#dp-screenshot-preview button",
      (btns) => btns.map((b) => b.textContent?.trim() ?? ""),
    );
    expect(screenshotActions.some((txt) => txt === "Preview")).toBe(true);
    expect(screenshotActions.some((txt) => txt === "Remove")).toBe(true);
  });

  it("shows file-removal activity and removes deleted comment content", async () => {
    // Ticket 17d42681 regression net (stronger than tolerating a 404):
    // once the file is gone, NO surface may request its asset at all.
    // A request issued while the file is still live (a 200) is legitimate,
    // so the list is cleared right after the deletes below are
    // acknowledged — everything recorded after that point must be empty.
    // (Attribution, now settled: the requester was the card thumbnail
    // `img[data-role="task-thumb"]` rendering a board `task.files` entry
    // from a list response served fresh but resolved after a later op had
    // deleted the file; the details screenshot box was already clean via
    // 21f1642. The card's THUMBNAIL_STABLE_MS gate keeps such a burst-
    // lived entry from ever becoming an `<img>` — a removed file's name
    // never survives the window, so no request is made for its asset.)
    const removedAssetRequests: string[] = [];
    const onRemovedAssetRequest = (req: Request) => {
      if (req.url().includes("/files/trace-test.png"))
        removedAssetRequests.push(req.url());
    };
    page.on("request", onRemovedAssetRequest);
    const taskRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Removal trace task",
        description: "",
        selector: "/",
      }),
    });
    const taskData = (await taskRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskData.success).toBe(true);
    const taskId = taskData.task?.id!;

    // Upload a file using the correct raw-body endpoint
    const pngBytes = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1,
      0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84,
      120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 90, 186, 57, 0, 0, 0, 0,
      73, 69, 78, 68, 174, 66, 96, 130,
    ]);
    const uploadRes = await fetch(`${API}/${taskId}/files/trace-test.png`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: pngBytes,
    });
    expect(((await uploadRes.json()) as { success?: boolean }).success).toBe(
      true,
    );

    // Add a comment via API
    const commentRes = await fetch(`${API}/${taskId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Comment to delete", author: "user" }),
    });
    const commentData = (await commentRes.json()) as {
      comment?: { id: string };
    };
    const commentId = commentData.comment?.id!;

    // Delete the file
    await fetch(`${API}/${taskId}/files/trace-test.png`, { method: "DELETE" });

    // Delete the comment
    await fetch(`${API}/${taskId}/comments/${commentId}`, { method: "DELETE" });

    // The file is gone server-side from here on: any request for its asset
    // recorded after this point is the 17d42681 defect (a 200 issued while
    // the file was still live, recorded above, is legitimate).
    removedAssetRequests.length = 0;

    // Open the task in the Kanban and navigate to comments tab
    await waitForTaskOnBoard(page, "Removal trace task");
    await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      card?.click();
    }, taskId);
    await page.waitForSelector("#detail-panel.open");
    await openActivityTab(page);

    // Wait for the activity stream to reflect the removed file.
    await page.waitForFunction(
      (filename: string) => {
        const pane = document.getElementById("dp-activity-pane");
        const text = pane?.textContent ?? "";
        return text.includes(filename) || text.includes("trace-test");
      },
      "trace-test.png",
      { timeout: 8_000 },
    );

    // System trace for file removal should appear
    const hasFfileTrace = await page.evaluate(() => {
      const pane = document.getElementById("dp-activity-pane");
      return pane?.textContent?.includes("trace-test.png") ?? false;
    });
    expect(hasFfileTrace).toBe(true);

    // Ticket 17d42681: the details screenshot must not hold the removed
    // file's image. The panel's fresh (empty) files list is authoritative
    // over the board snapshot, so no `#dp-screenshot-preview` may reference
    // the deleted asset — otherwise the pane requests it and gets a 404.
    // (Evaluated after the activity wait above, so the panel's files fetch
    // has settled.)
    const staleScreenshot = await page.evaluate(() => {
      const box = document.getElementById("dp-screenshot-preview");
      if (!box) return false;
      const src = box.querySelector("img")?.getAttribute("src") ?? "";
      return src.includes("trace-test.png");
    });
    expect(staleScreenshot).toBe(false);

    const comments = await page.evaluate(
      async (args) => {
        const res = await fetch(`${args.api}/${args.taskId}/comments`);
        const data = (await res.json()) as {
          comments?: Array<{ id: string; deleted?: boolean; text?: string }>;
        };
        return data.comments ?? [];
      },
      { api: API, taskId },
    );
    const deletedComment = comments.find((comment) => comment.id === commentId);
    const hasOriginalCommentContent = comments.some(
      (comment) => comment.text === "Comment to delete",
    );
    expect(hasOriginalCommentContent).toBe(false);
    if (deletedComment) {
      expect(
        deletedComment.deleted === true ||
          deletedComment.text === "[Comment deleted]",
      ).toBe(true);
    }
    // Ticket 17d42681 — no request may be made for the removed file's asset
    // (stronger than tolerating its 404): give any late stale render a full
    // settle window, then assert nothing referenced the deleted file — no
    // network request since the deletes, and no <img> anywhere in the
    // document still pointing at it (pre-fix the card thumbnail held exactly
    // such an <img>, mounted from the resurrected board `task.files` entry).
    await page.waitForTimeout(1_000);
    page.off("request", onRemovedAssetRequest);
    expect(removedAssetRequests).toEqual([]);
    const staleImgSrc = await page.evaluate(() => {
      const img = document.querySelector('img[src*="trace-test.png"]');
      return img?.getAttribute("src") ?? null;
    });
    expect(staleImgSrc).toBeNull();
  });

  it("does not render left-side priority bullet in task cards", async () => {
    const title = `No bullet task ${Date.now()}`;
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description: "check bullet",
        selector: "/",
        priority: "High",
      }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);
    const taskId = data.task?.id;
    expect(taskId).toBeTruthy();

    await waitForTaskOnBoard(page, taskId);

    const hasPriorityDot = await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      if (!card) return true;
      return [...card.querySelectorAll("span")].some((el) => {
        const style = window.getComputedStyle(el);
        return (
          style.borderRadius === "50%" &&
          style.width === "5px" &&
          style.height === "5px"
        );
      });
    }, taskId);
    expect(hasPriorityDot).toBe(false);
  });

  it("renders dark for a dark system preference with no theme toggle", async () => {
    await page.waitForSelector("#header-project-name");
    // No stored preference → the board follows prefers-color-scheme (dark here).
    const storedTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(storedTheme).toBeNull();
    const bodyBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(bodyBg).toBe("rgb(2, 12, 27)");

    const toggleCount = await page.locator("#btn-theme-toggle").count();
    expect(toggleCount).toBe(0);
  });

  it("follows a light system preference when no theme is stored", async () => {
    const lightContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "light",
    });
    const lightPage = await lightContext.newPage();
    const lightGuard = guardPage(lightPage);
    await lightPage.goto(`${BASE}/kanban`);
    await lightPage.waitForSelector("#kanban-board");
    const bodyBg = await lightPage.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(bodyBg).toBe("rgb(248, 250, 252)");
    const themeAttr = await lightPage.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(themeAttr).toBeNull();
    lightGuard.assertNoErrors();
    await lightContext.close();
  });

  it("applies and persists an explicitly stored theme", async () => {
    const themeContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
    });
    const themePage = await themeContext.newPage();
    const themeGuard = guardPage(themePage);
    await themePage.goto(`${BASE}/kanban`);
    await themePage.waitForSelector("#kanban-board");
    await themePage.evaluate(() =>
      localStorage.setItem("vibeflow.kanban.theme", "light"),
    );
    await themePage.reload();
    await themePage.waitForSelector("#kanban-board");
    const bodyBg = await themePage.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(bodyBg).toBe("rgb(248, 250, 252)");
    const themeAttr = await themePage.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(themeAttr).toBe("light");
    themeGuard.assertNoErrors();
    await themeContext.close();
  });

  it("uses readable select controls and aligned comments send button", async () => {
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Meta select visibility task",
        description: "Check select/readability",
        selector: "/",
      }),
    });
    const created = (await createRes.json()) as { success: boolean };
    expect(created.success).toBe(true);

    await waitForTaskOnBoard(page, "Meta select visibility task");
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Meta select visibility task")) as
        | HTMLElement
        | undefined;
      card?.click();
    });
    await page.waitForSelector("#detail-panel.open");

    // Check that priority label and select have readable (non-invisible) colors
    const metaStyles = await page.evaluate(() => {
      const priorityLabel = [
        ...document.querySelectorAll("#dp-details-pane .dp-meta-label"),
      ].find((el) =>
        el.textContent?.includes("Priority"),
      ) as HTMLElement | null;
      const select = document.getElementById(
        "dp-priority",
      ) as HTMLSelectElement | null;
      if (!priorityLabel || !select) return null;
      const labelStyle = getComputedStyle(priorityLabel);
      const selectStyle = getComputedStyle(select);
      return {
        labelColor: labelStyle.color,
        selectColor: selectStyle.color,
        selectBackground: selectStyle.backgroundColor,
      };
    });

    expect(metaStyles).not.toBeNull();
    // #64748b — muted but readable label color (theme token: --t-text-faint)
    expect(metaStyles?.labelColor).toBe("rgb(100, 116, 139)");
    // #e2e8f0 — bright select text
    expect(metaStyles?.selectColor).toBe("rgb(226, 232, 240)");
    // #050d1a — dark background
    expect(metaStyles?.selectBackground).toBe("rgb(5, 13, 26)");

    await page.click("#dp-close");
    await page.waitForFunction(() => !document.getElementById("detail-panel"), {
      timeout: 5_000,
    });

    // Open the task again via the comment button (opens on comments tab)
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Meta select visibility task")) as
        | HTMLElement
        | undefined;
      const commentBtn = card?.querySelector(
        "button[title*='comment']",
      ) as HTMLButtonElement | null;
      commentBtn?.click();
    });
    await page.waitForSelector("#detail-panel.open");
    await page.waitForSelector("#dp-comment-input");

    const sendButtonStyle = await page.evaluate(() => {
      const btn = document.getElementById(
        "dp-comment-submit",
      ) as HTMLButtonElement | null;
      if (!btn) return null;
      const style = getComputedStyle(btn);
      return {
        width: style.width,
        height: style.height,
        right: style.right,
        bottom: style.bottom,
      };
    });

    expect(sendButtonStyle).not.toBeNull();
    expect(sendButtonStyle?.width).toBe("26px");
    expect(sendButtonStyle?.height).toBe("26px");
    expect(sendButtonStyle?.right).toBe("8px");
    expect(sendButtonStyle?.bottom).toBe("16px");
  });

  it("supports task reference autocomplete by title text after #", async () => {
    // Ensure panel is closed so components mount fresh when we open a task
    await closePanelIfOpen(page);

    const targetRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Autocomplete target alpha",
        description: "target for title-based lookup",
        selector: "/",
      }),
    });
    const target = (await targetRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(target.success).toBe(true);
    expect(target.task?.id).toBeTruthy();

    const sourceRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Autocomplete source beta",
        description: "writer task",
        selector: "/",
      }),
    });
    const source = (await sourceRes.json()) as { success: boolean };
    expect(source.success).toBe(true);

    await waitForTaskOnBoard(page, "Autocomplete source beta");
    // Allow time for WS state to settle and API to be consistent
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Autocomplete source beta")) as
        | HTMLElement
        | undefined;
      card?.click();
    });

    await page.waitForSelector("#detail-panel.open");
    await openActivityTab(page);
    await page.waitForSelector("#dp-comment-input");
    // Type character-by-character so the textarea cursor stays at the end for autocomplete detection.
    await page
      .locator("#dp-comment-input")
      .pressSequentially("Link to #alpha", { delay: 50 });

    await page.waitForSelector("[data-task-ref-suggest]", {
      state: "visible",
      timeout: 8_000,
    });
    const targetSuggestion = page
      .locator("[data-task-ref-suggest] button", {
        hasText: "Autocomplete target alpha",
      })
      .first();
    expect(await targetSuggestion.count()).toBeGreaterThan(0);

    // Use a real click (not dispatchEvent) to simulate actual browser mouse interaction.
    // This ensures mousedown bubbles to document and tests the outside-click guard.
    await targetSuggestion.click();

    const commentValue = await page.inputValue("#dp-comment-input");
    expect(commentValue).toContain(`#${target.task?.id}`);

    // Detail panel must still be open after selecting autocomplete suggestion.
    const panelStillOpen = await page.evaluate(
      () =>
        document.getElementById("detail-panel")?.classList.contains("open") ??
        false,
    );
    expect(panelStillOpen).toBe(true);
  });

  it("[task-panel.description-preview-and-edit] detail panel stays open when clicking #task reference link in markdown preview", async () => {
    // Create two tasks: A (host) and B (referenced).
    const taskARes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Panel host task",
        description: "",
        selector: "/",
      }),
    });
    const taskAData = (await taskARes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskAData.success).toBe(true);
    const taskAId = taskAData.task?.id;

    const taskBRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Panel linked task",
        description: "",
        selector: "/",
      }),
    });
    const taskBData = (await taskBRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskBData.success).toBe(true);
    const taskBId = taskBData.task?.id;

    await waitForTaskOnBoard(page, "Panel host task");

    // Open Task A.
    await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      card?.click();
    }, taskAId);
    await page.waitForSelector("#detail-panel.open");
    await page.click("#dp-tab-details");

    // Switch description to edit mode and type a task ref.
    await page.click("#dp-desc-preview");
    await page.waitForSelector("#dp-desc", { timeout: 3_000 });
    await page.fill("#dp-desc", `#${taskBId} `);

    // Blur textarea to switch to preview mode (renders the link).
    await page.evaluate(() => {
      (
        document.getElementById("dp-desc") as HTMLTextAreaElement | null
      )?.blur();
    });
    await page.waitForSelector(
      `#dp-desc-preview a[data-task-ref="${taskBId}"]`,
      { timeout: 5_000 },
    );

    // Click the task reference link.
    await page.click(`#dp-desc-preview a[data-task-ref="${taskBId}"]`);

    // Panel must still be open (showing referenced task).
    const panelOpen = await page.evaluate(
      () =>
        document.getElementById("detail-panel")?.classList.contains("open") ??
        false,
    );
    expect(panelOpen).toBe(true);

    // The address bar must identify task B. It is the PATH that does that now,
    // not the hash: card/ref navigation is normalised to the canonical
    // `/kanban/<id>` deep link (the same form the board writes when a card is
    // opened), because keeping both a stale `#task-…` and a path gave the
    // address bar two disagreeing sources of truth — which broke multi-level
    // ref navigation. Asserting the hash here would pin the duplicated state.
    const url = await page.evaluate(
      () => window.location.pathname + window.location.hash,
    );
    expect(url).toBe(`/kanban/${taskBId}`);
    expect(url).not.toContain("#task-");

    // The panel title input should now show Task B's title (navigation worked).
    await page.waitForFunction(
      (expectedTitle) =>
        (document.getElementById("dp-title") as HTMLInputElement | null)
          ?.value === expectedTitle,
      "Panel linked task",
      { timeout: 3_000 },
    );
  });

  it("[task-panel.description-preview-and-edit] clicking non-link area of description preview enters edit mode", async () => {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Preview click task",
        description: "Some description text",
        selector: "/",
      }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);

    await waitForTaskOnBoard(page, data.task?.id ?? "");
    await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      card?.click();
    }, data.task?.id);
    await page.waitForSelector("#detail-panel.open");
    await page.click("#dp-tab-details");

    // Description should be in preview mode (existing task).
    await page.waitForSelector("#dp-desc-preview", { state: "visible" });
    const textareaHidden = await page.isHidden("#dp-desc");
    expect(textareaHidden).toBe(true);

    // Click on the preview text area (not on a link) → should switch to edit mode.
    await page.click("#dp-desc-preview");
    await page.waitForSelector("#dp-desc", {
      state: "visible",
      timeout: 3_000,
    });

    // Verify the textarea is now visible with the correct value.
    const descValue = await page.inputValue("#dp-desc");
    expect(descValue).toBe("Some description text");
  });

  it("does not reserve board width when detail panel is closed", async () => {
    // Close any panel left open by the previous test. This must drive the
    // REAL close (#dp-close → React state): the board's right inset follows
    // panelState (App.tsx boardRightInset, commit 9d3d324), not the
    // #detail-panel "open" class. Stripping the class alone leaves the board
    // reserving the panel's 420px, so the baseline below would be measured
    // while the panel is still open and the diff fails by exactly that width.
    const closeBtn = page.locator("#dp-close");
    if ((await closeBtn.count()) > 0) {
      await closeBtn.click();
      // An unsent comment interposes a "Send comment?" dialog; discard it so
      // the panel genuinely reaches the closed state this test baselines.
      await page
        .waitForSelector("#detail-panel-container", {
          state: "detached",
          timeout: 2_000,
        })
        .catch(async () => {
          await page
            .getByRole("button", { name: "Discard & Close" })
            .click({ timeout: 3_000 });
        });
    }
    // The container unmounts iff React's panelState.open is false — the same
    // state that drives the board inset.
    await page.waitForSelector("#detail-panel-container", {
      state: "detached",
      timeout: 5_000,
    });
    // Ensure board is loaded (no reload needed - already on the page)

    // The panel must be openable, which needs a card to click. When this test
    // runs in isolation (-t filter) the earlier tests that seed tasks are
    // skipped and the board is empty — seed one probe card in that case.
    if ((await page.locator("#kanban-board article.task-card").count()) === 0) {
      const seeded = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Board width probe task",
          selector: "/",
        }),
      });
      expect((await seeded.json()).success).toBe(true);
      await page.waitForSelector("#kanban-board article.task-card", {
        timeout: 5_000,
      });
    }

    const initialWidth = await page.evaluate(() => {
      const board = document.getElementById(
        "kanban-board",
      ) as HTMLElement | null;
      return board?.getBoundingClientRect().width ?? 0;
    });

    await page.click("#kanban-board article.task-card");
    await page.waitForSelector("#detail-panel.open");

    await page.click("#dp-close");
    await page.waitForFunction(
      () =>
        !document.getElementById("detail-panel")?.classList.contains("open"),
      { timeout: 5_000 },
    );

    const widthAfterClose = await page.evaluate(() => {
      const board = document.getElementById(
        "kanban-board",
      ) as HTMLElement | null;
      return board?.getBoundingClientRect().width ?? 0;
    });

    // Board width may change while the panel is open (flex layout), but must
    // return to the original width after the panel closes.
    expect(Math.abs(initialWidth - widthAfterClose)).toBeLessThanOrEqual(2);
  });

  it("keeps details pane scrollable for long content", async () => {
    const longDescription = Array.from(
      { length: 140 },
      (_, i) => `line-${i + 1}`,
    ).join("\n");
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Scrollable details task",
        description: longDescription,
        selector: "/",
      }),
    });
    const created = (await createRes.json()) as { success: boolean };
    expect(created.success).toBe(true);

    await waitForTaskOnBoard(page, "Scrollable details task");

    await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Scrollable details task")) as
        | HTMLElement
        | undefined;
      card?.click();
    });
    await page.waitForSelector("#detail-panel.open");

    const scrollState = await page.evaluate(() => {
      const pane = document.getElementById(
        "dp-details-pane",
      ) as HTMLElement | null;
      const descPreview = document.getElementById(
        "dp-desc-preview",
      ) as HTMLElement | null;

      const paneCan = !!pane && pane.scrollHeight > pane.clientHeight;
      if (pane) pane.scrollTop = 180;
      const paneMoved = !!pane && pane.scrollTop > 0;

      const descCan =
        !!descPreview && descPreview.scrollHeight > descPreview.clientHeight;
      if (descPreview) descPreview.scrollTop = 120;
      const descMoved = !!descPreview && descPreview.scrollTop > 0;

      return { paneCan, paneMoved, descCan, descMoved };
    });

    expect(scrollState.paneCan || scrollState.descCan).toBe(true);
    expect(scrollState.paneMoved || scrollState.descMoved).toBe(true);
  });

  it("applies live updates without page reload", async () => {
    // Board is already loaded from beforeAll — no reload needed

    const marker = `Live update task ${Date.now()}`;
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: marker,
        description: "ws update",
        selector: "/",
      }),
    });
    const created = (await createRes.json()) as { success: boolean };
    expect(created.success).toBe(true);

    await page.waitForFunction(
      (title) =>
        [...document.querySelectorAll("#kanban-board article.task-card")].some(
          (c) => c.textContent?.includes(title),
        ),
      marker,
      { timeout: 15_000 },
    );

    const exists = await page.evaluate(
      (title) =>
        [...document.querySelectorAll("#kanban-board article.task-card")].some(
          (c) => c.textContent?.includes(title),
        ),
      marker,
    );
    expect(exists).toBe(true);
  });

  it("uses compact spacing between message/file card actions", async () => {
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Compact actions spacing task",
        description: "icons should be close",
        selector: "/",
      }),
    });
    const created = (await createRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(created.success).toBe(true);
    const taskId = created.task?.id;
    expect(taskId).toBeTruthy();

    await fetch(`${API}/${taskId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author: "user", text: "has comments" }),
    });

    await fetch(`${API}/${taskId}/files/note.txt`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "x",
    });

    await waitForTaskOnBoard(page, "Compact actions spacing task");

    const spacing = await page.evaluate(() => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes("Compact actions spacing task")) as
        | HTMLElement
        | undefined;
      if (!card) return null;

      const controls = [...card.querySelectorAll("div.flex.items-center")].find(
        (row) => row.querySelectorAll("button").length >= 2,
      ) as HTMLElement | undefined;
      if (!controls) return null;

      const actionButtons = [
        ...controls.querySelectorAll("button"),
      ] as HTMLButtonElement[];
      const rects = actionButtons
        .map((b) => b.getBoundingClientRect())
        .sort((a, b) => a.left - b.left);
      let maxGap = 0;
      for (let i = 1; i < rects.length; i++) {
        maxGap = Math.max(maxGap, rects[i].left - rects[i - 1].right);
      }

      return {
        buttonCount: actionButtons.length,
        maxGap,
      };
    });

    expect(spacing).not.toBeNull();
    expect(spacing?.buttonCount).toBeGreaterThanOrEqual(2);
    expect(spacing?.maxGap).toBeLessThanOrEqual(6);
  });

  // ── Drag-drop between columns ─────────────────────────────────────────────
  it("[kanban-board.drag-changes-status] dragging a task card from todo to done changes its status", async () => {
    // Drags use the real pointer, so the geometry under the cursor matters: the board
    // reserves the detail panel's width while it is open, and an earlier test can leave
    // it open. The panel no longer closes on a card mousedown (69572df1), so set the
    // starting state explicitly instead of relying on that side effect.
    await closePanelIfOpen(page);
    // Create a task in the todo column
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Drag-drop regression task",
        description: "Should be draggable",
        selector: "#drag-test",
        status: "todo",
      }),
    });
    const { task } = (await createRes.json()) as { task: { id: string } };
    expect(task?.id).toBeTruthy();

    await waitForTaskOnBoard(page, task.id);

    // Wait for the card to appear in the todo column
    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id="todo"] [data-task-id="${id}"]`,
        ),
      task.id,
      { timeout: 5_000 },
    );

    // Drag with the real pointer, not `dragTo`. The board is a NOWRAP strip
    // (owner reversal of s5dfufqs) and five 320px lanes are 1704px wide, so
    // the done lane starts beyond the right edge: `dragTo` scrolls the target
    // into view, which scrolls the SOURCE out, and the drop never lands. A
    // user instead drags to the right edge, lets the board auto-scroll, and
    // drops — which is what this does. Same geometry the real-pointer drag
    // suite asserts; here we only want the status change.
    await dragCardToLane(page, task.id, "done");

    // Wait for the task to appear in the done column (optimistic update or WS)
    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id="done"] [data-task-id="${id}"]`,
        ),
      task.id,
      { timeout: 5_000 },
    );

    // Also verify via API that the server persisted the status change
    const getRes = await fetch(`${API}/${task.id}`);
    const updated = (await getRes.json()) as { status?: string };
    expect(updated.status).toBe("done");
  });

  it("drag-to-done status change appears in detail panel activity tab", async () => {
    // Same geometry dependency as the drag test above — start from a closed panel.
    await closePanelIfOpen(page);
    const title = `Activity drag test ${Date.now()}`;
    const createRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        selector: "#activity-drag-test",
        status: "todo",
      }),
    });
    const { task } = (await createRes.json()) as { task: { id: string } };
    expect(task?.id).toBeTruthy();

    await waitForTaskOnBoard(page, task.id);

    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id="todo"] [data-task-id="${id}"]`,
        ),
      task.id,
      { timeout: 5_000 },
    );

    expect(await dragCardToLane(page, task.id, "done")).toBe(true);

    // Wait for optimistic move to done column
    await page.waitForFunction(
      (id) =>
        !!document.querySelector(
          `[data-column-id="done"] [data-task-id="${id}"]`,
        ),
      task.id,
      { timeout: 5_000 },
    );

    // Open the detail panel
    await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      card?.click();
    }, task.id);
    await page.waitForSelector("#dp-tab-activity", { timeout: 5_000 });

    // Switch to activity tab
    await page.click("#dp-tab-activity");
    await page.waitForSelector("#dp-activity-pane", { timeout: 3_000 });

    // Wait for the optimistic status-change activity to render in the pane.
    await page.waitForFunction(
      () => {
        const pane = document.getElementById("dp-activity-pane");
        const text = pane?.textContent?.toLowerCase() ?? "";
        return text.includes("changed status") && text.includes("done");
      },
      undefined,
      { timeout: 5_000 },
    );
  });

  it("[task-panel.description-preview-and-edit] description switches between preview and editor based on focus (Grammarly regression)", async () => {
    const title = `Preview tab test ${Date.now()}`;
    // Create a task with markdown description
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description: "**Bold** text",
        selector: "/",
      }),
    });
    const data = (await res.json()) as { success?: boolean };
    expect(data.success).toBe(true);

    await waitForTaskOnBoard(page, title);

    // Open detail panel
    await page.evaluate((taskTitle) => {
      const card = [
        ...document.querySelectorAll("#kanban-board article.task-card"),
      ].find((c) => c.textContent?.includes(taskTitle)) as
        | HTMLElement
        | undefined;
      card?.click();
    }, title);
    await page.waitForSelector("#dp-desc-preview", { timeout: 5_000 });

    // Initially in preview mode for existing tasks.
    await page.waitForFunction(() => !document.getElementById("dp-desc"), {
      timeout: 3_000,
    });

    // Click preview container — should switch to edit mode.
    await page.click("#dp-desc-preview");
    await page.waitForSelector("#dp-desc", { timeout: 3_000 });
    const textareaVisible = await page.isVisible("#dp-desc");
    expect(textareaVisible).toBe(true);

    // Blur textarea — should switch back to preview mode.
    await page.click("#dp-title");
    await page.waitForSelector("#dp-desc-preview", { timeout: 3_000 });

    // Preview should render markdown (bold text)
    const previewRendered = await page.evaluate(() => {
      const preview = document.getElementById("dp-desc-preview");
      const strong = preview?.querySelector("strong");
      return !!strong && /bold/i.test(strong.textContent || "");
    });
    expect(previewRendered).toBe(true);
  });

  // ── PasteHintBanner — each test needs fresh localStorage for banner state ──

  it("[task-panel.paste-hint-banner] shows paste hint banner in Activity tab", async () => {
    const bannerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const bannerPage = await bannerContext.newPage();
    const bannerGuard = guardPage(bannerPage);
    await bannerPage.goto(`${BASE}/kanban`);
    await bannerPage.waitForSelector("#kanban-board");
    await bannerPage.click("[data-task-id]", { timeout: 5_000 });
    await bannerPage.waitForSelector("#detail-panel", { timeout: 5_000 });
    await openActivityTab(bannerPage);
    const bannerVisible = await bannerPage.isVisible(
      "#detail-panel button[title='Dismiss']",
    );
    expect(bannerVisible).toBe(true);
    const bannerText = await bannerPage.textContent("#detail-panel");
    expect(bannerText ?? "").toContain(
      "Paste screenshots or files anywhere in this panel",
    );
    bannerGuard.assertNoErrors();
    await bannerContext.close();
  });

  it("[task-panel.paste-hint-banner] dismisses paste hint banner when × is clicked", async () => {
    const bannerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const bannerPage = await bannerContext.newPage();
    const bannerGuard = guardPage(bannerPage);
    await bannerPage.goto(`${BASE}/kanban`);
    await bannerPage.waitForSelector("#kanban-board");
    await bannerPage.click("[data-task-id]", { timeout: 5_000 });
    await bannerPage.waitForSelector("#detail-panel", { timeout: 5_000 });
    await openActivityTab(bannerPage);
    await bannerPage.waitForSelector("#detail-panel button[title='Dismiss']", {
      timeout: 3_000,
    });
    await bannerPage.click("#detail-panel button[title='Dismiss']", {
      timeout: 3_000,
    });
    const bannerGone = await bannerPage
      .locator("#detail-panel button[title='Dismiss']")
      .count();
    expect(bannerGone).toBe(0);
    bannerGuard.assertNoErrors();
    await bannerContext.close();
  });

  it("shows paste hint banner in Files tab", async () => {
    const bannerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const bannerPage = await bannerContext.newPage();
    const bannerGuard = guardPage(bannerPage);
    await bannerPage.goto(`${BASE}/kanban`);
    await bannerPage.waitForSelector("#kanban-board");
    await bannerPage.click("[data-task-id]", { timeout: 5_000 });
    await bannerPage.waitForSelector("#detail-panel", { timeout: 5_000 });
    await openFilesTab(bannerPage);
    const bannerVisible = await bannerPage.isVisible(
      "#detail-panel button[title='Dismiss']",
    );
    expect(bannerVisible).toBe(true);
    const bannerText = await bannerPage.textContent("#detail-panel");
    expect(bannerText ?? "").toContain(
      "Paste screenshots or files anywhere in this panel",
    );
    bannerGuard.assertNoErrors();
    await bannerContext.close();
  });

  it("[task-panel.paste-hint-banner] banner does not reappear after dismissal (localStorage persistence)", async () => {
    const bannerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const bannerPage = await bannerContext.newPage();
    const bannerGuard = guardPage(bannerPage);
    await bannerPage.goto(`${BASE}/kanban`);
    await bannerPage.waitForSelector("#kanban-board");
    await bannerPage.click("[data-task-id]", { timeout: 5_000 });
    await bannerPage.waitForSelector("#detail-panel", { timeout: 5_000 });
    await openFilesTab(bannerPage);
    await bannerPage.waitForSelector("#detail-panel button[title='Dismiss']", {
      timeout: 3_000,
    });
    await bannerPage.click("#detail-panel button[title='Dismiss']", {
      timeout: 3_000,
    });
    await bannerPage.keyboard.press("Escape");
    await bannerPage
      .waitForFunction(() => !document.querySelector("#detail-panel.open"), {
        timeout: 2_000,
      })
      .catch(() => {});
    await bannerPage.click("[data-task-id]", { timeout: 5_000 });
    await bannerPage.waitForSelector("#detail-panel", { timeout: 5_000 });
    await openFilesTab(bannerPage);
    const bannerStillGone = await bannerPage
      .locator("#detail-panel button[title='Dismiss']")
      .count();
    expect(bannerStillGone).toBe(0);
    bannerGuard.assertNoErrors();
    await bannerContext.close();
    // Budget, not assertion (ticket o870o58w): this spec opens a SECOND
    // browser context and makes seven round trips, which measured 15.0 s —
    // exactly vitest's default — while four lanes shared the box, so it timed
    // out with nothing wrong. The dismissal assertion is unchanged.
  }, 60_000);

  // ── Regression: modals must not close the task detail panel ──────────────

  it("clicking inside the file preview modal does not close the task detail panel", async () => {
    // Create a task and upload a tiny PNG via raw-body endpoint
    const taskRes = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Modal-close regression: file preview",
        description: "",
        selector: "/",
      }),
    });
    const taskData = (await taskRes.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(taskData.success).toBe(true);
    const taskId = taskData.task?.id!;

    const pngBytes = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1,
      0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84,
      120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 90, 186, 57, 0, 0, 0, 0,
      73, 69, 78, 68, 174, 66, 96, 130,
    ]);
    const uploadRes = await fetch(
      `${API}/${taskId}/files/preview-regression.png`,
      {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: pngBytes,
      },
    );
    expect(((await uploadRes.json()) as { success?: boolean }).success).toBe(
      true,
    );

    // Open the task detail panel
    await waitForTaskOnBoard(page, taskId);
    await page.evaluate((id) => {
      const card = document.querySelector(
        `[data-task-id="${id}"]`,
      ) as HTMLElement | null;
      card?.click();
    }, taskId);
    await page.waitForSelector("#detail-panel.open");

    // Navigate to Files tab and open the first previewable file
    await openFilesTab(page);
    await page.waitForSelector("#dp-files-pane button[title='Preview']", {
      timeout: 8_000,
    });
    await page.click("#dp-files-pane button[title='Preview']");

    // FilePreviewModal should be visible
    await page.waitForSelector("#file-preview-modal", { timeout: 5_000 });

    // Click inside the modal content (the inner modal-box, not the backdrop)
    await page.click(".modal-box", { timeout: 3_000 });

    // Detail panel must still be open — this was the bug
    const panelStillOpen = await page.evaluate(
      () =>
        document.getElementById("detail-panel")?.classList.contains("open") ??
        false,
    );
    expect(panelStillOpen).toBe(true);

    // Close the file preview properly via the header close button
    await page.click("#file-preview-close", { timeout: 3_000 });
    await page.waitForFunction(
      () => !document.getElementById("file-preview-modal"),
      { timeout: 3_000 },
    );

    // Detail panel should still be open after modal close
    const panelOpenAfterModalClose = await page.evaluate(
      () =>
        document.getElementById("detail-panel")?.classList.contains("open") ??
        false,
    );
    expect(panelOpenAfterModalClose).toBe(true);
  });

  it("clicking inside the settings modal does not close the task detail panel", async () => {
    // Ensure a task panel is open
    await page.keyboard.press("Escape");
    await page
      .waitForFunction(() => !document.querySelector("#detail-panel.open"), {
        timeout: 2_000,
      })
      .catch(() => {});
    await page.click("[data-task-id]", { timeout: 5_000 });
    await page.waitForSelector("#detail-panel.open");

    // Open settings modal via JS click (bypasses mousedown so the outside-click handler
    // on the panel doesn't fire — simulates the defense-in-depth scenario where the
    // modal opens while the panel stays open).
    await page.evaluate(() => {
      (
        document.getElementById("btn-settings") as HTMLButtonElement | null
      )?.click();
    });
    await page.waitForSelector("#settings-modal", { timeout: 5_000 });

    // Perform a real Playwright click inside the modal content to verify that
    // the modal's onMouseDown stopPropagation prevents the detail panel from closing.
    // The Dialog primitive (P14.1) renders ONE node that carries both the
    // dialog role and the legacy `modal-box` class, so the old descendant
    // selector `#settings-modal .modal-box` can never match. Clicking the
    // popup itself is the same intent: inside the modal content, not the
    // backdrop.
    await page.click("#settings-modal");

    // Detail panel must still be open
    const panelOpen = await page.evaluate(
      () =>
        document.getElementById("detail-panel")?.classList.contains("open") ??
        false,
    );
    expect(panelOpen).toBe(true);

    // Close the settings modal cleanly
    await page.click("#settings-cancel");
    await page.waitForFunction(
      () => !document.getElementById("settings-modal"),
      { timeout: 3_000 },
    );

    // Panel should still be open after modal close
    const panelOpenAfterClose = await page.evaluate(
      () =>
        document.getElementById("detail-panel")?.classList.contains("open") ??
        false,
    );
    expect(panelOpenAfterClose).toBe(true);
  });

  it("done column shows at most 20 tasks with overflow indicator", async () => {
    // Create 22 done tasks via API
    const taskIds: string[] = [];
    for (let i = 1; i <= 22; i++) {
      const r = await fetch(`${API}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `Done overflow task ${i}`,
          status: "done",
          selector: "/",
        }),
      });
      const data = (await r.json()) as { task?: { id: string } };
      if (data.task?.id) taskIds.push(data.task.id);
    }
    expect(taskIds).toHaveLength(22);

    // Wait for THIS batch via WebSocket by exact id (ticket a5b492d8): the
    // newest done task renders at the top of the done lane (most-recent
    // first), so it always renders despite the 20-card cap. A bare `> 0`
    // count would be satisfied by any earlier done card and never wait.
    await waitForTaskOnBoard(page, taskIds[taskIds.length - 1]);

    // Done column should show at most 20 task cards
    const doneCards = await page
      .locator('[data-column-id="done"] [data-task-id]')
      .count();
    expect(doneCards).toBeLessThanOrEqual(20);

    // The overflow indicator should contain a number showing hidden tasks.
    // The product deliberately replaced the fixed 20-cap chip
    // "+N older task(s) not shown" with fit-to-screen rendering and a
    // "+N more" chip — commits 9471014 and 901c6ef.
    const columnScroll = page.locator('[data-column-id="done"] .column-scroll');
    const scrollText = await columnScroll.innerText({ timeout: 5_000 });
    expect(scrollText).toMatch(/\+\d+\s+more/);

    // Clean up the extra tasks
    await Promise.all(
      taskIds.map((id) => fetch(`${API}/${id}`, { method: "DELETE" })),
    );
  });

  it("stress: board renders correctly with 100 tasks across columns", async () => {
    const TASK_COUNT = 100;
    const statuses = ["todo", "in-progress", "review", "done", "backlog"];
    const taskIds: string[] = [];

    // Create 100 tasks via API in parallel batches of 25
    for (let batch = 0; batch < 4; batch++) {
      const results = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          fetch(API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: `Stress task ${batch * 25 + i}`,
              status: statuses[(batch * 25 + i) % statuses.length],
              selector: "/",
            }),
          }).then((r) => r.json() as Promise<{ task?: { id: string } }>),
        ),
      );
      for (const data of results) {
        if (data.task?.id) taskIds.push(data.task.id);
      }
    }
    expect(taskIds.length).toBe(TASK_COUNT);

    // Wait for THIS batch to flow API → WebSocket → board (ticket a5b492d8):
    // a bare `length > 0` count is already satisfied by cards from earlier
    // tests in this shared-board file, so it never waited for anything, and
    // the 200 round-trips alone take ~12.5s of the file-default 15s budget.
    // First and last ids prove the batch landed end-to-end (both live in
    // uncapped lanes — todo and backlog — so they always render; the done
    // lane's 20-card cap means a full-count wait would be wrong).
    await waitForTaskOnBoard(page, taskIds[0]);
    await waitForTaskOnBoard(page, taskIds[taskIds.length - 1]);

    // All columns should be present
    for (const col of ["todo", "in-progress", "review", "backlog"]) {
      const isVisible = await page.isVisible(`[data-column-id="${col}"]`);
      expect(isVisible).toBe(true);
    }

    // Done column should respect the 20-card limit even under load
    const doneCards = await page
      .locator('[data-column-id="done"] [data-task-id]')
      .count();
    expect(doneCards).toBeLessThanOrEqual(20);

    // Clean up in small batches: 100 parallel DELETEs fire 100 WebSocket
    // broadcasts (one full-board re-render each), and the storm bleeds into
    // the NEXT test's timing. Paced batches keep the board converged.
    for (let i = 0; i < taskIds.length; i += 10) {
      await Promise.all(
        taskIds.slice(i, i + 10).map((id) => fetch(`${API}/${id}`, { method: "DELETE" })),
      );
    }
  }, 60_000);

  // ── New tasks appear at bottom of column ───────────────────────────────────
  it("new tasks appear at the bottom of the column (oldest-first ordering)", async () => {
    // Create 3 tasks sequentially to ensure distinct createdAt timestamps
    // (no artificial delays needed — API processes each in <10ms)
    // The waits below target THESE tasks by id (ticket a5b492d8): the todo
    // column already holds cards from earlier tests in this shared-board
    // file, so a bare `>= 3` count was already satisfied before any of the
    // three arrived — under load the order was read before WebSocket
    // delivery and the indices came back -1.
    const post = async (title: string, description: string) => {
      const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description,
          selector: "/",
          status: "todo",
        }),
      });
      const data = (await res.json()) as {
        success: boolean;
        task?: { id: string };
      };
      expect(data.success).toBe(true);
      expect(data.task?.id).toBeTruthy();
      return data.task!.id;
    };
    const oldestId = await post("Oldest task", "first");
    await post("Middle task", "second");
    const newestId = await post("Newest task", "third");

    // Wait for THESE tasks to arrive via WebSocket (exact-id match, not a
    // count that earlier tests in this file already satisfy).
    await waitForTaskOnBoard(page, oldestId);
    await waitForTaskOnBoard(page, newestId);

    // Get the order of tasks in the todo column
    const taskOrder = await page.evaluate(() => {
      const cards = [
        ...document.querySelectorAll(
          '[data-column-id="todo"] article.task-card',
        ),
      ];
      return cards.map((c) => c.textContent?.trim() ?? "");
    });

    // The newest task ("Newest task") should be at the bottom (last position)
    // The oldest task ("Oldest task") should be at the top (first position)
    const oldestIndex = taskOrder.findIndex((t) => t.includes("Oldest task"));
    const newestIndex = taskOrder.findIndex((t) => t.includes("Newest task"));

    expect(oldestIndex).toBeGreaterThanOrEqual(0);
    expect(newestIndex).toBeGreaterThanOrEqual(0);
    expect(oldestIndex).toBeLessThan(newestIndex);
  });

  // ── API query params ─────────────────────────────────────────────────────
  it("GET /api/tasks?status=todo returns only todo tasks", async () => {
    const res = await fetch(`${API}?status=todo`);
    const data = await res.json();
    expect(
      data.tasks.every((t: { status: string }) => t.status === "todo"),
    ).toBe(true);
  });

  it("GET /api/tasks?limit=2 returns at most 2 tasks", async () => {
    const res = await fetch(`${API}?limit=2`);
    const data = await res.json();
    expect(data.tasks.length).toBeLessThanOrEqual(2);
  });

  it("GET /api/tasks?status=done&limit=1 returns filtered and limited results", async () => {
    const res = await fetch(`${API}?status=done&limit=1`);
    const data = await res.json();
    expect(data.tasks.length).toBeLessThanOrEqual(1);
    if (data.tasks.length > 0) {
      expect(data.tasks[0].status).toBe("done");
    }
  });

  // ── Filter tabs ───────────────────────────────────────────────────────────
  it("[kanban-board.status-filter-tabs] filter tabs exist: All, Todo, In Progress, Review", async () => {
    const tabTexts = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("button[data-status]")).map(
        (b) => b.textContent?.trim(),
      );
    });
    expect(tabTexts.some((t) => t?.startsWith("All"))).toBe(true);
    expect(tabTexts.some((t) => t?.startsWith("Todo"))).toBe(true);
    expect(tabTexts.some((t) => t?.startsWith("In Progress"))).toBe(true);
    expect(tabTexts.some((t) => t?.startsWith("Review"))).toBe(true);
  });

  it("[kanban-board.status-filter-tabs] clicking Todo filter shows only todo tasks", async () => {
    await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Filter Test Todo", selector: "/body" }),
    });
    await page.waitForTimeout(500);
    await page.click("button[data-status='todo']");
    await page.waitForTimeout(500);
    const visibleCards = await page.evaluate(() => {
      return [...document.querySelectorAll("article.task-card")].filter(
        (c) => (c as HTMLElement).offsetParent !== null,
      ).length;
    });
    expect(visibleCards).toBeGreaterThanOrEqual(1);
  });

  it("[kanban-board.status-filter-tabs] clicking All filter restores all tasks", async () => {
    await page.click("button[data-status='todo']");
    await page.waitForTimeout(300);
    const todoCount = await page.evaluate(
      () => document.querySelectorAll("article.task-card").length,
    );
    await page.click("button[data-status='all']");
    await page.waitForTimeout(300);
    const allCount = await page.evaluate(
      () => document.querySelectorAll("article.task-card").length,
    );
    expect(allCount).toBeGreaterThanOrEqual(todoCount);
  });

  // ── Search ────────────────────────────────────────────────────────────────
  it("search input filters tasks by title", async () => {
    await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "UniqueSearchableXYZ", selector: "/body" }),
    });
    await page.waitForTimeout(500);
    const searchInput = page.locator("#global-search");
    await searchInput.fill("UniqueSearchableXYZ");
    await page.waitForTimeout(500);
    const visibleText = await page.evaluate(
      () => document.body.textContent ?? "",
    );
    expect(visibleText).toContain("UniqueSearchableXYZ");
  });

  it("clearing search restores all tasks", async () => {
    const searchInput = page.locator("#global-search");
    await searchInput.fill("UniqueSearchableXYZ");
    await page.waitForTimeout(300);
    await searchInput.fill("");
    await page.waitForTimeout(300);
    const cardCount = await page.evaluate(
      () => document.querySelectorAll("article.task-card").length,
    );
    expect(cardCount).toBeGreaterThanOrEqual(2);
  });

  // ── Real-time WebSocket ───────────────────────────────────────────────────
  it("task created via API appears without page refresh", async () => {
    const uniqueTitle = `RT-${Date.now()}`;
    await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: uniqueTitle, selector: "/body" }),
    });
    const appeared = await page
      .waitForFunction(
        (title) => {
          return [...document.querySelectorAll("article.task-card")].some((c) =>
            c.textContent?.includes(title),
          );
        },
        uniqueTitle,
        { timeout: 5_000 },
      )
      .catch(() => false);
    expect(appeared).toBeTruthy();
  });

  // ── Column counts ─────────────────────────────────────────────────────────
  it("column headers show task counts", async () => {
    const colCount = await page.evaluate(
      () => document.querySelectorAll("[data-column-id]").length,
    );
    expect(colCount).toBeGreaterThanOrEqual(5);
  });

  // ── Delete confirmation with children ─────────────────────────────────────
  it("[task-panel.delete-a-task-or-its-subtree] delete dialog offers recursive delete that removes the whole subtree", async () => {
    const post = async (title: string, parentId?: string) => {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          status: "todo",
          selector: "/",
          ...(parentId
            ? { links: [{ taskId: parentId, type: "parent" }] }
            : {}),
        }),
      });
      const data = (await r.json()) as { task: { id: string } };
      return data.task.id;
    };
    const stamp = Date.now();
    const parentTitle = `RecDel parent ${stamp}`;
    const childTitle = `RecDel child ${stamp}`;
    const parentId = await post(parentTitle);
    await post(childTitle, parentId);
    await waitForTaskOnBoard(page, parentTitle);
    await waitForTaskOnBoard(page, childTitle);

    await openTaskByTitle(page, parentTitle);
    await page.click("#dp-delete");
    await page.click("#confirm-modal-confirm");
    await page.waitForSelector("#delete-confirm-dialog");

    // Two modes offered, default = roots.
    expect(
      await page.locator('input[name="delete-children-mode"]').count(),
    ).toBe(2);
    expect(await page.locator("#delete-mode-roots").isChecked()).toBe(true);

    await page.check("#delete-mode-recursive");
    await page.click("#delete-confirm-delete");

    // Both parent and child cards disappear from the board.
    await page.waitForFunction(
      ([p, c]) =>
        ![...document.querySelectorAll("article.task-card")].some((card) =>
          card.textContent?.includes(p),
        ) &&
        ![...document.querySelectorAll("article.task-card")].some((card) =>
          card.textContent?.includes(c),
        ),
      [parentTitle, childTitle],
      { timeout: 10_000 },
    );
  });

  // ── Cascade done to children ──────────────────────────────────────────────
  it("cascade done: changing parent to done via detail panel marks all children done", async () => {
    const post = async (title: string, parentId?: string) => {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          status: "todo",
          selector: "/",
          ...(parentId
            ? { links: [{ taskId: parentId, type: "parent" }] }
            : {}),
        }),
      });
      const data = (await r.json()) as { task: { id: string } };
      return data.task.id;
    };
    const stamp = Date.now();
    const parentTitle = `Cascade parent ${stamp}`;
    const childTitle = `Cascade child ${stamp}`;
    const parentId = await post(parentTitle);
    const childId = await post(childTitle, parentId);
    await waitForTaskOnBoard(page, parentTitle);
    await waitForTaskOnBoard(page, childTitle);

    // Open parent and set status to done via detail panel
    await openTaskByTitle(page, parentTitle);
    await page.waitForSelector("#detail-panel.open");
    await page.click('button[data-status="done"]');

    // Parent card should move to done column
    await page.waitForFunction(
      (pId) => {
        const doneCards = document.querySelectorAll(
          '[data-column-id="done"] article[data-task-id]',
        );
        return [...doneCards].some(
          (c) => c.getAttribute("data-task-id") === pId,
        );
      },
      parentId,
      { timeout: 10_000 },
    );

    // Verify cascade via API (server-side cascade is authoritative)
    await page.waitForFunction(
      async ([api, cId]) => {
        const res = await fetch(`${api}/${cId}`);
        const data = await res.json();
        return data.status === "done";
      },
      [API, childId],
      { timeout: 10_000 },
    );

    // Reload to verify parent appears in done column after fresh load
    await page.reload();
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (pId) => {
        const doneCards = document.querySelectorAll(
          '[data-column-id="done"] article[data-task-id]',
        );
        return [...doneCards].some(
          (c) => c.getAttribute("data-task-id") === pId,
        );
      },
      parentId,
      { timeout: 10_000 },
    );
  });

  // ── Unlink parent link ────────────────────────────────────────────────────
  it("[kanban-board.unlink-a-child] unlink: opens confirm modal, confirm removes parent link and child becomes root", async () => {
    const post = async (title: string, parentId?: string) => {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          status: "todo",
          selector: "/",
          ...(parentId
            ? { links: [{ taskId: parentId, type: "parent" }] }
            : {}),
        }),
      });
      const data = (await r.json()) as { task: { id: string } };
      return data.task.id;
    };
    const stamp = Date.now();
    const parentTitle = `Unlink parent ${stamp}`;
    const childTitle = `Unlink child ${stamp}`;
    const parentId = await post(parentTitle);
    const childId = await post(childTitle, parentId);
    await waitForTaskOnBoard(page, parentTitle);
    await waitForTaskOnBoard(page, childTitle);

    // Open the detail panel that lists this child. NOTE: a child no longer
    // renders as its own card (it nests inside the parent's card, whose text
    // therefore contains the child's title), so this clicks the PARENT's card
    // and opens the parent's panel — which is where the child's relation row
    // lives. That is the reachable path a user takes.
    await openTaskByTitle(page, childTitle);
    await page.waitForSelector("#detail-panel.open");

    // Scope the row to its WRAP, not to .child-link-row: since 567070c the row's
    // affordances (unlink, copy-id) live in a sibling actions strip, so
    // .relation-remove is NOT a descendant of the title/link element and the old
    // row-scoped locator resolved to nothing and hung the test.
    const childRow = page.locator(
      "#detail-panel [data-role='child-row-wrap'][data-task-id='" +
        childId +
        "']",
    );
    await childRow.waitFor({ state: "attached", timeout: CONTENT_WAIT_MS });
    await childRow.hover();
    await page.waitForTimeout(200);

    // Click Unlink button in relations section
    const unlinkBtn = childRow.locator(".relation-remove");
    await unlinkBtn.click();

    // Confirm modal appears
    await page.waitForSelector(".modal-backdrop");
    await page.click("#confirm-modal-confirm");

    // Verify child has no parent link via API
    const res = await fetch(`${API}/${childId}`);
    const childData = (await res.json()) as {
      links?: Array<{ type: string; taskId: string }>;
    };
    const parentLinks = childData.links?.filter((l) => l.type === "parent");
    expect(parentLinks ?? []).toHaveLength(0);
    // Budget, not assertion (ticket o870o58w): this spec was the one that
    // failed first under the 5-lane gate — its eight 15 s-worth of waits add up
    // on a loaded box. Nothing below is loosened; the child row wait above is a
    // content wait that now uses the shared budget.
  }, 60_000);

  // ── Recursive delete (2-mode dialog) ──────────────────────────────────────
  it("recursive delete: 2-mode dialog, select recursive removes subtree", async () => {
    const post = async (title: string, parentId?: string) => {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          status: "todo",
          selector: "/",
          ...(parentId
            ? { links: [{ taskId: parentId, type: "parent" }] }
            : {}),
        }),
      });
      const data = (await r.json()) as { task: { id: string } };
      return data.task.id;
    };
    const stamp = Date.now();
    const parentTitle = `2Mode parent ${stamp}`;
    const childA = `2Mode childA ${stamp}`;
    const childB = `2Mode childB ${stamp}`;
    const parentId = await post(parentTitle);
    await post(childA, parentId);
    await post(childB, parentId);
    await waitForTaskOnBoard(page, parentTitle);
    await waitForTaskOnBoard(page, childA);
    await waitForTaskOnBoard(page, childB);

    // Open parent, trigger delete
    await openTaskByTitle(page, parentTitle);
    await page.click("#dp-delete");
    await page.click("#confirm-modal-confirm");
    await page.waitForSelector("#delete-confirm-dialog");

    // 2 modes: roots (default) and recursive
    // Wait for dialog state to settle (React useState + useEffect reset)
    await page.waitForTimeout(200);
    const radios = page.locator('input[name="delete-children-mode"]');
    expect(await radios.count()).toBe(2);
    expect(await page.locator("#delete-mode-roots").isChecked()).toBe(true);
    expect(await page.locator("#delete-mode-recursive").isChecked()).toBe(
      false,
    );

    // Select recursive and confirm
    await page.check("#delete-mode-recursive");
    await page.click("#delete-confirm-delete");

    // All three cards should disappear
    await page.waitForFunction(
      (titles) =>
        titles.every(
          (t: string) =>
            ![...document.querySelectorAll("article.task-card")].some((card) =>
              card.textContent?.includes(t),
            ),
        ),
      [parentTitle, childA, childB],
      { timeout: 10_000 },
    );
  });

  // ── Background auto-save must not change panel visibility ─────────────────
  it("[task-panel.panel-follows-the-card-you-click] auto-save on blur while clicking another card keeps the panel open on that card", async () => {
    // Explicit starting state — earlier tests in this file leave the panel in
    // whatever state they ended with.
    await closePanelIfOpen(page);

    const stamp = Date.now();
    const titleA = `Panel race victim ${stamp}`;
    const titleB = `Panel race target ${stamp}`;
    const newDesc = `Edited without blurring ${stamp}`;

    const created: string[] = [];
    for (const title of [titleA, titleB]) {
      const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description: `original ${title}`,
          selector: "/",
          status: "todo",
        }),
      });
      const data = (await res.json()) as {
        success: boolean;
        task?: { id: string };
      };
      expect(data.success).toBe(true);
      expect(data.task?.id).toBeTruthy();
      created.push(data.task!.id);
    }
    const [idA, idB] = created;
    await waitForTaskOnBoard(page, titleA);
    await waitForTaskOnBoard(page, titleB);

    try {
      // Open task A, focus its description editor, and MODIFY the description
      // without blurring — the blur will be caused by the next card click.
      await openTaskByTitle(page, titleA);
      await page.waitForFunction(
        (t) =>
          (document.getElementById("dp-title") as HTMLInputElement | null)
            ?.value === t,
        titleA,
        { timeout: 5_000 },
      );
      await focusDescriptionEditor(page);
      await page.fill("#dp-desc", newDesc);
      expect(await page.locator("#detail-panel.open").count()).toBe(1);

      // Real pointer click on ANOTHER task's card: mousedown blurs the focused
      // editor (firing the auto-save), then the click opens the panel on B.
      await page.click(`article.task-card[data-task-id="${idB}"]`);

      // (1) The panel shows the second task.
      await page.waitForFunction(
        (t) => {
          const panel = document.getElementById("detail-panel");
          const title = (
            document.getElementById("dp-title") as HTMLInputElement | null
          )?.value;
          return (
            Boolean(panel?.classList.contains("open")) && title === t
          );
        },
        titleB,
        { timeout: 5_000 },
      );

      // (2) The first task's edit actually persisted — re-read through the API.
      // Polling also gives the async save time to run any visibility side effect.
      const persisted = await page
        .waitForFunction(
          async ({ api, id, expected }) => {
            const res = await fetch(`${api}/${id}`);
            const data = (await res.json()) as {
              task?: { description?: string };
            };
            return data.task?.description?.includes(expected) ?? false;
          },
          { api: API, id: idA, expected: newDesc },
          { timeout: 8_000 },
        )
        .then(() => true)
        .catch(() => false);
      expect(persisted).toBe(true);

      // (3) The panel is still open — a background save must not close it.
      expect(await page.locator("#detail-panel.open").count()).toBe(1);
    } finally {
      // Leave the board clean for the tests that follow this one.
      for (const id of created) {
        await fetch(`${API}/${id}`, { method: "DELETE" }).catch(() => null);
      }
    }
  });

  // The deterministic case, and the one the suite was missing: the card you click is
  // the one ALREADY open. Pre-fix, the outside-mousedown handler in DetailPanel closed
  // the panel, which collapses the board's reserved right inset, so the cards reflow
  // between mousedown and mouseup — the click can land on a different element, openPanel
  // never runs, and the panel ends up closed with the clicked card never opening.
  it("[task-panel.panel-follows-the-card-you-click] clicking the card that is already open keeps the panel open on it", async () => {
    await closePanelIfOpen(page);
    const stamp = Date.now();
    const title = `Panel self-click ${stamp}`;
    const newDesc = `Self-click edit ${stamp}`;

    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description: `original ${title}`,
        selector: "/",
        status: "todo",
      }),
    });
    const data = (await res.json()) as {
      success: boolean;
      task?: { id: string };
    };
    expect(data.success).toBe(true);
    const id = data.task!.id;
    await waitForTaskOnBoard(page, title);

    try {
      await openTaskByTitle(page, title);
      await page.waitForFunction(
        (t) =>
          (document.getElementById("dp-title") as HTMLInputElement | null)
            ?.value === t,
        title,
        { timeout: 5_000 },
      );
      // Edit without blurring: the click below is what blurs the editor and runs
      // the background auto-save.
      await focusDescriptionEditor(page);
      await page.fill("#dp-desc", newDesc);
      expect(await page.locator("#detail-panel.open").count()).toBe(1);

      // Press-and-hold on the card: the outside-mousedown handler runs on mousedown,
      // BEFORE any click. Pre-fix that closes the panel and collapses the board's
      // reserved right inset, so every card reflows mid-gesture and the click can land
      // somewhere else entirely. Sample while the button is still down.
      const box = await page
        .locator(`article.task-card[data-task-id="${id}"]`)
        .boundingBox();
      expect(box).toBeTruthy();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.mouse.down();
      const openDuringPress = await page.locator("#detail-panel.open").count();
      const widthDuringPress = await page.evaluate(
        () => document.getElementById("kanban-board")?.getBoundingClientRect().width,
      );
      await page.mouse.up();
      expect(openDuringPress, "a mousedown on a card must not close the panel").toBe(1);
      expect(widthDuringPress, "the board must not reflow mid-gesture").toBeLessThanOrEqual(1024);

      const stillOpenOnSame = await page
        .waitForFunction(
          (t) => {
            const panel = document.getElementById("detail-panel");
            const value = (
              document.getElementById("dp-title") as HTMLInputElement | null
            )?.value;
            return Boolean(panel?.classList.contains("open")) && value === t;
          },
          title,
          { timeout: 5_000 },
        )
        .then(() => true)
        .catch(() => false);
      expect(stillOpenOnSame).toBe(true);
      expect(await page.locator("#detail-panel.open").count()).toBe(1);

      const persisted = await page
        .waitForFunction(
          async ({ api, taskId, expected }) => {
            const r = await fetch(`${api}/${taskId}`);
            const body = (await r.json()) as {
              task?: { description?: string };
            };
            return body.task?.description?.includes(expected) ?? false;
          },
          { api: API, taskId: id, expected: newDesc },
          { timeout: 8_000 },
        )
        .then(() => true)
        .catch(() => false);
      expect(persisted).toBe(true);
    } finally {
      await fetch(`${API}/${id}`, { method: "DELETE" }).catch(() => null);
    }
  });
});

// ─── Task reference navigation e2e tests ────────────────────────────────────
// Covers: #taskId links rendered in markdown, hash navigation, back button,
// multiple jump stack, and browser back.

describe("Task reference navigation", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let tempDir: string;
  let instance: ServeInstance;
  let guard: ErrorGuard;
  let refBase = "";
  let refApi = "";
  let taskAId: string;
  let taskBId: string;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "proto-refnav-pw-"));
    // Same ephemeral-port + bounded EADDRINUSE retry as the first describe
    // block; every opened instance is tracked so `afterAll` closes them all.
    const opened: ServeInstance[] = [];
    let lastErr: unknown;
    let port = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        port = await getFreePort();
        const booted = await serve(undefined, {
          port,
          open: false,
          projectDir: tempDir,
        });
        opened.push(booted);
        instance = booted;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!instance) {
      await Promise.all(opened.map((i) => i.close()));
      throw lastErr;
    }
    refBase = `http://localhost:${port}`;
    refApi = `${refBase}/api/tasks`;

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "dark",
    });
    page = await context.newPage();
    guard = guardContext(context);

    // Create two tasks: Task A references Task B in its description.
    const resA = await fetch(`${refApi}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Task Alpha",
        description: "See also: #PLACEHOLDER",
        selector: "/",
        status: "todo",
      }),
    });
    taskAId = ((await resA.json()) as { task?: { id: string } }).task?.id ?? "";

    const resB = await fetch(`${refApi}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Task Beta",
        description: "This is referenced from Alpha.",
        selector: "/",
        status: "todo",
      }),
    });
    taskBId = ((await resB.json()) as { task?: { id: string } }).task?.id ?? "";

    expect(taskAId).toBeTruthy();
    expect(taskBId).toBeTruthy();

    // Update Task A to reference Task B using the current full-length markdown contract.
    await fetch(`${refApi}/${taskAId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: `See also: #${taskBId}` }),
    });

    await page.goto(`${refBase}/kanban`);
    await page.waitForSelector("#kanban-board");
  });

  afterEach(() => guard.assertNoErrors());

  afterAll(async () => {
    await context?.close();
    await browser?.close();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /** Wait for task to appear via WS update, fallback to reload. */
  /** Open a task deterministically through the deep link, so each spec below
   *  starts from a known panel state instead of inheriting the previous test's. */
  async function openTaskDeepLinked(id: string, title: string) {
    await page.goto(`${refBase}/kanban/${id}`);
    await page.waitForSelector("#detail-panel", { timeout: 10_000 });
    await page.waitForFunction(
      (want) =>
        (document.getElementById("dp-title") as HTMLInputElement | null)?.value === want,
      title,
      { timeout: 10_000 },
    );
  }

  async function waitForTaskOnBoardLocal(titleOrId: string, timeout = 8_000) {
    const appeared = await page
      .waitForFunction(
        (idOrTitle) => {
          if (document.querySelector(`[data-task-id="${idOrTitle}"]`))
            return true;
          return [
            ...document.querySelectorAll("#kanban-board article.task-card"),
          ].some((c) => c.textContent?.includes(idOrTitle));
        },
        titleOrId,
        { timeout },
      )
      .catch(() => false);
    if (appeared) return;
    await page.reload();
    await page.waitForSelector("#kanban-board");
    await page.waitForFunction(
      (idOrTitle) => {
        if (document.querySelector(`[data-task-id="${idOrTitle}"]`))
          return true;
        return [
          ...document.querySelectorAll("#kanban-board article.task-card"),
        ].some((c) => c.textContent?.includes(idOrTitle));
      },
      titleOrId,
      { timeout: 8_000 },
    );
  }

  /**
   * Click a task-ref anchor until the panel actually shows `want`.
   *
   * A click on a panel link can be SILENTLY LOST: the panel re-renders on live
   * board updates, so `page.click(..., { force: true })` can resolve against an
   * anchor that was detached before the browser dispatched the event. The
   * `waitForSelector` before the click does not close that window — it only
   * proves the anchor EXISTED. Under gate load this produced "panel never
   * switched to Task Beta" after a click that never landed (ticket o870o58w),
   * a different assertion failing on each attempt.
   *
   * So the click is retried against the CONDITION, not the clock: click, give
   * the panel a bounded moment to switch, re-click if it did not. The final
   * assertion is unchanged — the panel must show the referenced task.
   */
  async function clickUntilTitle(
    selector: string,
    want: string,
    budgetMs = CONTENT_WAIT_MS,
  ): Promise<void> {
    const deadline = Date.now() + budgetMs;
    for (;;) {
      await page.waitForSelector(selector, { timeout: budgetMs });
      await page.click(selector, { force: true }).catch(() => {});
      const switched = await page
        .waitForFunction(
          (expected) =>
            (document.getElementById("dp-title") as HTMLInputElement | null)
              ?.value === expected,
          want,
          { timeout: 3_000 },
        )
        .then(
          () => true,
          () => false,
        );
      if (switched) return;
      if (Date.now() > deadline) {
        throw new Error(
          `clicking ${selector} never moved the panel to "${want}" within ${budgetMs}ms`,
        );
      }
    }
  }

  it("renders a full task reference as a clickable link in description preview", async () => {
    // Open Task A
    await page.locator(`[data-task-id="${taskAId}"]`).click();
    await page.waitForSelector("#detail-panel");

    // Wait for the markdown-rendered description with the task ref link
    await page.waitForSelector(`a[data-task-ref="${taskBId}"]`, {
      timeout: 5_000,
    });
    const href = await page.getAttribute(
      `a[data-task-ref="${taskBId}"]`,
      "href",
    );
    expect(href).toBe(`#task-${taskBId}`);
  });

  it("[task-panel.jump-to-a-referenced-task] clicking a task reference link opens the referenced task", async () => {
    // Deterministic start: this used to rely on the previous spec leaving Task A
    // open, which made the whole block order-dependent (it failed only when the
    // full suite ran, never in isolation).
    await openTaskDeepLinked(taskAId, "Task Alpha");
    // Click the task-ref link until the panel SHOWS Task B.
    //
    // `force` skips only the STABILITY wait: measured with DEBUG=pw:api, the
    // link resolves as visible and enabled, Playwright scrolls it into view,
    // and the "stable" check then never settles while the panel re-renders on
    // live WS updates. The retry in clickUntilTitle covers the other half —
    // a click that lands on a just-detached anchor and is silently lost. What
    // the test proves is unchanged: the panel must switch to Task Beta.
    await clickUntilTitle(`a[data-task-ref="${taskBId}"]`, "Task Beta");
  });

  it("[task-panel.jump-to-a-referenced-task] shows back button after navigating via a task reference", async () => {
    // Deterministic start: open B directly, then navigate to it via A so the
    // back stack exists (the previous spec's state is not assumed).
    await openTaskDeepLinked(taskAId, "Task Alpha");
    await clickUntilTitle(`a[data-task-ref="${taskBId}"]`, "Task Beta");
    const backVisible = await page.isVisible("#dp-back");
    expect(backVisible).toBe(true);
    const backTitle = await page.getAttribute("#dp-back", "title");
    expect(backTitle ?? "").toMatch(/Back to|Go back/);
  });

  it("[task-panel.jump-to-a-referenced-task] clicking back button returns to the previous task", async () => {
    await page.click("#dp-back");

    await page.waitForFunction(
      () =>
        (document.getElementById("dp-title") as HTMLInputElement | null)
          ?.value === "Task Alpha",
      // Content wait (ticket o870o58w): deliberately NOT retried — clicking
      // "back" twice would pop two levels and fail for the wrong reason, so
      // this one gets a load-tolerant budget instead of a retry loop.
      { timeout: CONTENT_WAIT_MS },
    );
    // Back button should be gone after returning to the original task
    await page.waitForFunction(() => !document.getElementById("dp-back"), {
      timeout: 2_000,
    });
  });

  it("does not convert short task ID prefixes into task reference links", async () => {
    // Update Task A description to use a short prefix that should remain plain text.
    await fetch(`${refApi}/${taskAId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        description: `Short ref: #${taskBId.slice(0, 8)}`,
      }),
    });

    await waitForTaskOnBoardLocal(taskAId);

    await page.locator(`[data-task-id="${taskAId}"]`).click();
    await page.waitForSelector("#detail-panel");

    const shortLinkCount = await page
      .locator(`a[data-task-ref="${taskBId.slice(0, 8)}"]`)
      .count();
    expect(shortLinkCount).toBe(0);
    const previewText = await page.textContent("#dp-desc-preview");
    expect(previewText ?? "").toContain(`#${taskBId.slice(0, 8)}`);
  });

  it("supports multiple jump levels (A → B → A via task ref in B description)", async () => {
    // Add a back-reference in Task B to Task A
    await fetch(`${refApi}/${taskBId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: `Back-ref to Alpha: #${taskAId}` }),
    });

    await fetch(`${refApi}/${taskAId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: `See also: #${taskBId}` }),
    });

    // Start at Task A deterministically. The old dance (waitForTaskOnBoardLocal,
    // close any open panel, wait for the container to unmount, then click the
    // card) depended on which panel the previous spec left open, and the card
    // click could land while that panel was still there — the click was
    // swallowed and the 5 s anchor wait then failed. A deep link opens the task
    // directly, which is what the URL is for now.
    await openTaskDeepLinked(taskAId, "Task Alpha");

    // Jump A → B. Wait for the anchor to EXIST before clicking: the panel
    // re-renders on live updates, and a click that lands before the anchor is
    // in the DOM is silently lost, which then burns the assertion's timeout
    // (measured: instrumenting a round-trip before the click made this spec
    // pass every time). `force` skips only Playwright's stability wait.
    await clickUntilTitle(`a[data-task-ref="${taskBId}"]`, "Task Beta");

    // Jump B → A (second level)
    await clickUntilTitle(`a[data-task-ref="${taskAId}"]`, "Task Alpha");

    // Back button should exist (history has 2 entries: A → B → A, so "back" goes to B)
    const backVisible = await page.isVisible("#dp-back");
    expect(backVisible).toBe(true);

    // Clicking back should go to Task B. Wait for the button first, for the
    // same reason as the anchors above; `force` skips only the stability wait.
    await page.waitForSelector("#dp-back", { timeout: CONTENT_WAIT_MS });
    await page.click("#dp-back", { force: true });
    await page.waitForFunction(
      () =>
        (document.getElementById("dp-title") as HTMLInputElement | null)
          ?.value === "Task Beta",
      { timeout: CONTENT_WAIT_MS },
    );

    // Clicking back again should go to Task A
    await page.waitForSelector("#dp-back", { timeout: CONTENT_WAIT_MS });
    await page.click("#dp-back", { force: true });
    await page.waitForFunction(
      () =>
        (document.getElementById("dp-title") as HTMLInputElement | null)
          ?.value === "Task Alpha",
      { timeout: CONTENT_WAIT_MS },
    );

    // Back button should be gone now (empty history)
    await page.waitForFunction(() => !document.getElementById("dp-back"), {
      timeout: 2_000,
    });
    // Waits: the four anchors above were 5 s each, which measured the gate's
    // load rather than the panel (ticket o870o58w — this spec failed under the
    // 5-lane gate in a commit that touched nothing here, then passed alone).
    // They use the shared CONTENT_WAIT_MS budget now, and this spec's own
    // ceiling covers four of them plus the deep link. NOTHING here is
    // loosened — every anchor still asserts the exact title/panel state.
  }, 120_000);

  // ── Task reference navigation ──────────────────────────────────────────────
});
