import React, { useRef, type RefObject } from "react";
import { cn } from "../../primitives";
import { V2_TONE_CLASS, type V2Tone } from "./tone";

export interface LanePagerItem {
  id: string;
  label: string;
  count: number | string;
  tone: V2Tone;
}

export interface LanePagerProps {
  items: readonly LanePagerItem[];
  value: string;
  onValueChange: (id: string) => void;
  /** Lane highlighted while a pointer drag hovers this bar. */
  dropId?: string | null;
  "aria-label"?: string;
  className?: string;
  containerRef?: RefObject<HTMLDivElement | null>;
}

/** LanePager — scrollable lane tab strip (mobile kanban pager). */
export function LanePager({
  items,
  value,
  onValueChange,
  dropId = null,
  "aria-label": ariaLabel = "Lanes",
  className,
  containerRef,
}: LanePagerProps) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const setRef = (node: HTMLDivElement | null) => {
    localRef.current = node;
    if (containerRef) containerRef.current = node;
  };

  const move = (delta: number) => {
    const index = items.findIndex((item) => item.id === value);
    const next = items[(index + delta + items.length) % items.length];
    if (!next) return;
    onValueChange(next.id);
    requestAnimationFrame(() => {
      const el = localRef.current?.querySelector<HTMLButtonElement>(
        `[data-v2-lane-tab="${next.id}"]`,
      );
      el?.focus();
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };

  return (
    <div
      ref={setRef}
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className={cn("v2-lane-tabs", className)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          move(1);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          move(-1);
        } else if (event.key === "Home") {
          event.preventDefault();
          onValueChange(items[0].id);
        } else if (event.key === "End") {
          event.preventDefault();
          onValueChange(items[items.length - 1].id);
        }
      }}
    >
      {items.map((item) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            data-v2-lane-tab={item.id}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={cn(
              "v2-lane-tab",
              V2_TONE_CLASS[item.tone],
              dropId === item.id && "is-drop-tab",
            )}
            onClick={() => onValueChange(item.id)}
          >
            <span aria-hidden="true" className="v2-lane-dot" />
            {item.label}
            <span className="v2-tab-count">{item.count}</span>
          </button>
        );
      })}
    </div>
  );
}
