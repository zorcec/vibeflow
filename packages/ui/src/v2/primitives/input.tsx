import React, { forwardRef, useId } from "react";
import type { InputHTMLAttributes } from "react";
import { cn } from "../../primitives";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  type?: "text" | "email" | "password" | "search" | "number" | "url" | "tel";
  error?: string;
  size?: "sm" | "md";
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    type = "text",
    error,
    size = "md",
    className,
    id,
    "aria-describedby": ariaDescribedBy,
    "aria-invalid": ariaInvalid,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? (error ? generatedId : undefined);
  const errorId = error ? `${fieldId}-error` : undefined;
  const invalid = error ? true : ariaInvalid;
  const describedBy =
    [ariaDescribedBy, errorId].filter(Boolean).join(" ") || undefined;

  const input = (
    <input
      ref={ref}
      id={fieldId}
      type={type}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={cn(
        "v2-input",
        size === "sm" && "v2-input-sm",
        error && "v2-input-error",
        className,
      )}
      {...rest}
    />
  );

  if (!error) return input;
  return (
    <span className="v2-input-field">
      {input}
      <span id={errorId} role="alert" className="v2-field-error">
        {error}
      </span>
    </span>
  );
});
