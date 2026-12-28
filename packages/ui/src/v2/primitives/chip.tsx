import React, { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../primitives";
import { V2_TONE_CLASS, type V2Tone } from "./tone";

export interface ChipProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  /** Toggle buttons pass their pressed state; plain chips omit it. */
  pressed?: boolean;
  /** Optional leading status dot. */
  dotTone?: V2Tone;
  /** Optional trailing count badge. */
  count?: number | string;
  type?: "button" | "submit" | "reset";
  children: ReactNode;
}

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  {
    pressed,
    dotTone,
    count,
    type = "button",
    className,
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={pressed}
      className={cn("v2-chip", className)}
      {...rest}
    >
      {dotTone ? (
        <span
          aria-hidden="true"
          className={cn("v2-chip-dot", V2_TONE_CLASS[dotTone])}
        />
      ) : null}
      {children}
      {count !== undefined ? (
        <span className="v2-chip-count">{count}</span>
      ) : null}
    </button>
  );
});
