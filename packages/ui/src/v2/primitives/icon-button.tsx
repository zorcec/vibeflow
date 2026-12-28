import React, { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../primitives";

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children"> {
  /** Accessible name — the button has no visible text. */
  label: string;
  size?: "sm" | "md";
  active?: boolean;
  variant?: "ghost" | "primary";
  type?: "button" | "submit" | "reset";
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      label,
      size = "md",
      active = false,
      variant = "ghost",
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
        aria-label={label}
        aria-pressed={active || undefined}
        className={cn(
          "v2-icon-btn",
          variant === "primary" && "v2-icon-btn-primary",
          active && "v2-icon-btn-active",
          size === "sm" && "v2-icon-btn-sm",
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    );
  },
);
