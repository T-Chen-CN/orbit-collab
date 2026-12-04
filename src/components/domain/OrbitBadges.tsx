"use client";

import React from "react";
import { AlertOctagon, AlertTriangle, ArrowDown, ArrowUp, Bot, Minus } from "lucide-react";
import { Badge } from "@/design-system/ui";
import type { Priority } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

/**
 * Geometric Orbit emblem — clean concentric orbital mark.
 */
export function OrbitLogoMark({
  size = "md",
  className,
}: {
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const box =
    size === "sm"
      ? "h-6 w-6 rounded-md"
      : size === "lg"
        ? "h-9 w-9 rounded-card"
        : "h-7 w-7 rounded-control";
  const svgSize = size === "sm" ? 14 : size === "lg" ? 20 : 16;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-action text-action-fg shadow-ds-xs",
        box,
        className
      )}
    >
      <svg
        width={svgSize}
        height={svgSize}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle
          cx="12"
          cy="12"
          r="8.25"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeOpacity="0.32"
        />
        <path
          d="M12 3.75A8.25 8.25 0 0 1 20.25 12"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="2.75" fill="currentColor" />
        <circle cx="19.2" cy="8.2" r="1.6" fill="var(--accent)" />
      </svg>
    </span>
  );
}

export function PriorityBadge({
  priority,
  compact = false,
}: {
  priority: Priority | string;
  compact?: boolean;
}) {
  const map: Record<string, { label: string; colorClass: string; icon: React.ReactNode }> = {
    URGENT: {
      label: "紧急",
      colorClass: "text-danger",
      icon: <AlertTriangle className="h-3 w-3" />,
    },
    HIGH: {
      label: "高",
      colorClass: "text-warning",
      icon: <ArrowUp className="h-3 w-3" />,
    },
    MEDIUM: {
      label: "中",
      colorClass: "text-fg-secondary",
      icon: <Minus className="h-3 w-3" />,
    },
    LOW: {
      label: "低",
      colorClass: "text-fg-muted",
      icon: <ArrowDown className="h-3 w-3" />,
    },
  };
  const cfg = map[priority] ?? map.MEDIUM;

  if (compact) {
    return (
      <span
        title={`优先级：${cfg.label}`}
        className={cn("inline-flex shrink-0 items-center justify-center", cfg.colorClass)}
      >
        {cfg.icon}
      </span>
    );
  }

  return (
    <Badge
      tone="neutral"
      size="sm"
      title={`优先级：${cfg.label}`}
      className={cfg.colorClass}
    >
      {cfg.icon}
      <span>{cfg.label}</span>
    </Badge>
  );
}

const ROLE_DOT_COLOR: Record<string, string> = {
  架构: "#3b82f6",
  后端: "#0ea5e9",
  前端: "#a855f7",
  联调: "#8b5cf6",
  测试: "#10b981",
  发布: "#f59e0b",
};

export function RoleTagBadge({ tag }: { tag: string | null | undefined }) {
  if (!tag) return null;
  const dot = ROLE_DOT_COLOR[tag] ?? "#71717a";
  return (
    <Badge tone="neutral" size="sm" dotColor={dot} className="gap-1.5">
      {tag}
    </Badge>
  );
}

export function StatusPill({ name, color }: { name: string; color: string }) {
  return (
    <Badge tone="primary" size="sm" shape="pill" dotColor={color} className="gap-1.5 px-2">
      {name}
    </Badge>
  );
}

export function BlockerBadge({ reason }: { reason?: string }) {
  return (
    <Badge tone="danger" size="sm" title={reason || "已阻塞"}>
      <AlertOctagon className="h-3 w-3 shrink-0" />
      <span>阻塞</span>
    </Badge>
  );
}

export function AgentBadge({ tokenName }: { tokenName?: string | null }) {
  return (
    <Badge
      tone="neutral"
      size="xs"
      title={tokenName ? `MCP Token: ${tokenName}` : "通过 MCP 接口由 Agent 执行"}
    >
      <Bot className="h-3 w-3 shrink-0 text-accent" />
      <span>Agent{tokenName ? ` · ${tokenName}` : ""}</span>
    </Badge>
  );
}
