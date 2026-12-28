import React from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "../../primitives";

export interface TagProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  children: ReactNode;
  removable?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
}

export function Tag({
  children,
  removable = false,
  onRemove,
  removeLabel,
  className,
  ...rest
}: TagProps) {
  return (
    <span className={cn("v2-tag", className)} {...rest}>
      {children}
      {removable && onRemove ? (
        <button
          type="button"
          className="v2-tag-remove"
          aria-label={removeLabel ?? `Remove ${String(children)}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <X aria-hidden="true" className="v2-ic v2-ic-xs" />
        </button>
      ) : null}
    </span>
  );
}
