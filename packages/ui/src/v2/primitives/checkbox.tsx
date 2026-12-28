import React, { forwardRef } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "../../primitives";

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: ReactNode;
  className?: string;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  function Checkbox({ label, className, id, ...rest }, ref) {
    return (
      <label className={cn("v2-checkbox", className)}>
        <input
          ref={ref}
          id={id}
          type="checkbox"
          className="v2-checkbox-input"
          {...rest}
        />
        {label ? <span className="v2-checkbox-label">{label}</span> : null}
      </label>
    );
  },
);
