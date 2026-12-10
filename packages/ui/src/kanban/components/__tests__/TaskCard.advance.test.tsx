import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TaskCard, nextLaneStatus, nextLaneLabel } from "../TaskCard";
import type { Task, Column, TaskStatus } from "../../types";

/**
 * Ticket 302e9cab — "On task hover next stage".
 *
 * A hover-revealed chevron at the card's right moves the ticket to the
 * NEXT lane (backlog > todo > in-progress > review > done; ticket
 * 18fae126 made review advance into done). It reuses the
 * board's existing column-drop status path (wired as `onAdvanceTask` —
 * no second write path), keeps its 22px box reserved so the card rect
 * never shifts, and stays invisible to touch pointers.
 */

function col(id: TaskStatus): Column {
  return { id, label: id, color: "#888", accent: "#888" };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-under-test",
    title: "Advance me",
    status: "todo",
    ...overrides,
  };
}

function renderCard(task: Task, status: TaskStatus, extra: object = {}) {
  return render(
    <TaskCard
      task={task}
      col={col(status)}
      allTasks={[task]}
      onOpen={vi.fn()}
      onDragStart={vi.fn()}
      {...extra}
    />,
  );
}

describe("nextLaneStatus", () => {
  it("walks backlog > todo > in-progress > review > done, then stops", () => {
    expect(nextLaneStatus("backlog")).toBe("todo");
    expect(nextLaneStatus("todo")).toBe("in-progress");
    expect(nextLaneStatus("in-progress")).toBe("review");
    expect(nextLaneStatus("review")).toBe("done");
    expect(nextLaneStatus("done")).toBeNull();
  });

  it("names the destination lane for the accessible label", () => {
    expect(nextLaneLabel("todo")).toBe("In Progress");
    expect(nextLaneLabel("backlog")).toBe("Todo");
    expect(nextLaneLabel("in-progress")).toBe("Review");
    expect(nextLaneLabel("review")).toBe("Done");
    expect(nextLaneLabel("done")).toBeNull();
  });
});

