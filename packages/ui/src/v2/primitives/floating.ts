import { useLayoutEffect, useState, type RefObject } from "react";

export type FloatingSide = "top" | "right" | "bottom" | "left";
export type FloatingAlign = "start" | "center" | "end";

export interface FloatingOptions {
  side?: FloatingSide;
  align?: FloatingAlign;
  offset?: number;
  /** Desired popup width used for horizontal alignment before measurement. */
  width?: number;
}

interface Position {
  left: number;
  top: number;
}

const VIEWPORT_MARGIN = 8;

export function useFloatingPosition(
  open: boolean,
  anchor: HTMLElement | DOMRect | null,
  popupRef: RefObject<HTMLElement | null>,
  { side = "bottom", align = "end", offset = 6 }: FloatingOptions = {},
): Position | null {
  const [position, setPosition] = useState<Position | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor || !popupRef.current) {
      setPosition(null);
      return;
    }
    const measure = () => {
      const popup = popupRef.current;
      if (!popup) return;
      const a =
        typeof Element !== "undefined" && anchor instanceof Element
          ? anchor.getBoundingClientRect()
          : (anchor as DOMRect);
      const p = popup.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let top: number;
      if (side === "top") {
        top = a.top - p.height - offset;
        if (top < VIEWPORT_MARGIN) top = a.bottom + offset;
      } else if (side === "bottom") {
        top = a.bottom + offset;
        if (top + p.height > vh - VIEWPORT_MARGIN) {
          top = a.top - p.height - offset;
        }
      } else {
        top = a.top + a.height / 2 - p.height / 2;
      }
      top = Math.max(
        VIEWPORT_MARGIN,
        Math.min(top, vh - p.height - VIEWPORT_MARGIN),
      );

      let left: number;
      if (side === "left") {
        left = a.left - p.width - offset;
        if (left < VIEWPORT_MARGIN) left = a.right + offset;
      } else if (side === "right") {
        left = a.right + offset;
        if (left + p.width > vw - VIEWPORT_MARGIN) {
          left = a.left - p.width - offset;
        }
      } else if (align === "start") {
        left = a.left;
      } else if (align === "center") {
        left = a.left + a.width / 2 - p.width / 2;
      } else {
        left = a.right - p.width;
      }
      left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(left, Math.max(VIEWPORT_MARGIN, vw - p.width - VIEWPORT_MARGIN)),
      );

      setPosition((prev) =>
        prev && prev.left === left && prev.top === top ? prev : { left, top },
      );
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, anchor, popupRef, side, align, offset]);

  return position;
}
