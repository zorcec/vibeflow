import React, { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { cn } from "../../primitives";
import {
  useFloatingPosition,
  type FloatingAlign,
  type FloatingSide,
} from "./floating";

export interface PopoverProps {
  trigger: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible name for the popup (role=dialog). */
  label: string;
  children: ReactNode;
  side?: FloatingSide;
  align?: FloatingAlign;
  className?: string;
}

/** Popover — anchored non-modal panel; Escape/outside click dismiss. */
export function Popover({
  trigger,
  open,
  onOpenChange,
  label,
  children,
  side = "bottom",
  align = "end",
  className,
}: PopoverProps) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const position = useFloatingPosition(
    open,
    triggerRef.current,
    popupRef,
    { side, align },
  );

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (popupRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onOpenChange(false);
      const focusable = triggerRef.current?.querySelector<HTMLElement>(
        "button, [href], input, select, textarea, [tabindex]",
      );
      focusable?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    const raf = requestAnimationFrame(() => {
      popupRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onOpenChange]);

  return (
    <>
      <span
        ref={triggerRef}
        className="v2-popover-trigger"
        onClick={() => onOpenChange(!open)}
      >
        {trigger}
      </span>
      {open ? (
        <div
          ref={popupRef}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          data-role="v2-popover"
          className={cn("v2-popover", className)}
          style={{
            left: position?.left ?? -9999,
            top: position?.top ?? -9999,
            visibility: position ? "visible" : "hidden",
          }}
        >
          {children}
        </div>
      ) : null}
    </>
  );
}
