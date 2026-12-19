/**
 * Lane height contract (owner bug freexczpmuqzcvzxdtgimm2o): the kanban lane
 * container must fill 100% of the viewport below the board header — no bottom
 * gutter, no clipped lane, no vertical page scroll.
 *
 * Pins the two declarations the fix relies on in the shared stylesheet/board:
 *   - `#kanban-board` keeps `min-height: 0` so its height is bounded by the
 *     flex parent (viewport minus header), never by tall lane content;
 *   - the board carries no bottom padding (`16px 20px 0`), so `.board-column`
 *     (height: 100%) reaches the viewport bottom instead of stopping 16px
 *     short (which read as a cut-off lane container).
 *
 * Non-vacuity: restoring the old `16px 20px` padding or dropping
 * `min-height: 0` fails this test; the live geometric counterpart is
 * packages/cli/tests/playwright/dashboard-smoke.test.ts and the hosted
 * kanban-board-layout-contract.spec.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(resolve(here, "../kanban.css"), "utf-8");
const BOARD_SRC = readFileSync(
  resolve(here, "../components/KanbanBoard.tsx"),
  "utf-8",
);

function decls(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = [...CSS.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g"))];
  expect(blocks.length, `missing rule ${selector}`).toBeGreaterThan(0);
  return blocks[blocks.length - 1][1];
}

describe("kanban lane fills the full viewport height (freexczpmuqzcvzxdtgimm2o)", () => {
  it("the board is flex-bounded, not content-sized", () => {
    const board = decls("#kanban-board");
    expect(board).toMatch(/min-height\s*:\s*0\s*;/);
    expect(board).toMatch(/overflow-y\s*:\s*hidden\s*;/);
  });

  it("the board has no bottom gutter below the lanes", () => {
    expect(BOARD_SRC).toContain('padding: "16px 20px 0"');
    expect(BOARD_SRC).not.toContain('padding: "16px 20px"');
    expect(BOARD_SRC).toContain("minHeight: 0");
  });
});
