import React from "react";
import { FilterChip } from "../primitives";
import type { V2Filter } from "./types";
import { V2_FILTERS } from "./utils";

export interface V2FilterBarProps {
  filter: V2Filter;
  onFilterChange: (filter: V2Filter) => void;
  filtersActive: boolean;
  resultCountText: string;
  onClear: () => void;
}

export function V2FilterBar({
  filter,
  onFilterChange,
  filtersActive,
  resultCountText,
  onClear,
}: V2FilterBarProps) {
  return (
    <div className="v2-filterbar" role="toolbar" aria-label="Filters">
      {V2_FILTERS.map((entry) => (
        <FilterChip
          key={entry.id}
          label={entry.label}
          tone={entry.tone}
          active={filter === entry.id}
          onToggle={() => onFilterChange(entry.id)}
        />
      ))}
      <button
        type="button"
        className={
          filtersActive ? "v2-filter-clear is-on" : "v2-filter-clear"
        }
        onClick={onClear}
      >
        Clear
      </button>
      <span className="v2-result-count" aria-live="polite">
        {resultCountText}
      </span>
    </div>
  );
}
