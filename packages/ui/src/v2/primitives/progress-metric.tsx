import React from "react";
import { cn } from "../../primitives";

export interface ProgressMetricProps {
  /** Completed child count. */
  done: number;
  /** Total child count; 0 renders the neutral dash slot. */
  total: number;
  /** Accessible label override; defaults to "done of total subtasks". */
  label?: string;
  /** Strong text followed by a muted suffix (used by meta grid). */
  suffix?: string;
  className?: string;
}

export function ProgressMetric({
  done,
  total,
  label,
  suffix,
  className,
}: ProgressMetricProps) {
  if (total <= 0) {
    return (
      <span className={cn("v2-progress-metric", className)} aria-hidden="true">
        <span className="v2-progress-dash">—</span>
      </span>
    );
  }
  const safeDone = Math.max(0, Math.min(done, total));
  const pct = Math.round((safeDone / total) * 100);
  const accessible = label ?? `${safeDone} of ${total} subtasks`;
  if (suffix !== undefined) {
    return (
      <span
        className={cn("v2-progress-metric", className)}
        role="img"
        aria-label={accessible}
        title={accessible}
      >
        <span className="v2-progress-num">{safeDone}/{total}</span>
        <span className="v2-progress-dash">{suffix}</span>
      </span>
    );
  }
  return (
    <span
      className={cn("v2-progress-metric", className)}
      role="img"
      aria-label={accessible}
      title={accessible}
    >
      <span className="v2-progress-track" aria-hidden="true">
        <span className="v2-progress-fill" style={{ width: `${pct}%` }} />
      </span>
      <span className="v2-progress-num">{safeDone}/{total}</span>
    </span>
  );
}
