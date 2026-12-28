import React, { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";
import { cn } from "../../primitives";

export interface InlineInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  mono?: boolean;
  type?: "text" | "url" | "email" | "search";
}

/** InlineInput — borderless auto-saving text field for detail/meta fields. */
export const InlineInput = forwardRef<HTMLInputElement, InlineInputProps>(
  function InlineInput({ mono = false, className, type = "text", ...rest }, ref) {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "v2-inline-input",
          mono && "v2-inline-input-mono",
          className,
        )}
        {...rest}
      />
    );
  },
);
