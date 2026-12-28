import React from "react";
import { cn } from "../../primitives";
import { Chip } from "./chip";
import { V2_TONE_CLASS, type V2Tone } from "./tone";

export interface FilterChipProps {
  /** Visible label — also the accessible name. */
  label: string;
  active: boolean;
  /** Optional status dot; omit for plain text filters. */
  tone?: V2Tone;
  count?: number | string;
  disabled?: boolean;
  onToggle: () => void;
  className?: string;
}

/** FilterChip — a single-select toolbar toggle with `aria-pressed`. */
export function FilterChip({
  label,
  active,
  tone,
  count,
  disabled,
  onToggle,
  className,
}: FilterChipProps) {
  return (
    <Chip
      pressed={active}
      count={count}
      disabled={disabled}
      onClick={onToggle}
      className={cn(className)}
    >
      {tone ? (
        <span
          aria-hidden="true"
          className={cn("v2-chip-dot", V2_TONE_CLASS[tone])}
        />
      ) : null}
      {label}
    </Chip>
  );
}
