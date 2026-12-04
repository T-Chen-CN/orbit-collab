"use client";

import React, { useId } from "react";
import { TabIndicator } from "@/design-system/motion";
import { cn } from "@/shared/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  title?: string;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = "sm",
  className,
}: {
  value: T;
  onChange: (next: T) => void;
  options: SegmentedOption<T>[];
  size?: "xs" | "sm";
  className?: string;
}) {
  const uid = useId();
  const indicatorId = `seg-${uid}`;

  return (
    <div
      className={cn(
        "inline-flex items-center rounded-control border border-hairline bg-subtle p-0.5",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative inline-flex items-center gap-1.5 rounded-md font-medium transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
              size === "xs" ? "px-2 py-1 text-caption" : "px-2.5 py-1 text-label",
              active ? "text-fg" : "text-fg-muted hover:text-fg"
            )}
          >
            {active && (
              <TabIndicator
                layoutId={indicatorId}
                className="absolute inset-0 rounded-md bg-surface shadow-ds-xs"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {opt.icon}
              <span>{opt.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export interface TabOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function Tabs<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (next: T) => void;
  options: TabOption<T>[];
  className?: string;
}) {
  const uid = useId();
  const indicatorId = `tabs-${uid}`;

  return (
    <div className={cn("inline-flex items-center gap-1 border-b border-hairline", className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative inline-flex items-center gap-1.5 px-3 py-2 text-label font-medium transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
              active ? "text-fg" : "text-fg-muted hover:text-fg-secondary"
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className="font-mono-code text-micro text-fg-muted">{opt.count}</span>
            )}
            {active && (
              <TabIndicator
                layoutId={indicatorId}
                className="absolute inset-x-1 -bottom-px h-[2px] rounded-pill bg-accent"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