describe("TaskCard advance control", () => {
  it("renders a labelled control pointing at the next lane", () => {
    renderCard(makeTask(), "todo", { onAdvanceTask: vi.fn() });
    const btn = screen.getByRole("button", { name: "Move to In Progress" });
    expect(btn).toHaveAttribute("data-role", "advance-task");
    expect(btn).toHaveAttribute("data-next-status", "in-progress");
  });

  it("calls the board's status path with (taskId, nextStatus) and never opens the card", () => {
    const onAdvanceTask = vi.fn();
    const onOpen = vi.fn();
    render(
      <TaskCard
        task={makeTask()}
        col={col("backlog")}
        allTasks={[makeTask()]}
        onOpen={onOpen}
        onDragStart={vi.fn()}
        onAdvanceTask={onAdvanceTask}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Move to Todo" }));
    expect(onAdvanceTask).toHaveBeenCalledTimes(1);
    expect(onAdvanceTask).toHaveBeenCalledWith("task-under-test", "todo");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("renders a Move-to-Done control on the review lane (ticket 18fae126)", () => {
    const onAdvanceTask = vi.fn();
    const onOpen = vi.fn();
    render(
      <TaskCard
        task={makeTask()}
        col={col("review")}
        allTasks={[makeTask()]}
        onOpen={onOpen}
        onDragStart={vi.fn()}
        onAdvanceTask={onAdvanceTask}
      />,
    );
    const btn = screen.getByRole("button", { name: "Move to Done" });
    expect(btn).toHaveAttribute("data-role", "advance-task");
    expect(btn).toHaveAttribute("data-next-status", "done");
    fireEvent.click(btn);
    expect(onAdvanceTask).toHaveBeenCalledTimes(1);
    expect(onAdvanceTask).toHaveBeenCalledWith("task-under-test", "done");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("renders nothing on the terminal done lane", () => {
    const { container } = renderCard(makeTask(), "done", {
      onAdvanceTask: vi.fn(),
    });
    expect(
      container.querySelector('[data-role="advance-task"]'),
    ).not.toBeInTheDocument();
  });

  it("renders nothing when the board passes no status path (backward compatible)", () => {
    const { container } = renderCard(makeTask(), "todo");
    expect(
      container.querySelector('[data-role="advance-task"]'),
    ).not.toBeInTheDocument();
  });

  it("renders on the full-card layout — the compact branch is gone (6e927e14)", () => {
    // Owner order 2026-11-21 (ticket 6e927e14908f0cc28c89106657b0bd): the
    // single-row compact variant no longer exists, so every non-done lane
    // renders the full card and the advance control must be there.
    const { container } = renderCard(makeTask(), "in-progress", {
      onAdvanceTask: vi.fn(),
    });
    expect(
      screen.getByRole("button", { name: "Move to Review" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector("article.task-card"),
    ).not.toHaveAttribute("data-compact");
  });

  it("tints the chevron with the destination lane color when provided", () => {
    renderCard(makeTask(), "todo", {
      onAdvanceTask: vi.fn(),
      advanceColor: "var(--t-accent)",
    });
    const btn = screen.getByRole("button", { name: "Move to In Progress" });
    expect(btn.getAttribute("style") ?? "").toContain("--task-advance-color");
  });

  it("is a keyboard-focusable button that cannot start a drag", () => {
    renderCard(makeTask(), "todo", { onAdvanceTask: vi.fn() });
    const btn = screen.getByRole("button", { name: "Move to In Progress" });
    expect(btn.tagName).toBe("BUTTON");
    expect(btn).toHaveAttribute("draggable", "false");
    btn.focus();
    expect(document.activeElement).toBe(btn);
  });
});

const cssPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../kanban.css",
);

/**
 * PORTED (P13.1): the contract below no longer regexes `kanban.css` as
 * file text. The shipped stylesheet is injected into the rendered
 * document; the box assertions read the RENDERED button through
 * `getComputedStyle`, and the reveal-gate / focus-ring assertions read
 * parsed `CSSStyleRule`s out of the live CSSOM (jsdom cannot activate
 * `:hover`/`:focus-visible` on an element, so those two states are
 * asserted on the browser-parsed rule rather than as source text — a
 * rule the CSS parser rejects can no longer satisfy them).
 */
beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = readFileSync(cssPath, "utf-8");
  document.head.appendChild(style);
});

/** Every parsed style rule, with whether it sits inside a hover-gated media
 * block and the media condition text of its enclosing block ("" at top level). */
function styleRules(): Array<{
  rule: CSSStyleRule;
  hoverGated: boolean;
  media: string;
}> {
  const out: Array<{ rule: CSSStyleRule; hoverGated: boolean; media: string }> = [];
  const walk = (rules: CSSRuleList, hoverGated: boolean, media: string) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) out.push({ rule, hoverGated, media });
      else if (rule instanceof CSSMediaRule) {
        walk(
          rule.cssRules,
          hoverGated || /hover:\s*hover/.test(rule.conditionText),
          rule.conditionText,
        );
      } else if (rule instanceof CSSSupportsRule) {
        walk(rule.cssRules, hoverGated, media);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) walk(sheet.cssRules, false, "");
  return out;
}

function selectorList(rule: CSSStyleRule): string[] {
  return rule.selectorText.split(",").map((s) => s.trim());
}

describe("advance control box + reveal contract (302e9cab)", () => {
  it("reserves its box at rest (opacity-only reveal, never display/visibility)", () => {
    renderCard(makeTask(), "todo", { onAdvanceTask: vi.fn() });
    const btn = screen.getByRole("button", { name: "Move to In Progress" });
    const cs = getComputedStyle(btn);
    expect(cs.opacity).toBe("0");
    expect(cs.minWidth).toBe("22px");
    expect(cs.minHeight).toBe("22px");
    // Never display/visibility: the box must stay in flow at rest.
    expect(cs.display).not.toBe("none");
    expect(cs.visibility).not.toBe("hidden");
  });

  it("reveals with the SHARED card-action contract, hover-gated (owner, 2026-12-10)", () => {
    // The reveal is no longer the chevron's own rule: every action in the card
    // cluster shares `.kb-task-action` (look + reveal), so the guard follows the
    // contract to its one home. The selector must still sit inside a hover media
    // gate — a bare `.task-card:hover …` rule sticky-reveals on first tap.
    const reveals = styleRules().filter(({ rule }) =>
      selectorList(rule).some((sel) => sel.includes(".task-card:hover .kb-task-action")),
    );
    const gated = reveals.find(
      ({ rule, hoverGated }) =>
        hoverGated && rule.style.getPropertyValue("opacity") === "1",
    );
    expect(gated, "card-hover reveal must sit inside @media (hover: hover)").toBeTruthy();
    const ungated = reveals.filter(({ hoverGated }) => !hoverGated);
    expect(ungated, "no ungated card-hover reveal allowed").toEqual([]);

    // …and the advance class itself no longer paints a look of its own: that is
    // the whole point of "one consistent cluster".
    const ownLook = styleRules().filter(
      ({ rule }) =>
        selectorList(rule).includes(".task-card-advance") &&
        (rule.style.getPropertyValue("background") !== "" ||
          rule.style.getPropertyValue("border-radius") !== ""),
    );
    expect(ownLook, "the chevron must not define its own box/colour").toEqual([]);
  });

  it("keeps the keyboard focus ring on the shared action class", () => {
    const focusRule = styleRules().find(({ rule }) =>
      selectorList(rule).includes(".kb-task-action:focus-visible"),
    );
    expect(focusRule, ".kb-task-action:focus-visible rule must exist").toBeTruthy();
    expect(focusRule!.rule.style.getPropertyValue("opacity")).toBe("1");
  });

  /**
   * MOBILE-KANBAN M1 (ticket k2x2agpos66jpsggi1owj1er): phones render the
   * BOARD, so the hover reveal — gated to hover-capable pointers — never fires
   * there. The shared coarse-pointer branch is what keeps "existing move/status
   * controls keep working" true on a phone.
   */
  it("stays visible and tappable on touch through the shared branch", () => {
    const touch = styleRules().find(
      ({ rule, media }) =>
        selectorList(rule).includes(".kb-task-action") &&
        /hover:\s*none|pointer:\s*coarse/.test(media),
    );
    expect(touch, "the coarse-pointer reveal must exist for touch devices").toBeTruthy();
    expect(touch!.rule.style.getPropertyValue("opacity")).toBe("0.6");
    expect(touch!.rule.style.getPropertyValue("pointer-events")).toBe("auto");
  });
});
