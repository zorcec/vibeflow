import React, { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { cn } from "../../primitives";
import { V2_TONE_CLASS, type V2Tone } from "./tone";
import { useFloatingPosition } from "./floating";

export interface MenuItem {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  tone?: V2Tone;
  current?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onSelect?: () => void;
}

export interface MenuProps {
  open: boolean;
  /** Element or rect the menu anchors to (bottom-right aligned, flips on collision). */
  anchor: HTMLElement | DOMRect | null;
  onClose: () => void;
  items: readonly MenuItem[];
  /** Accessible menu name (e.g. "Move VF-1377"). */
  label: string;
  /** Optional group label at the top of the menu. */
  heading?: string;
  width?: number;
  className?: string;
}

/** Menu — fixed-positioned listbox-style action menu with roving focus. */
export function Menu({
  open,
  anchor,
  onClose,
  items,
  label,
  heading,
  width = 212,
  className,
}: MenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const previousFocus = useRef<Element | null>(null);
  const restoreFocus = useRef(false);
  const position = useFloatingPosition(open, anchor, menuRef, {
    side: "bottom",
    align: "end",
  });

  useEffect(() => {
    if (!open) {
      if (restoreFocus.current && previousFocus.current instanceof HTMLElement) {
        previousFocus.current.focus({ preventScroll: true });
      }
      restoreFocus.current = false;
      return;
    }
    previousFocus.current = document.activeElement;
    const id = requestAnimationFrame(() => {
      const root = menuRef.current;
      if (!root) return;
      const firstNonCurrent = root.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled]):not([aria-current="true"])',
      );
      (firstNonCurrent ?? root.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])'))?.focus();
    });
    const onPointerDown = (event: PointerEvent) => {
      const root = menuRef.current;
      if (!root) return;
      if (event.target instanceof Node && root.contains(event.target)) return;
      if (anchor instanceof Element && anchor.contains(event.target as Node)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, onClose, anchor]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const root = menuRef.current;
    if (!root) return;
    const nodes = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'),
    );
    if (nodes.length === 0) return;
    const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        nodes[(index + 1 + nodes.length) % nodes.length]?.focus();
        break;
      case "ArrowUp":
        event.preventDefault();
        nodes[(index - 1 + nodes.length) % nodes.length]?.focus();
        break;
      case "Home":
        event.preventDefault();
        nodes[0]?.focus();
        break;
      case "End":
        event.preventDefault();
        nodes[nodes.length - 1]?.focus();
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        restoreFocus.current = true;
        onClose();
        break;
      case "Tab":
        onClose();
        break;
      default:
        break;
    }
  };

  useLayoutEffect(() => {
    if (open && menuRef.current && !position) {
      menuRef.current.style.visibility = "hidden";
    } else if (menuRef.current) {
      menuRef.current.style.visibility = "visible";
    }
  }, [open, position]);

  if (!open) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      data-role="v2-menu"
      className={cn("v2-menu", className)}
      style={{
        left: position?.left ?? -9999,
        top: position?.top ?? -9999,
        width,
      }}
      onKeyDown={onKeyDown}
    >
      {heading ? <div className="v2-menu-label">{heading}</div> : null}
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.separatorBefore ? (
            <div className="v2-menu-sep" role="separator" />
          ) : null}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            aria-current={item.current ? "true" : undefined}
            data-v2-menu-item={item.id}
            className="v2-menu-item"
            onClick={() => {
              if (item.disabled) return;
              item.onSelect?.();
              onClose();
            }}
          >
            {item.tone ? (
              <span
                aria-hidden="true"
                className={cn("v2-lane-dot", V2_TONE_CLASS[item.tone])}
              />
            ) : (
              item.icon ?? null
            )}
            <span>{item.label}</span>
            {item.current ? (
              <span aria-hidden="true" className="v2-menu-check">
                ✓
              </span>
            ) : null}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}
