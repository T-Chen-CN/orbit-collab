import React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/shared/utils";

export function ProgressBar({
  percent,
  color,
  height = "h-1",
  className,
}: {
  percent: number;
  color?: string;
  height?: string;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const barColor = clamped === 100 ? "var(--status-success-solid)" : color || "var(--accent)";
  return (
    <div className={cn("w-full overflow-hidden rounded-pill bg-hover", height, className)}>
      <div
        className="h-full rounded-pill transition-[width,background-color] duration-[var(--duration-slow)] ease-[var(--ease-standard)]"
        style={{
          width: `${clamped}%`,
          backgroundColor: barColor,
        }}
      />
    </div>
  );
}

export function Spinner({
  size = "md",
  className,
}: {
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const sizeClass =
    size === "xs"
      ? "h-3 w-3"
      : size === "sm"
        ? "h-3.5 w-3.5"
        : size === "lg"
          ? "h-6 w-6"
          : "h-4 w-4";
  return <Loader2 className={cn("animate-spin text-fg-muted", sizeClass, className)} />;
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn("h-px w-full bg-hairline", className)} />;
}
