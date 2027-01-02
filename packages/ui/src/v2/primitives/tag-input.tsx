import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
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
  /** Board tag pool offered as a filtered autocomplete dropdown (classic TagInput). */
  suggestions?: readonly string[];
}

function cleanTag(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * TagInput — chip input: Enter/comma adds, Backspace removes the last chip,
 * blur commits pending text. Pills + input share one focus ring. When a
 * `suggestions` pool is supplied it mirrors the classic TagInput dropdown:
 * filtered existing tags plus a create row, Enter/click picks, Esc closes.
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
  suggestions,
}: TagInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const menuId = `${inputId}-suggestions`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const hasPool = suggestions !== undefined;
  const trimmed = text.trim();
  const lowered = trimmed.toLowerCase();

  const filtered = useMemo(() => {
    if (!suggestions) return [];
    const pool = suggestions.filter(
      (tag) => !value.includes(tag) && tag.toLowerCase().includes(lowered),
    );
    return pool.slice(0, 8);
  }, [suggestions, value, lowered]);

  const canCreate =
    trimmed.length > 0 &&
    !value.some((tag) => tag.toLowerCase() === lowered) &&
    !(suggestions ?? []).some((tag) => tag.toLowerCase() === lowered);

  const options = useMemo(
    () => [
      ...filtered.map((tag) => ({ kind: "tag" as const, value: tag })),
      ...(canCreate ? [{ kind: "create" as const, value: trimmed }] : []),
    ],
    [filtered, canCreate, trimmed],
  );

  useEffect(() => {
    setActive((current) => (current >= options.length ? -1 : current));
  }, [options.length]);

  useEffect(() => {
    if (!hasPool || disabled) return;
    function onPointerDown(event: PointerEvent) {
      if (
        rootRef.current &&
        !rootRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
        setActive(-1);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [hasPool, disabled]);

  const commit = (next: string[]) => {
    onChange(next);
    onCommit?.(next);
  };

  const addTag = (raw: string) => {
    const tag = cleanTag(raw);
    if (!tag) return;
    if (value.includes(tag)) {
      setText("");
      setOpen(false);
      return;
    }
    commit([...value, tag]);
    setText("");
    setOpen(false);
    setActive(-1);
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

  const pickOption = (index: number) => {
    const option = options[index];
    if (!option) return;
    addTag(option.kind === "tag" ? option.value : option.value);
  };

  const showMenu = hasPool && open && !disabled && options.length > 0;

  return (
    <div
      ref={rootRef}
      className={cn(
        "v2-tag-input-shell",
        variant === "inline" && "v2-tag-input-inline",
        className,
      )}
      onClick={() => {
        if (disabled) return;
        inputRef.current?.focus();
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
        ref={inputRef}
        id={inputId}
        className="v2-tag-input"
        value={text}
        disabled={disabled}
        placeholder={value.length === 0 ? placeholder : ""}
        aria-label={ariaLabel}
        autoComplete="off"
        role={hasPool ? "combobox" : undefined}
        aria-autocomplete={hasPool ? "list" : undefined}
        aria-expanded={hasPool ? showMenu : undefined}
        aria-controls={showMenu ? menuId : undefined}
        aria-activedescendant={
          showMenu && active >= 0 ? `${menuId}-opt-${active}` : undefined
        }
        onFocus={() => {
          if (hasPool && !disabled) setOpen(true);
        }}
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
            if (hasPool) {
              setOpen(true);
              setActive(-1);
            }
          }
        }}
        onKeyDown={(event) => {
          if (hasPool && showMenu) {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((current) => (current + 1) % options.length);
              return;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((current) =>
                current <= 0 ? options.length - 1 : current - 1,
              );
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              setActive(-1);
              return;
            }
            if (event.key === "Tab") {
              setOpen(false);
              return;
            }
          }
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            if (hasPool && showMenu && active >= 0) {
              pickOption(active);
              return;
            }
            if (hasPool && trimmed.length > 0) {
              const exact = (suggestions ?? []).find(
                (tag) => tag.toLowerCase() === lowered,
              );
              if (exact) {
                addTag(exact);
                return;
              }
              if (canCreate) {
                addTag(trimmed);
                return;
              }
              if (filtered.length > 0) {
                addTag(filtered[0]);
                return;
              }
            }
            addTag(text);
          } else if (event.key === "Backspace" && text === "" && value.length > 0) {
            event.preventDefault();
            removeTag(value[value.length - 1]);
          }
        }}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
          commitPending();
          onBlur?.();
        }}
      />
      {showMenu ? (
        <div
          id={menuId}
          className="v2-tag-suggest"
          role="listbox"
          aria-label="Tag suggestions"
          data-role="v2-tag-suggestions"
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((option, index) => (
            <button
              key={`${option.kind}:${option.value}`}
              id={`${menuId}-opt-${index}`}
              type="button"
              role="option"
              aria-selected={index === active}
              data-role={
                option.kind === "create"
                  ? "v2-tag-create-option"
                  : "v2-tag-suggestion"
              }
              className={cn(
                "v2-tag-suggest-item",
                index === active && "is-active",
                option.kind === "create" && "is-create",
              )}
              onMouseEnter={() => setActive(index)}
              onClick={() => pickOption(index)}
            >
              {option.kind === "create" ? (
                <>
                  <Plus aria-hidden="true" className="v2-ic v2-ic-xs" />
                  Create “{option.value}”
                </>
              ) : (
                option.value
              )}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
