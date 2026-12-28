import React, { forwardRef, useId } from "react";
import type { SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../primitives";
import { V2_TONE_CLASS, type V2Tone } from "./tone";

export interface V2SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "children" | "onChange" | "value" | "size"> {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly V2SelectOption[];
  /** Visual treatment: form field, transparent inline control, or status pill. */
  variant?: "field" | "inline" | "pill";
  size?: "sm" | "md";
  tone?: V2Tone;
  placeholder?: string;
  error?: string;
}

/**
 * Select — styled native select.
 *
 * Native `<select>` is deliberate: it keeps the platform keyboard model,
 * mobile picker and screen-reader announcements without re-implementing a
 * listbox. `error` carries the message, not a boolean, and wires
 * `aria-invalid` + `aria-describedby`.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    value,
    onValueChange,
    options,
    variant = "field",
    size = "md",
    tone,
    placeholder,
    error,
    className,
    id,
    "aria-describedby": ariaDescribedBy,
    "aria-invalid": ariaInvalid,
    disabled,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? (error ? generatedId : undefined);
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy =
    [ariaDescribedBy, errorId].filter(Boolean).join(" ") || undefined;
  const invalid = error ? true : ariaInvalid;

  const select = (
    <select
      ref={ref}
      id={fieldId}
      value={value}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      onChange={(event) => onValueChange(event.currentTarget.value)}
      className={cn(
        variant === "field" && "v2-select",
        variant === "inline" && "v2-inline-select",
        variant === "pill" && "v2-status-pill v2-status-select",
        size === "sm" && variant === "field" && "v2-select-sm",
        tone && V2_TONE_CLASS[tone],
        error && "v2-select-error",
        className,
      )}
      {...rest}
    >
      {placeholder !== undefined ? (
        <option value="">{placeholder}</option>
      ) : null}
      {options.map((option) => (
        <option
          key={option.value}
          value={option.value}
          disabled={option.disabled}
        >
          {option.label}
        </option>
      ))}
    </select>
  );

  if (variant === "pill" || variant === "inline") {
    if (!error) return select;
    return (
      <span className="v2-select-field">
        {select}
        <span id={errorId} role="alert" className="v2-field-error">
          {error}
        </span>
      </span>
    );
  }

  return (
    <span className="v2-select-field">
      <span className="v2-select-shell">
        {select}
        <ChevronDown aria-hidden="true" className="v2-ic v2-ic-sm v2-select-chevron" />
      </span>
      {error ? (
        <span id={errorId} role="alert" className="v2-field-error">
          {error}
        </span>
      ) : null}
    </span>
  );
});
