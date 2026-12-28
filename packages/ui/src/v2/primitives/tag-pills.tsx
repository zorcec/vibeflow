import React from "react";
import { cn } from "../../primitives";
import { Tag } from "./tag";

export interface TagPillsProps {
  tags: readonly string[];
  /** Show at most this many, then a `+N` chip. */
  max?: number;
  onRemove?: (tag: string) => void;
  className?: string;
}

export function TagPills({ tags, max, onRemove, className }: TagPillsProps) {
  if (tags.length === 0) return null;
  const shown = max !== undefined ? tags.slice(0, max) : tags;
  const hidden = tags.length - shown.length;
  return (
    <span className={cn("v2-tag-pills", className)}>
      {shown.map((tag) => (
        <Tag
          key={tag}
          removable={Boolean(onRemove)}
          onRemove={onRemove ? () => onRemove(tag) : undefined}
          removeLabel={`Remove tag ${tag}`}
        >
          {tag}
        </Tag>
      ))}
      {hidden > 0 ? (
        <Tag className="v2-tag-more" title={`${hidden} more tag${hidden > 1 ? "s" : ""}`}>
          +{hidden}
        </Tag>
      ) : null}
    </span>
  );
}
