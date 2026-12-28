import React from "react";
import { cn } from "../../primitives";
import type { V2UserTone } from "./tone";

export interface AvatarProps {
  name: string;
  initials: string;
  tone?: V2UserTone;
  size?: "sm" | "md" | "lg";
  /** Decorative inside an already-labelled row. */
  decorative?: boolean;
  className?: string;
}

export function Avatar({
  name,
  initials,
  tone = "blue",
  size = "md",
  decorative = false,
  className,
}: AvatarProps) {
  return (
    <span
      className={cn(
        "v2-avatar",
        `v2-tone-${tone}`,
        size === "sm" && "v2-avatar-sm",
        size === "lg" && "v2-avatar-lg",
        className,
      )}
      title={decorative ? undefined : name}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative ? "true" : undefined}
    >
      {initials}
    </span>
  );
}
