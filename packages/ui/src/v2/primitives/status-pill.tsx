import React from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../primitives";
import { V2_TONE_CLASS, type V2Tone } from "./tone";

export interface StatusPillProps extends HTMLAttributes<HTMLSpanElement> {
  tone: V2Tone;
  dot?: boolean;
  children: ReactNode;
}

/** StatusPill — read-only status chip driven by the status tone tokens. */
export function StatusPill({
  tone,
  dot = true,
  className,
  children,
  ...rest
}: StatusPillProps) {
  return (
    <span
      className={cn("v2-status-pill", V2_TONE_CLASS[tone], className)}
      {...rest}
    >
      {dot ? <span aria-hidden="true" className="v2-status-pill-dot" /> : null}
      {children}
    </span>
  );
}
