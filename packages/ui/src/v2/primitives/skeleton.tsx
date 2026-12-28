import React from "react";
import { cn } from "../../primitives";

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
}

/** Skeleton — decorative loading placeholder; never exposes a name to AT. */
export function Skeleton({ width, height, radius, className }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("v2-skeleton", className)}
      style={{ width, height, borderRadius: radius }}
    />
  );
}
