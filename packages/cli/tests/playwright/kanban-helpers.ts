/**
 * Shared helpers for Kanban Playwright tests.
 * Extracted to avoid duplication across split test files.
 */
import type { Page } from "playwright";

export async function openAddTask(page: Page, columnId: string) {
  await page.click(`[data-column-id='${columnId}'] button[title^='Add task']`);
  await page.waitForSelector("#detail-panel.open");
}

export async function openTaskByTitle(page: Page, title: string) {
  // Case-insensitive on both sides: a caller may pass any casing, so a title
  // that differs only in case still resolves (the stronger of the two shapes
  // that used to be copy-pasted per file).
  await page.evaluate((taskTitle) => {
    const needle = taskTitle.toLowerCase();
    const card = [...document.querySelectorAll("#kanban-board article.task-card")]
      .find((candidate) => (candidate.textContent ?? "").toLowerCase().includes(needle)) as HTMLElement | undefined;
    card?.click();
  }, title);
  await page.waitForSelector("#detail-panel.open");
}

export async function openActivityTab(page: Page) {
  await page.click("#dp-tab-activity");
  await page.waitForSelector("#dp-activity-pane:not([style*='none'])");
}

export async function openFilesTab(page: Page) {
  await page.click("#dp-tab-files");
  await page.waitForSelector("#dp-files-pane:not([style*='none'])");
}

export async function focusDescriptionEditor(page: Page) {
  const hasTextarea = await page.locator("#dp-desc").count();
  if (hasTextarea > 0) return;
  await page.click("#dp-desc-preview");
  await page.waitForSelector("#dp-desc", { timeout: 5_000 });
}

export async function closePanelIfOpen(page: Page) {
  const closeCount = await page.locator("#dp-close").count();
  if (closeCount === 0) return;
  await page.click("#dp-close");
  await page.waitForFunction(() => !document.getElementById("detail-panel"), { timeout: 5_000 }).catch(() => {});
}

/**
 * Wait for a task to appear on the kanban board via WebSocket live update.
 * Falls back to page.reload() if the task doesn't appear within timeout.
 */
export async function waitForTaskOnBoard(page: Page, titleOrId: string, timeout = 8_000) {
  const appeared = await page.waitForFunction(
    (idOrTitle) => {
      if (document.querySelector(`[data-task-id="${idOrTitle}"]`)) return true;
      return [...document.querySelectorAll("#kanban-board article.task-card")]
        .some(c => c.textContent?.includes(idOrTitle));
    },
    titleOrId,
    { timeout },
  ).catch(() => false);
  if (appeared) return;

  // Fallback: reload if WS didn't deliver
  await page.reload();
  await page.waitForSelector("#kanban-board");
  await page.waitForFunction(
    (idOrTitle) => {
      if (document.querySelector(`[data-task-id="${idOrTitle}"]`)) return true;
      return [...document.querySelectorAll("#kanban-board article.task-card")]
        .some(c => c.textContent?.includes(idOrTitle));
    },
    titleOrId,
    { timeout: 8_000 },
  );
}

/**
 * Dispatch a complete drag sequence (dragstart → dragover → drop → dragend)
 * against the real board DOM. The helper is shared by the DnD surface specs;
 * each spec asserts the persisted server state (sortKey/status/links).
 */
export async function dispatchDrag(
  page: Page,
  sourceId: string,
  targetSelector: string,
  targetPosition: { x: number; y: number },
  targetIsColumn = false,
  aimAfterContentBand = false,
) {
  return page.evaluate(
    async (args) => {
      const {
        sourceId,
        targetSelector,
        targetPosition,
        targetIsColumn,
        aimAfterContentBand,
      } = args;
      const source = document.querySelector(
        `article[data-task-id="${sourceId}"]`,
      ) as HTMLElement;
      const target = document.querySelector(targetSelector) as HTMLElement;

      if (!source || !target) {
        return {
          error: "Elements not found",
          source: !!source,
          target: !!target,
        };
      }

      const sourceRect = source.getBoundingClientRect();
      let targetRect = target.getBoundingClientRect();

      const dt = new DataTransfer();
      dt.setData("text/plain", sourceId);
      dt.effectAllowed = "move";

      source.dispatchEvent(
        new DragEvent("dragstart", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: sourceRect.x + sourceRect.width / 2,
          clientY: sourceRect.y + sourceRect.height / 2,
        }),
      );

      // The board publishes its drag visuals one macrotask after dragstart, so
      // the make-child drop slot is only in the DOM after this await.
      let aimOffsetY = targetPosition.y;
      if (aimAfterContentBand) {
        await new Promise((r) => setTimeout(r, 50));
        targetRect = target.getBoundingClientRect();
        const slot = target.querySelector<HTMLElement>(
          '[data-role="empty-child-slot"]',
        );
        if (!slot) return { error: "no make-child drop slot during the drag" };
        aimOffsetY = slot.getBoundingClientRect().top - targetRect.y - 10;
      }

      target.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: targetRect.x + targetPosition.x,
          clientY: targetRect.y + aimOffsetY,
        }),
      );

      const column = targetIsColumn
        ? target
        : (target.closest("[data-column-id]") as HTMLElement);
      if (!column) return { error: "Column not found" };

      column.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: targetRect.x + targetPosition.x,
          clientY: targetRect.y + aimOffsetY,
        }),
      );

      source.dispatchEvent(
        new DragEvent("dragend", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );

      return { success: true };
    },
    {
      sourceId,
      targetSelector,
      targetPosition,
      targetIsColumn,
      aimAfterContentBand,
    },
  );
}
