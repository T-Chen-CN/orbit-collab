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
import { cn } from "@/lib/utils";
import { Priority, ToastItem } from "@/types/orbit";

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
    md: "h-7 w-7 text-[11px]",
    lg: "h-9 w-9 text-xs",
  };
  const label = !name ? "?" : size === "xs" || size === "sm" ? name.slice(-1) : name.slice(-2);
  return (
    <span
      title={name}
      style={{ backgroundColor: color || "#6366f1" }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full font-medium leading-none text-white select-none ring-1 ring-black/10 dark:ring-white/15",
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
      color: "text-rose-700 dark:text-rose-400 bg-rose-500/12 border-rose-500/35",
      icon: <AlertTriangle className="h-3 w-3" />,
    },
    HIGH: {
      label: "高",
      color: "text-amber-700 dark:text-amber-400 bg-amber-500/12 border-amber-500/35",
      icon: <ArrowUp className="h-3 w-3" />,
    },
    MEDIUM: {
      label: "中",
      color: "text-sky-700 dark:text-sky-400 bg-sky-500/12 border-sky-500/35",
      icon: <Minus className="h-3 w-3" />,
    },
    LOW: {
      label: "低",
      color: "text-slate-600 dark:text-slate-400 bg-slate-500/10 border-slate-500/25",
      icon: <ArrowDown className="h-3 w-3" />,
    },
  };
  const cfg = map[priority] ?? map.MEDIUM;
  return (
    <span
      title={`优先级：${cfg.label}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none",
        cfg.color
      )}
    >
      {cfg.icon}
      {!compact && <span>{cfg.label}</span>}
    </span>
  );
}

export function RoleTagBadge({ tag }: { tag: string | null | undefined }) {
  if (!tag) return null;
  const palette: Record<string, string> = {
    架构: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
    后端: "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30",
    前端: "bg-pink-500/12 text-pink-700 dark:text-pink-300 border-pink-500/30",
    联调: "bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30",
    测试: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    发布: "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30",
  };
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none",
        palette[tag] ??
          "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]"
      )}
    >
      {tag}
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
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-medium leading-none text-rose-700 dark:text-rose-300"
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
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-violet-500/40 bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-violet-700 dark:text-violet-300"
    >
      <Bot className="h-3 w-3 shrink-0" />
      <span>MCP Agent{tokenName ? ` · ${tokenName}` : ""}</span>
    </span>
  );
}

export function ProgressBar({
  percent,
  color = "#6366f1",
  height = "h-1.5",
  className,
}: {
  percent: number;
  color?: string;
  height?: string;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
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
          backgroundColor: clamped === 100 ? "#10b981" : color,
        }}
      />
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          "w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl",
          maxWidth
        )}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{subtitle}</p>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
        const borderClass =
          t.variant === "error"
            ? "border-rose-500/55"
            : t.variant === "warning"
              ? "border-amber-500/55"
              : t.variant === "success"
                ? "border-emerald-500/55"
                : "border-[var(--border-strong)]";
        return (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex items-start gap-3 rounded-xl border bg-[var(--bg-surface)] px-4 py-2.5 shadow-2xl",
              borderClass
            )}
          >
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
                  className="mt-2 inline-flex items-center gap-1 rounded-md border border-indigo-500/45 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-500/25 dark:text-indigo-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t.actionLabel}
                </button>
              )}
            </div>
            <button
              onClick={() => onDismiss(t.id)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
