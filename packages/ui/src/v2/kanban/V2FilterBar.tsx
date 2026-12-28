import React, { useMemo, useState } from "react";
import { Filter, Trash2 } from "lucide-react";
import {
  Button,
  Checkbox,
  Dialog,
  FilterChip,
  Popover,
  Select,
} from "../primitives";
import type { TaskStatus, TaskType, V2Filter, V2StatusFilter } from "./types";
import { V2_FILTERS, V2_STATUS_FILTERS } from "./utils";

export interface V2FilterBarProps {
  filter: V2Filter;
  onFilterChange: (filter: V2Filter) => void;
  filtersActive: boolean;
  resultCountText: string;
  onClear: () => void;
  /** Legacy status tabs (All / Todo / In Progress / Review), kept beside the chips. */
  statusFilter?: V2StatusFilter;
  onStatusFilterChange?: (status: V2StatusFilter) => void;
  statusCounts?: Partial<Record<TaskStatus, number>>;
  typeFilter?: TaskType | null;
  onTypeFilterChange?: (type: TaskType | null) => void;
  typeOptions?: readonly string[];
  authorFilter?: string | null;
  onAuthorFilterChange?: (author: string | null) => void;
  authorOptions?: readonly string[];
  tagFilters?: readonly string[];
  onToggleTagFilter?: (tag: string) => void;
  tagOptions?: readonly string[];
  tagCounts?: Readonly<Record<string, number>>;
  /** When supplied, tag rows expose a confirm-guarded remove-from-all action. */
  onRemoveTagFromAll?: (tag: string) => Promise<number>;
}


