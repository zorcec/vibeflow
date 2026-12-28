import React, {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { ReactElement, ReactNode } from "react";
import { cn } from "../../primitives";
import { useFloatingPosition, type FloatingSide } from "./floating";

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: FloatingSide;
  delay?: number;
  disabled?: boolean;
  className?: string;
}

/** Tooltip — hover/focus hint with aria-describedby wiring. */
export function Tooltip({
  content,
  children,
  side = "top",
  delay = 300,
  disabled = false,
  className,
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const position = useFloatingPosition(open, anchorRef.current, popupRef, {
    side,
    align: "center",
  });

  useEffect(() => {
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  if (disabled) return <>{children}</>;

  const clearTimer = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };
  const showSoon = () => {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      setOpen(true);
    }, delay);
  };
  const hide = () => {
    clearTimer();
    setOpen(false);
  };

  let trigger: ReactNode = children;
  if (isValidElement(children)) {
    const element = children as ReactElement<Record<string, unknown>>;
    trigger = cloneElement(element, {
      "aria-describedby": tooltipId,
    });
  }

  return (
    <>
      <span
        ref={anchorRef}
        className="v2-tooltip-anchor"
        onPointerEnter={showSoon}
        onPointerLeave={hide}
        onFocus={() => {
          clearTimer();
          setOpen(true);
        }}
        onBlur={hide}
      >
        {trigger}
      </span>
      {open ? (
        <div
          ref={popupRef}
          id={tooltipId}
          role="tooltip"
          data-role="v2-tooltip"
          className={cn("v2-tooltip", className)}
          style={{
            left: position?.left ?? -9999,
            top: position?.top ?? -9999,
            visibility: position ? "visible" : "hidden",
          }}
        >
          {content}
        </div>
      ) : null}
    </>
  );
}
