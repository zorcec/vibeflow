import React from "react";
import type { ReactNode } from "react";
import { cn } from "../../primitives";

export interface EmptyStateAction {
  label: ReactNode;
  onClick: () => void;
}

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  action?: EmptyStateAction;
  icon?: ReactNode;
  tone?: "default" | "error";
  className?: string;
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  tone = "default",
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "v2-empty-state",
        tone === "error" && "v2-empty-state-error",
        className,
      )}
      role={tone === "error" ? "alert" : undefined}
      data-role="v2-empty-state"
    >
      {icon}
      <strong className="v2-empty-state-title">{title}</strong>
      {description ? (
        <p className="v2-empty-state-desc">{description}</p>
      ) : null}
      {action ? (
        <button
          type="button"
          className="v2-empty-state-action"
          onClick={action.onClick}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
