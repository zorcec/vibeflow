import React from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../primitives";
import type { V2Tone } from "./tone";

export type BadgeTone = V2Tone | "neutral";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: "sm" | "md";
  dot?: boolean;
  children: ReactNode;
}

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: "v2-badge-neutral",
  slate: "v2-badge-slate",
  accent: "v2-badge-accent",
  warn: "v2-badge-warn",
  violet: "v2-badge-violet",
  ok: "v2-badge-ok",
  danger: "v2-badge-danger",
};

export function Badge({
  tone = "neutral",
  size = "md",
  dot = false,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={cn("v2-badge", TONE_CLASS[tone], size === "sm" && "v2-badge-sm", className)}
      {...rest}
    >
      {dot ? <span aria-hidden="true" className="v2-badge-dot" /> : null}
      {children}
    </span>
  );
}
