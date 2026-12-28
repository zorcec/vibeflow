import React, { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn, cva, type VariantProps } from "../../primitives";

const buttonStyles = cva("v2-btn", {
  variants: {
    variant: {
      primary: "v2-btn-primary",
      secondary: "v2-btn-secondary",
      ghost: "v2-btn-ghost",
      danger: "v2-btn-danger",
    },
    size: {
      sm: "v2-btn-sm",
      md: "",
      lg: "v2-btn-lg",
    },
  },
  defaultVariants: { variant: "primary", size: "md" },
});

export type ButtonVariant = NonNullable<VariantProps<typeof buttonStyles>["variant"]>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonStyles>["size"]>;

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  iconAfter?: ReactNode;
  block?: boolean;
  type?: "button" | "submit" | "reset";
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant,
    size,
    loading = false,
    disabled = false,
    icon,
    iconAfter,
    block = false,
    type = "button",
    className,
    children,
    onClick,
    ...rest
  },
  ref,
) {
  const blocked = disabled || loading;
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        buttonStyles({ variant, size }),
        block && "v2-btn-block",
        className,
      )}
      disabled={blocked}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (blocked) return;
        onClick?.(event);
      }}
      {...rest}
    >
      {loading ? <span aria-hidden="true" className="v2-btn-spinner" /> : icon}
      {children}
      {iconAfter}
    </button>
  );
});
