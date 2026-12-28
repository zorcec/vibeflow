import React, { forwardRef, useEffect, useId, useRef } from "react";
import type { TextareaHTMLAttributes } from "react";
import { cn } from "../../primitives";

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: string;
  /** Grow with content instead of scrolling. */
  autoExpand?: boolean;
  /** Minimum height (px) used with autoExpand. */
  minHeight?: number;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    {
      error,
      autoExpand = false,
      minHeight = 84,
      className,
      id,
      value,
      onChange,
      rows = 3,
      "aria-describedby": ariaDescribedBy,
      "aria-invalid": ariaInvalid,
      ...rest
    },
    forwardedRef,
  ) {
    const localRef = useRef<HTMLTextAreaElement | null>(null);
    const setRef = (node: HTMLTextAreaElement | null) => {
      localRef.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    };
    const generatedId = useId();
    const fieldId = id ?? (error ? generatedId : undefined);
    const errorId = error ? `${fieldId}-error` : undefined;
    const invalid = error ? true : ariaInvalid;
    const describedBy =
      [ariaDescribedBy, errorId].filter(Boolean).join(" ") || undefined;

    useEffect(() => {
      if (!autoExpand) return;
      const el = localRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
    }, [autoExpand, minHeight, value]);

    const textarea = (
      <textarea
        ref={setRef}
        id={fieldId}
        rows={rows}
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn(
          "v2-textarea",
          autoExpand && "v2-textarea-auto",
          error && "v2-textarea-error",
          className,
        )}
        style={autoExpand ? { resize: "none", overflow: "hidden" } : undefined}
        onChange={(event) => {
          onChange?.(event);
          if (!autoExpand) return;
          const el = event.currentTarget;
          el.style.height = "auto";
          el.style.height = `${Math.max(minHeight, el.scrollHeight)}px`;
        }}
        {...rest}
      />
    );

    if (!error) return textarea;
    return (
      <span className="v2-input-field">
        {textarea}
        <span id={errorId} role="alert" className="v2-field-error">
          {error}
        </span>
      </span>
    );
  },
);
