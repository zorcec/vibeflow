import React from "react";
import { cn } from "../../primitives";
import type { Priority } from "../../kanban/types";
import {
  V2_PRIORITY_TONE_CLASS,
  type V2PriorityLevel,
} from "./tone";

const PRIORITY_LEVEL: Record<Priority, V2PriorityLevel> = {
  Critical: "P0",
  High: "P1",
  Medium: "P2",
  Low: "P3",
};

export interface PriorityChipProps {
  priority?: Priority;
  /** Short display label (defaults to P0-P3). */
  label?: string;
  className?: string;
  title?: string;
}

/**
 * PriorityChip — compact P0-P3 token chip.
 * The canonical `Priority` union maps to the prototype's P0-P3 display
 * vocabulary in this one place (adapters never re-implement it).
 */
export function PriorityChip({
  priority = "Medium",
  label,
  className,
  title,
}: PriorityChipProps) {
  const level = PRIORITY_LEVEL[priority] ?? "P2";
  const text = label ?? level;
  return (
    <span
      title={title ?? `Priority ${level}`}
      className={cn("v2-prio", V2_PRIORITY_TONE_CLASS[level], className)}
      data-priority={level}
    >
      {text}
    </span>
  );
}

/** Export the canonical mapping for kanban selects and adapters. */
export { PRIORITY_LEVEL };
