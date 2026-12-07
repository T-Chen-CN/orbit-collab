"use client";

import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/shared/utils";

export const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control font-medium select-none",
    "transition-[background-color,border-color,color,box-shadow,transform,opacity] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
    "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
    "active:not-disabled:scale-[0.985]",
    "disabled:opacity-45",
  ],
  {
    variants: {
      variant: {
        primary: "bg-action text-action-fg shadow-ds-xs hover:not-disabled:bg-action-hover",
        accent: "bg-btn-accent text-white shadow-ds-xs hover:not-disabled:bg-btn-accent-hover",
        secondary:
          "border border-strong bg-surface text-fg hover:not-disabled:bg-subtle",
        subtle:
          "border border-transparent bg-subtle text-fg-secondary hover:not-disabled:bg-hover hover:not-disabled:text-fg",
        ghost: "bg-transparent text-fg-secondary hover:not-disabled:bg-subtle hover:not-disabled:text-fg",
        danger:
          "bg-danger-solid text-white shadow-ds-xs hover:not-disabled:opacity-90",
        dangerSoft:
          "border border-transparent bg-danger-soft text-danger hover:not-disabled:opacity-85",
        successSoft:
          "border border-transparent bg-success-soft text-success hover:not-disabled:opacity-85",
      },
      size: {
        xs: "h-7 px-2.5 text-caption",
        sm: "h-8 px-3.5 text-label",
        md: "h-9 px-4 text-body",
        lg: "h-10 px-5 text-body",
      },
      fullWidth: {
        true: "w-full",
        false: "",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "sm",
      fullWidth: false,
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, fullWidth, loading = false, disabled, children, type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={cn(buttonVariants({ variant, size, fullWidth }), className)}
        {...props}
      >
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

export const iconButtonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center rounded-control select-none",
    "transition-[background-color,border-color,color,transform] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
    "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
    "active:not-disabled:scale-[0.96] disabled:opacity-45",
  ],
  {
    variants: {
      variant: {
        ghost: "text-fg-muted hover:not-disabled:bg-hover hover:not-disabled:text-fg",
        secondary:
          "border border-hairline bg-surface text-fg-secondary shadow-ds-xs hover:not-disabled:border-strong hover:not-disabled:text-fg",
        danger: "text-fg-muted hover:not-disabled:bg-danger-soft hover:not-disabled:text-danger",
      },
      size: {
        xs: "h-6 w-6",
        sm: "h-7 w-7",
        md: "h-8 w-8",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "sm",
    },
  }
);

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof iconButtonVariants> {}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, variant, size, type = "button", title, "aria-label": ariaLabel, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        title={title}
        aria-label={ariaLabel ?? title}
        className={cn(iconButtonVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
);
IconButton.displayName = "IconButton";
