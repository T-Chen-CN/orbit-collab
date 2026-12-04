import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/utils";

export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium leading-none select-none",
  {
    variants: {
      tone: {
        neutral: "border-hairline bg-subtle text-fg-secondary",
        primary: "border-hairline bg-subtle text-fg",
        accent: "border-accent-border bg-accent-soft text-accent",
        success: "border-success-border bg-success-soft text-success",
        warning: "border-warning-border bg-warning-soft text-warning",
        danger: "border-danger-border bg-danger-soft text-danger",
        info: "border-info-border bg-info-soft text-info",
      },
      size: {
        xs: "px-1.5 py-0.5 text-micro",
        sm: "px-1.5 py-0.5 text-caption",
        md: "px-2 py-1 text-caption",
      },
      shape: {
        rounded: "rounded-md border",
        pill: "rounded-pill border",
      },
    },
    defaultVariants: {
      tone: "neutral",
      size: "sm",
      shape: "rounded",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  dotColor?: string;
}

export function Badge({
  tone,
  size,
  shape,
  dotColor,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone, size, shape }), className)} {...props}>
      {dotColor && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-pill"
          style={{ backgroundColor: dotColor }}
        />
      )}
      {children}
    </span>
  );
}
