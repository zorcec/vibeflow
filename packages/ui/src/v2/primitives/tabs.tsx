import React, { useId, useRef } from "react";
import type { ReactNode } from "react";
import { cn } from "../../primitives";

export interface TabDefinition {
  id: string;
  label: ReactNode;
  panel: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  value: string;
  onValueChange: (value: string) => void;
  tabs: readonly TabDefinition[];
  /** `automatic` activates on arrow focus; `manual` requires Enter/Space. */
  activationMode?: "automatic" | "manual";
  orientation?: "horizontal" | "vertical";
  "aria-label"?: string;
  className?: string;
}

/** Tabs — roving-focus tablist with automatic or manual activation. */
export function Tabs({
  value,
  onValueChange,
  tabs,
  activationMode = "automatic",
  orientation = "horizontal",
  "aria-label": ariaLabel,
  className,
}: TabsProps) {
  const baseId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const enabled = tabs.filter((tab) => !tab.disabled);

  const focusTab = (id: string) => {
    const el = listRef.current?.querySelector<HTMLButtonElement>(
      `[data-v2-tab="${id}"]`,
    );
    el?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (enabled.length === 0) return;
    const currentId = (document.activeElement as HTMLElement | null)?.getAttribute(
      "data-v2-tab",
    );
    const index = enabled.findIndex((tab) => tab.id === (currentId ?? value));
    const move = (delta: number) => {
      const next = enabled[(index + delta + enabled.length) % enabled.length];
      if (!next) return;
      event.preventDefault();
      focusTab(next.id);
      if (activationMode === "automatic") onValueChange(next.id);
    };
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        move(1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        move(-1);
        break;
      case "Home":
        event.preventDefault();
        focusTab(enabled[0].id);
        if (activationMode === "automatic") onValueChange(enabled[0].id);
        break;
      case "End": {
        event.preventDefault();
        const last = enabled[enabled.length - 1];
        focusTab(last.id);
        if (activationMode === "automatic") onValueChange(last.id);
        break;
      }
      case "Enter":
      case " ":
        if (activationMode === "manual" && currentId) {
          event.preventDefault();
          onValueChange(currentId);
        }
        break;
      default:
        break;
    }
  };

  const active = tabs.find((tab) => tab.id === value);

  return (
    <div
      className={cn(
        "v2-tabs",
        orientation === "vertical" && "v2-tabs-vertical",
        className,
      )}
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        aria-orientation={orientation}
        className="v2-tablist"
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab) => {
          const selected = tab.id === value;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`${baseId}-tab-${tab.id}`}
              data-v2-tab={tab.id}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              disabled={tab.disabled}
              className="v2-tab"
              onClick={() => onValueChange(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-${active?.id ?? ""}`}
        aria-labelledby={`${baseId}-tab-${active?.id ?? ""}`}
        className="v2-tabpanel"
        tabIndex={0}
      >
        {active?.panel}
      </div>
    </div>
  );
}
