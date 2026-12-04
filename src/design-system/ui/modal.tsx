"use client";

import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { registerOverlay, ScaleDialog, useOverlayFocusTrap } from "@/design-system/motion";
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
  role?: "dialog" | "alertdialog";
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
  role = "dialog",
}: ModalProps) {
  const uid = useId();
  const titleId = `modal-title-${uid}`;
  const descId = subtitle ? `modal-desc-${uid}` : undefined;
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    return registerOverlay({
      id: `modal-${uid}`,
      onEscape: closable ? () => onCloseRef.current() : undefined,
      lockScroll: true,
    });
  }, [open, closable, uid]);

  useOverlayFocusTrap(open, panelRef);

  return (
    <ScaleDialog
      open={open}
      onBackdropClick={closable ? onClose : undefined}
      zIndexClass={zIndexClass}
      panelRef={panelRef}
      role={role}
      ariaLabelledBy={titleId}
      ariaDescribedBy={descId}
      panelClassName={cn(
        "flex max-h-[90vh] w-full flex-col overflow-hidden rounded-modal bg-elevated shadow-ds-modal",
        maxWidth
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-hairline px-5 py-4">
        <div className="min-w-0">
          <Heading id={titleId} level="section" as="h3">
            {title}
          </Heading>
          {subtitle && (
            <Text id={descId} variant="caption" tone="secondary" className="mt-0.5">
              {subtitle}
            </Text>
          )}
        </div>
        <IconButton
          onClick={onClose}
          disabled={!closable}
          size="sm"
          title="关闭弹窗"
          aria-label="关闭弹窗"
        >
          <X className="h-4 w-4" aria-hidden="true" />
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
    <Modal
      open={open}
      onClose={onClose}
      closable={!loading}
      title={title}
      maxWidth="max-w-sm"
      role="alertdialog"
    >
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
