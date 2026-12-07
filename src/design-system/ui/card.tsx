import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/utils";
import { Heading, Text } from "./typography";

export const cardVariants = cva("rounded-card border bg-surface", {
  variants: {
    elevation: {
      flat: "border-hairline",
      raised: "border-hairline shadow-ds-xs",
      elevated: "border-hairline bg-elevated shadow-ds-sm",
      subtle: "border-transparent bg-subtle",
    },
    padding: {
      none: "",
      sm: "p-4",
      md: "p-5",
      lg: "p-6",
    },
    interactive: {
      true: "cursor-pointer transition-[border-color,background-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:border-strong hover:shadow-ds-sm",
      false: "",
    },
  },
  defaultVariants: {
    elevation: "raised",
    padding: "none",
    interactive: false,
  },
});

export interface CardProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof cardVariants> {}

export function Card({
  elevation,
  padding,
  interactive,
  className,
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={cn(cardVariants({ elevation, padding, interactive }), className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 border-b border-hairline px-5 py-3.5",
        className
      )}
    >
      <div className="min-w-0">
        <Heading level="section" as="h3">
          {title}
        </Heading>
        {subtitle && (
          <Text variant="caption" tone="secondary" className="mt-0.5">
            {subtitle}
          </Text>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn("p-5", className)}>{children}</div>;
}

export function CardFooter({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-end gap-2 border-t border-hairline px-5 py-3.5",
        className
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <Heading level="page" as="h1">
          {title}
        </Heading>
        {description && (
          <Text variant="body" tone="secondary" className="mt-1.5">
            {description}
          </Text>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function Section({
  title,
  count,
  dotColor,
  action,
  className,
  children,
}: {
  title: React.ReactNode;
  count?: number | string;
  dotColor?: string;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("space-y-3.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-section-title font-semibold text-fg">
          {dotColor && (
            <span
              className="h-2 w-2 shrink-0 rounded-pill"
              style={{ backgroundColor: dotColor }}
            />
          )}
          <span>{title}</span>
          {count !== undefined && (
            <Text as="span" variant="mono" tone="muted" className="font-normal">
              {count}
            </Text>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({
  icon,
  dotColor,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  dotColor?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card
      elevation="raised"
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-8 text-center",
        className
      )}
    >
      <div className="flex items-center justify-center gap-2 text-caption text-fg-muted">
        {icon}
        {dotColor && (
          <span
            className="h-2 w-2 shrink-0 rounded-pill"
            style={{ backgroundColor: dotColor }}
          />
        )}
        <span>{title}</span>
      </div>
      {description && (
        <Text variant="caption" tone="muted" className="max-w-md">
          {description}
        </Text>
      )}
      {action && <div className="mt-2">{action}</div>}
    </Card>
  );
}

const alertVariants = cva("flex items-start gap-2.5 rounded-card border px-3.5 py-2.5 text-caption", {
  variants: {
    tone: {
      neutral: "border-hairline bg-subtle text-fg-secondary",
      info: "border-info-border bg-info-soft text-info",
      success: "border-success-border bg-success-soft text-success",
      warning: "border-warning-border bg-warning-soft text-warning",
      danger: "border-danger-border bg-danger-soft text-danger",
    },
  },
  defaultVariants: {
    tone: "neutral",
  },
});

export interface AlertProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title">,
    VariantProps<typeof alertVariants> {
  icon?: React.ReactNode;
  title?: React.ReactNode;
}

export function Alert({ tone, icon, title, className, children, role, ...props }: AlertProps) {
  const effectiveRole = role ?? (tone === "danger" ? "alert" : "status");
  return (
    <div role={effectiveRole} className={cn(alertVariants({ tone }), className)} {...props}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className="leading-relaxed">{children}</div>}
      </div>
    </div>
  );
}