export function V2FilterBar({
  filter,
  onFilterChange,
  filtersActive,
  resultCountText,
  onClear,
  statusFilter,
  onStatusFilterChange,
  statusCounts,
  typeFilter = null,
  onTypeFilterChange,
  typeOptions = [],
  authorFilter = null,
  onAuthorFilterChange,
  authorOptions = [],
  tagFilters = [],
  onToggleTagFilter,
  tagOptions = [],
  tagCounts,
  onRemoveTagFromAll,
}: V2FilterBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [pendingRemoveTag, setPendingRemoveTag] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const extraActive =
    Boolean(typeFilter) ||
    Boolean(authorFilter) ||
    tagFilters.length > 0;
  const showExtra =
    Boolean(onTypeFilterChange) ||
    Boolean(onAuthorFilterChange) ||
    Boolean(onToggleTagFilter);

  const typeSelectOptions = useMemo(
    () => [
      { value: "", label: "Any type" },
      ...typeOptions.map((value) => ({ value, label: value })),
    ],
    [typeOptions],
  );
  const authorSelectOptions = useMemo(
    () => [
      { value: "", label: "Anyone" },
      ...authorOptions.map((value) => ({ value, label: value })),
    ],
    [authorOptions],
  );

  const confirmRemoveTag = async () => {
    if (!pendingRemoveTag || !onRemoveTagFromAll || removing) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await onRemoveTagFromAll(pendingRemoveTag);
      setPendingRemoveTag(null);
    } catch (err) {
      setRemoveError(
        err instanceof Error && err.message ? err.message : "Could not remove the tag.",
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="v2-filterbar" role="toolbar" aria-label="Filters">
      {onStatusFilterChange ? (
        <div
          className="v2-status-tabs"
          role="group"
          aria-label="Status filter"
        >
          {V2_STATUS_FILTERS.map((entry) => {
            const active = statusFilter === entry.id;
            const count =
              statusCounts && entry.id !== "all"
                ? statusCounts[entry.id as TaskStatus]
                : undefined;
            return (
              <button
                key={entry.id}
                type="button"
                className={active ? "v2-status-tab is-active" : "v2-status-tab"}
                aria-pressed={active}
                data-status-filter={entry.id}
                onClick={() => onStatusFilterChange(entry.id)}
              >
                {entry.label}
                {typeof count === "number" ? (
                  <span className="v2-status-tab-count">{count}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {onStatusFilterChange ? (
        <span className="v2-filter-sep" aria-hidden="true" />
      ) : null}
      {V2_FILTERS.map((entry) => (
        <FilterChip
          key={entry.id}
          label={entry.label}
          tone={entry.tone}
          active={filter === entry.id}
          onToggle={() => onFilterChange(entry.id)}
        />
      ))}
      {showExtra ? (
        <Popover
          open={moreOpen}
          onOpenChange={setMoreOpen}
          label="More filters"
          className="v2-filter-popover"
          trigger={
            <button
              type="button"
              className={
                extraActive
                  ? "v2-filter-more is-active"
                  : "v2-filter-more"
              }
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
            >
              <Filter aria-hidden="true" className="v2-ic v2-ic-sm" />
              Filters
              {extraActive ? <span className="v2-filter-dot" aria-hidden="true" /> : null}
            </button>
          }
        >
          <div className="v2-filter-pop">
            <div className="v2-filter-pop-row">
              <span className="v2-filter-pop-label">Type</span>
              <Select
                size="sm"
                value={typeFilter ?? ""}
                options={typeSelectOptions}
                onValueChange={(value) =>
                  onTypeFilterChange?.((value || null) as TaskType | null)
                }
                aria-label="Filter by type"
              />
            </div>
            <div className="v2-filter-pop-row">
              <span className="v2-filter-pop-label">Author</span>
              <Select
                size="sm"
                value={authorFilter ?? ""}
                options={authorSelectOptions}
                onValueChange={(value) =>
                  onAuthorFilterChange?.(value || null)
                }
                aria-label="Filter by author"
              />
            </div>
            <div className="v2-filter-pop-tags">
              <span className="v2-filter-pop-label">Tags</span>
              {tagOptions.length === 0 ? (
                <span className="v2-empty-note">No tags on this board yet.</span>
              ) : (
                <div className="v2-filter-tag-list">
                  {tagOptions.map((tag) => {
                    const selected = tagFilters.includes(tag);
                    return (
                      <span
                        key={tag}
                        className={
                          selected
                            ? "v2-filter-tag-row is-selected"
                            : "v2-filter-tag-row"
                        }
                      >
                        <Checkbox
                          checked={selected}
                          onChange={() => onToggleTagFilter?.(tag)}
                          label={tag}
                        />
                        {typeof tagCounts?.[tag] === "number" ? (
                          <span className="v2-filter-tag-count">
                            {tagCounts[tag]}
                          </span>
                        ) : null}
                        {onRemoveTagFromAll ? (
                          <button
                            type="button"
                            className="v2-filter-tag-remove"
                            aria-label={`Remove tag ${tag} from all tasks`}
                            title="Remove tag from all tasks"
                            onClick={() => {
                              setRemoveError(null);
                              setPendingRemoveTag(tag);
                            }}
                          >
                            <Trash2 aria-hidden="true" className="v2-ic v2-ic-xs" />
                          </button>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </Popover>
      ) : null}
      <button
        type="button"
        className={filtersActive ? "v2-filter-clear is-on" : "v2-filter-clear"}
        onClick={onClear}
      >
        Clear
      </button>
      <span className="v2-result-count" aria-live="polite">
        {resultCountText}
      </span>
      <Dialog
        open={pendingRemoveTag !== null}
        onOpenChange={(open) => {
          if (!open && !removing) setPendingRemoveTag(null);
        }}
        title={
          pendingRemoveTag
            ? `Remove tag “${pendingRemoveTag}” from all tasks?`
            : "Remove tag"
        }
        description="The tag is removed from every task on this board. This cannot be undone."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={removing}
              onClick={() => setPendingRemoveTag(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={removing}
              onClick={() => void confirmRemoveTag()}
            >
              Remove tag
            </Button>
          </>
        }
      >
        {removeError ? (
          <p className="v2-form-error" role="alert">
            {removeError}
          </p>
        ) : (
          <p className="v2-dialog-copy">
            {pendingRemoveTag
              ? `${tagCounts?.[pendingRemoveTag] ?? 0} task(s) currently carry this tag.`
              : ""}
          </p>
        )}
      </Dialog>
    </div>
  );
}
