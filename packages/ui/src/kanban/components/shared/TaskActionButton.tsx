import React from "react";

/**
 * The board's one action button for card/row affordances (owner, 2026-12-10:
 * "all of it should have 100% consistent look and feel … it should be a common
 * component").
 *
 * WHY THIS EXISTS: the copy-id pill, the advance-to-next-lane chevron and the
 * send-to-agent trigger each grew their own box, colour, hover and focus rules,
 * so the same row of controls read as three different widgets — and every new
 * action meant another chance to diverge. The look and the reveal contract now
 * live in ONE place (`.kb-task-action` in kanban.css), and every action in a
 * card's cluster renders this component.
 *
 * CONTRACT (all of it in the stylesheet, none of it here):
 *   - 22 px in-flow box, radius 6, faint glyph, lit `--t-hover` well on hover;
 *   - reveal is OPACITY ONLY and gated to hover-capable pointers, so the card's
 *     rect never shifts and the button never leaves the tab order;
 *   - touch/coarse pointers get it visible and tappable;
 *   - suppressed mid-drag (a card being dragged must not fire an action).
 *
 * `alwaysVisible` is the escape hatch for the same control OUTSIDE a hover
 * context (the detail panel's header twin): same look, no reveal.
 */
export interface TaskActionButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  /** Identity/modifier classes (e.g. `task-card-advance`) appended after the shared one. */
  actionClassName?: string;
  /** Render the shared LOOK without the reveal contract (panel headers). */
  alwaysVisible?: boolean;
  /** Extra inline style merged last, for geometry a host must own (e.g. size). */
  style?: React.CSSProperties;
}

export const TaskActionButton = React.forwardRef<
  HTMLButtonElement,
  TaskActionButtonProps
>(function TaskActionButton(
  { actionClassName, alwaysVisible = false, style, children, ...rest },
  ref,
): React.ReactElement {
  const className = [
    "kb-task-action",
    alwaysVisible ? "kb-task-action--always" : null,
    actionClassName ?? null,
  ]
    .filter((part) => part !== null)
    .join(" ");
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      className={className}
      // Drag-safe by construction: every action in a card's cluster sits inside
      // the card article, so a mousedown that reached the card would start a
      // drag instead of pressing the button.
      draggable={false}
      style={style}
    >
      {children}
    </button>
  );
});
