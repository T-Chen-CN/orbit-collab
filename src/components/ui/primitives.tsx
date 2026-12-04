"use client";

import React, { useEffect } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  Minus,
  RotateCcw,
  X,
} from "lucide-react";
import { cn } from "@/shared/utils";
import { Priority, ToastItem } from "@/shared/types/orbit";

/**
 * Geometric Orbit emblem — clean concentric orbital mark instead of generic stacked layers.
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
        ? "h-9 w-9 rounded-xl"
        : "h-7 w-7 rounded-lg";
  const svgSize = size === "sm" ? 14 : size === "lg" ? 20 : 16;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-xs",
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
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.75" strokeOpacity="0.32" />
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

/**
 * Restrained avatar badge: always renders a crisp single glyph for CJK names
 * (or 2 initials for Latin names) so text never clips against circular borders.
 */
function getAvatarInitials(name: string): string {
  const trimmed = (name || "").trim();
  if (!trimmed) return "?";
  // CJK characters look cleanest and never overflow as a single glyph
  if (/[\u4e00-\u9fff]/.test(trimmed)) {
    return trimmed.slice(-1);
  }
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export function Avatar({
  name,
  color,
  size = "sm",
  className,
}: {
  name: string;
  color?: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const sizes = {
    xs: "h-5 w-5 text-[10px]",
    sm: "h-6 w-6 text-[11px]",
    md: "h-7 w-7 text-xs",
    lg: "h-9 w-9 text-[13px]",
  };
  const label = getAvatarInitials(name);
  const tint = color || "#52525b";

  return (
    <span
      title={name}
      style={{
        backgroundColor: `${tint}1c`,
        color: `color-mix(in srgb, ${tint} 82%, var(--text-primary))`,
        boxShadow: `inset 0 0 0 1px ${tint}40`,
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full font-semibold leading-none select-none",
        sizes[size],
        className
      )}
    >
      {label}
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
  const map: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
    URGENT: {
      label: "紧急",
      color: "text-rose-600 dark:text-rose-400",
      icon: <AlertTriangle className="h-3 w-3" />,
    },
    HIGH: {
      label: "高",
      color: "text-amber-600 dark:text-amber-400",
      icon: <ArrowUp className="h-3 w-3" />,
    },
    MEDIUM: {
      label: "中",
      color: "text-[var(--text-secondary)]",
      icon: <Minus className="h-3 w-3" />,
    },
    LOW: {
      label: "低",
      color: "text-[var(--text-muted)]",
      icon: <ArrowDown className="h-3 w-3" />,
    },
  };
  const cfg = map[priority] ?? map.MEDIUM;

  if (compact) {
    return (
      <span
        title={`优先级：${cfg.label}`}
        className={cn("inline-flex shrink-0 items-center justify-center", cfg.color)}
      >
        {cfg.icon}
      </span>
    );
  }

  return (
    <span
      title={`优先级：${cfg.label}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium leading-none",
        cfg.color
      )}
    >
      {cfg.icon}
      <span>{cfg.label}</span>
    </span>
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

/**
 * Neutral role tag with a restrained 5px indicator dot — eliminates rainbow border noise.
 */
export function RoleTagBadge({ tag }: { tag: string | null | undefined }) {
  if (!tag) return null;
  const dot = ROLE_DOT_COLOR[tag] ?? "#71717a";
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--text-secondary)]">
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: dot }} />
      <span>{tag}</span>
    </span>
  );
}

export function StatusPill({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      <span>{name}</span>
    </span>
  );
}

export function BlockerBadge({ reason }: { reason?: string }) {
  return (
    <span
      title={reason || "已阻塞"}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-rose-500/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-rose-600 ring-1 ring-inset ring-rose-500/20 dark:bg-rose-500/15 dark:text-rose-400 dark:ring-rose-500/25"
    >
      <AlertOctagon className="h-3 w-3 shrink-0" />
      <span>阻塞</span>
    </span>
  );
}

export function AgentBadge({ tokenName }: { tokenName?: string | null }) {
  return (
    <span
      title={tokenName ? `MCP Token: ${tokenName}` : "通过 MCP 接口由 Agent 执行"}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--text-secondary)]"
    >
      <Bot className="h-3 w-3 shrink-0 text-[var(--accent)]" />
      <span>Agent{tokenName ? ` · ${tokenName}` : ""}</span>
    </span>
  );
}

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
  const barColor = clamped === 100 ? "#10b981" : color || "var(--accent)";
  return (
    <div
      className={cn(
        "w-full overflow-hidden rounded-full bg-[var(--bg-hover)]",
        height,
        className
      )}
    >
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{
          width: `${clamped}%`,
          backgroundColor: barColor,
        }}
      />
    </div>
  );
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
  options: { value: T; label: string; icon?: React.ReactNode; title?: string }[];
  size?: "xs" | "sm";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5",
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
              "inline-flex items-center gap-1.5 rounded-md font-medium transition-all",
              size === "xs" ? "px-2 py-1 text-[11px]" : "px-2.5 py-1 text-xs",
              active
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[3px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn("orbit-modal w-full rounded-2xl", maxWidth)}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] px-5 py-4">
          <div>
            <h3 className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
              {title}
            </h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{subtitle}</p>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex w-full max-w-md -translate-x-1/2 flex-col gap-2 px-4">
      {toasts.map((t) => {
        const accentBar =
          t.variant === "error"
            ? "bg-rose-500"
            : t.variant === "warning"
              ? "bg-amber-500"
              : t.variant === "success"
                ? "bg-emerald-500"
                : "bg-[var(--accent)]";
        return (
          <div
            key={t.id}
            className="orbit-popover pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-xl py-2.5 pl-4 pr-3.5"
          >
            <span className={cn("absolute inset-y-0 left-0 w-[3px]", accentBar)} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">{t.title}</div>
              {t.description && (
                <div className="mt-0.5 text-xs text-[var(--text-secondary)]">{t.description}</div>
              )}
              {t.actionLabel && t.onAction && (
                <button
                  onClick={() => {
                    t.onAction?.();
                    onDismiss(t.id);
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t.actionLabel}
                </button>
              )}
            </div>
            <button
              onClick={() => onDismiss(t.id)}
              className="rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
