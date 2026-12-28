import React, { useId, useState } from "react";
import { cn } from "../../primitives";
import { Tag } from "./tag";

export interface TagInputProps {
  value: readonly string[];
  onChange: (tags: string[]) => void;
  /** Called after a tag is added/removed or pending text is committed on blur. */
  onCommit?: (tags: string[]) => void;
  onBlur?: () => void;
  id?: string;
  placeholder?: string;
  "aria-label"?: string;
  variant?: "field" | "inline";
  disabled?: boolean;
  className?: string;
}

function cleanTag(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * TagInput — chip input: Enter/comma adds, Backspace removes the last chip,
 * blur commits pending text. Pills + input share one focus ring.
 */
export function TagInput({
  value,
  onChange,
  onCommit,
  onBlur,
  id,
  placeholder = "Add tag…",
  "aria-label": ariaLabel = "Tags",
  variant = "field",
  disabled = false,
  className,
}: TagInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [text, setText] = useState("");

  const commit = (next: string[]) => {
    onChange(next);
    onCommit?.(next);
  };

  const addTag = (raw: string) => {
    const tag = cleanTag(raw);
    if (!tag) return;
    if (value.includes(tag)) {
      setText("");
      return;
    }
    commit([...value, tag]);
    setText("");
  };

  const removeTag = (tag: string) => {
    commit(value.filter((item) => item !== tag));
  };

  const commitPending = () => {
    if (!text.trim()) return;
    const parts = text.split(",").map(cleanTag).filter(Boolean);
    const next = [...value];
    for (const part of parts) {
      if (!next.includes(part)) next.push(part);
    }
    setText("");
    if (next.length !== value.length) commit(next);
  };

  return (
    <div
      className={cn(
        "v2-tag-input-shell",
        variant === "inline" && "v2-tag-input-inline",
        className,
      )}
      onClick={() => {
        if (disabled) return;
        document.getElementById(inputId)?.focus();
      }}
    >
      {value.length > 0 ? (
        <span className="v2-tag-input-pills">
          {value.map((tag) => (
            <Tag
              key={tag}
              removable={!disabled}
              onRemove={() => removeTag(tag)}
              removeLabel={`Remove tag ${tag}`}
            >
              {tag}
            </Tag>
          ))}
        </span>
      ) : null}
      <input
        id={inputId}
        className="v2-tag-input"
        value={text}
        disabled={disabled}
        placeholder={value.length === 0 ? placeholder : ""}
        aria-label={ariaLabel}
        autoComplete="off"
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (next.includes(",")) {
            const parts = next.split(",");
            const tail = parts.pop() ?? "";
            const merged = [...value];
            for (const part of parts) {
              const tag = cleanTag(part);
              if (tag && !merged.includes(tag)) merged.push(tag);
            }
            setText(tail);
            if (merged.length !== value.length) commit(merged);
          } else {
            setText(next);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            addTag(text);
          } else if (event.key === "Backspace" && text === "" && value.length > 0) {
            event.preventDefault();
            removeTag(value[value.length - 1]);
          }
        }}
        onBlur={() => {
          commitPending();
          onBlur?.();
        }}
      />
    </div>
  );
}
