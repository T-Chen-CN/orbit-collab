"use client";

import React, { useEffect, useId, useRef } from "react";
import { registerOverlay, SlideDrawer, useOverlayFocusTrap } from "@/design-system/motion";
import { cn } from "@/shared/utils";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  side?: "right" | "left";
  disableEscape?: boolean;
  widthClass?: string;
  className?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}

export function Drawer({
  open,
  onClose,
  side = "right",
  disableEscape = false,
  widthClass = "w-full max-w-[660px]",
  className,
  ariaLabel = "详情抽屉",
  children,
}: DrawerProps) {
  const uid = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    return registerOverlay({
      id: `drawer-${uid}`,
      onEscape: disableEscape ? undefined : () => onCloseRef.current(),
      lockScroll: true,
    });
  }, [open, disableEscape, uid]);

  useOverlayFocusTrap(open, panelRef);

  return (
    <SlideDrawer
      open={open}
      side={side}
      onBackdropClick={onClose}
      zIndexClass="z-drawer"
      panelRef={panelRef}
      ariaLabel={ariaLabel}
      panelClassName={cn(
        "flex h-full flex-col bg-surface shadow-ds-modal",
        side === "right" ? "border-l border-hairline" : "border-r border-hairline",
        widthClass,
        className
      )}
    >
      {children}
    </SlideDrawer>
  );
}
