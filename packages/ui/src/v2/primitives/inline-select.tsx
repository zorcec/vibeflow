import React, { forwardRef } from "react";
import type { SelectHTMLAttributes } from "react";
import { cn } from "../../primitives";
import { V2_TONE_CLASS, type V2Tone } from "./tone";

export interface InlineSelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange"> {
  options: readonly { value: string; label: string; disabled?: boolean }[];
  onValueChange: (value: string) => void;
  tone?: V2Tone;
}

/** InlineSelect — borderless auto-saving select for detail/meta fields. */
export const InlineSelect = forwardRef<HTMLSelectElement, InlineSelectProps>(
  function InlineSelect(
    { options, onValueChange, tone, className, ...rest },
    ref,
  ) {
    return (
      <select
        ref={ref}
        className={cn("v2-inline-select", tone && V2_TONE_CLASS[tone], className)}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        {...rest}
      >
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
  },
);
