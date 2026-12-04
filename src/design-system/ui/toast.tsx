"use client";

import React, { useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { ToastMotionItem, ToastMotionList } from "@/design-system/motion";
import type { ToastItem } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";
import { IconButton } from "./button";

export function ToastStack({
  toasts,
  onDismiss,
  onPause,
  onResume,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onPause?: (id: string) => void;
  onResume?: (id: string) => void;
}) {
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});

  return (
    <ToastMotionList className="pointer-events-none fixed bottom-5 left-1/2 z-toast flex w-full max-w-md -translate-x-1/2 flex-col gap-2 px-4">
      {toasts.map((t) => {
        const accentBar =
          t.variant === "error"
            ? "bg-danger-solid"
            : t.variant === "warning"
              ? "bg-warning-solid"
              : t.variant === "success"
                ? "bg-success-solid"
                : "bg-accent";

        const isError = t.variant === "error";
        const busy = Boolean(runningIds[t.id]);

        return (
          <ToastMotionItem
            key={t.id}
            role={isError ? "alert" : "status"}
            aria-live={isError ? "assertive" : "polite"}
            onMouseEnter={() => onPause?.(t.id)}
            onMouseLeave={() => onResume?.(t.id)}
            className="pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-card bg-elevated py-2.5 pl-4 pr-3 shadow-ds-popover"
          >
            <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-[3px]", accentBar)} />
            <div className="min-w-0 flex-1">
              <div className="text-body font-medium text-fg">{t.title}</div>
              {t.description && (
                <div className="mt-0.5 text-caption text-fg-secondary">{t.description}</div>
              )}
              {t.actionLabel && t.onAction && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (busy) return;
                    setRunningIds((prev) => ({ ...prev, [t.id]: true }));
                    try {
                      await Promise.resolve(t.onAction?.());
                    } catch {
                      // Callers handle user-facing error toasts; guard against unhandled rejections
                    } finally {
                      setRunningIds((prev) => {
                        const next = { ...prev };
                        delete next[t.id];
                        return next;
                      });
                      onDismiss(t.id);
                    }
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded-md border border-strong bg-subtle px-2.5 py-1 text-caption font-medium text-fg transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-hover disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  {t.actionLabel}
                </button>
              )}
            </div>
            <IconButton
              size="xs"
              onClick={() => onDismiss(t.id)}
              title="关闭通知"
              aria-label="关闭通知"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </ToastMotionItem>
        );
      })}
    </ToastMotionList>
  );
}
