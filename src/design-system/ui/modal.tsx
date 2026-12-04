"use client";

import React, { useEffect } from "react";
import { X } from "lucide-react";
import { ScaleDialog } from "@/design-system/motion";
import { cn } from "@/shared/utils";
import { Button, IconButton } from "./button";
import { Heading, Text } from "./typography";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
  zIndexClass?: string;
  closable?: boolean;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = "max-w-lg",
  zIndexClass = "z-modal",
  closable = true,
}: ModalProps) {
  useEffect(() => {
    if (!open || !closable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closable, onClose]);

  return (
    <ScaleDialog
      open={open}
      onBackdropClick={closable ? onClose : undefined}
      zIndexClass={zIndexClass}
      panelClassName={cn(
        "flex max-h-[90vh] w-full flex-col overflow-hidden rounded-modal bg-elevated shadow-ds-modal",
        maxWidth
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-hairline px-5 py-4">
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
        <IconButton onClick={onClose} disabled={!closable} size="sm" title="关闭弹窗">
          <X className="h-4 w-4" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
    </ScaleDialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "primary";
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "确认",
  cancelLabel = "取消",
  variant = "danger",
  loading = false,
}: ConfirmDialogProps) {
  return (
    <Modal open={open} onClose={onClose} closable={!loading} title={title} maxWidth="max-w-sm">
      <div className="space-y-4">
        {description && (
          <Text variant="caption" tone="secondary" className="leading-relaxed">
            {description}
          </Text>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === "danger" ? "danger" : "primary"}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
