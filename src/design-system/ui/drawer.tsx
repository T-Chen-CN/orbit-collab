"use client";

import React, { useEffect } from "react";
import { SlideDrawer } from "@/design-system/motion";
import { cn } from "@/shared/utils";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  side?: "right" | "left";
  disableEscape?: boolean;
  widthClass?: string;
  className?: string;
  children: React.ReactNode;
}

export function Drawer({
  open,
  onClose,
  side = "right",
  disableEscape = false,
  widthClass = "w-full max-w-[660px]",
  className,
  children,
}: DrawerProps) {
  useEffect(() => {
    if (!open || disableEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, disableEscape, onClose]);

  return (
    <SlideDrawer
      open={open}
      side={side}
      onBackdropClick={onClose}
      zIndexClass="z-drawer"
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
