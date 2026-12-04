import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/utils";

export const headingVariants = cva("font-semibold text-fg", {
  variants: {
    level: {
      display: "text-display",
      page: "text-page-title",
      section: "text-section-title",
    },
  },
  defaultVariants: {
    level: "section",
  },
});

export interface HeadingProps
  extends React.HTMLAttributes<HTMLHeadingElement>,
    VariantProps<typeof headingVariants> {
  as?: "h1" | "h2" | "h3" | "h4";
}

export function Heading({ as, level = "section", className, children, ...props }: HeadingProps) {
  const Tag = as ?? (level === "display" || level === "page" ? "h1" : "h2");
  return (
    <Tag className={cn(headingVariants({ level }), className)} {...props}>
      {children}
    </Tag>
  );
}

export const textVariants = cva("", {
  variants: {
    variant: {
      body: "text-body",
      label: "text-label font-medium",
      caption: "text-caption",
      micro: "text-micro font-medium",
      mono: "font-mono-code text-caption tabular-nums",
    },
    tone: {
      primary: "text-fg",
      secondary: "text-fg-secondary",
      muted: "text-fg-muted",
      accent: "text-accent",
      success: "text-success",
      warning: "text-warning",
      danger: "text-danger",
      info: "text-info",
    },
  },
  defaultVariants: {
    variant: "body",
    tone: "primary",
  },
});

export interface TextProps
  extends React.HTMLAttributes<HTMLParagraphElement>,
    VariantProps<typeof textVariants> {
  as?: "p" | "span" | "div";
}

export function Text({
  as = "p",
  variant,
  tone,
  className,
  children,
  ...props
}: TextProps) {
  const Tag = as;
  return (
    <Tag className={cn(textVariants({ variant, tone }), className)} {...props}>
      {children}
    </Tag>
  );
}
