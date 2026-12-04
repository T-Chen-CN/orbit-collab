"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { cn } from "@/shared/utils";
import { MOTION_DURATION, MOTION_EASE, MOTION_SPRING, MOTION_TRANSITION } from "./tokens";

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

function OverlayPortal({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  if (!mounted || typeof document === "undefined") return null;
  return createPortal(children, document.body);
}

export interface FadeInProps {
  children: React.ReactNode;
  className?: string;
  y?: number;
  x?: number;
  delay?: number;
  duration?: keyof typeof MOTION_DURATION;
}

export function FadeIn({
  children,
  className,
  y = 6,
  x = 0,
  delay = 0,
  duration = "normal",
}: FadeInProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y, x }}
      animate={{ opacity: 1, y: 0, x: 0 }}
      transition={{
        duration: MOTION_DURATION[duration],
        ease: MOTION_EASE.enter,
        delay,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGroup({
  children,
  className,
  stagger = 0.035,
}: {
  children: React.ReactNode;
  className?: string;
  stagger?: number;
}) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: { staggerChildren: stagger },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
  y = 6,
}: {
  children: React.ReactNode;
  className?: string;
  y?: number;
}) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y },
        visible: {
          opacity: 1,
          y: 0,
          transition: MOTION_TRANSITION.fadeNormal,
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function Collapse({
  open,
  children,
  className,
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="collapse-body"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={MOTION_TRANSITION.collapse}
          className={cn("overflow-hidden", className)}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function TabIndicator({
  layoutId,
  className,
}: {
  layoutId: string;
  className?: string;
}) {
  return (
    <motion.span
      layoutId={layoutId}
      transition={MOTION_SPRING.snappy}
      className={className}
    />
  );
}

export function ScaleDialog({
  open,
  onBackdropClick,
  zIndexClass = "z-modal",
  align = "center",
  panelClassName,
  panelRef,
  role = "dialog",
  ariaLabelledBy,
  ariaDescribedBy,
  ariaLabel,
  children,
}: {
  open: boolean;
  onBackdropClick?: () => void;
  zIndexClass?: string;
  align?: "center" | "top";
  panelClassName?: string;
  panelRef?: React.RefObject<HTMLDivElement | null>;
  role?: "dialog" | "alertdialog";
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}) {
  const mouseDownOnBackdropRef = useRef(false);

  return (
    <OverlayPortal>
      <AnimatePresence>
        {open && (
          <motion.div
            key="dialog-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={MOTION_TRANSITION.fadeFast}
            className={cn(
              "fixed inset-0 flex justify-center bg-overlay p-4 backdrop-blur-[3px]",
              align === "top" ? "items-start pt-[12vh]" : "items-center",
              zIndexClass
            )}
            onMouseDown={(e) => {
              mouseDownOnBackdropRef.current = e.button === 0 && e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (mouseDownOnBackdropRef.current && e.target === e.currentTarget) {
                onBackdropClick?.();
              }
              mouseDownOnBackdropRef.current = false;
            }}
          >
            <motion.div
              ref={panelRef}
              key="dialog-panel"
              role={role}
              aria-modal="true"
              aria-labelledby={ariaLabelledBy}
              aria-describedby={ariaDescribedBy}
              aria-label={ariaLabel}
              tabIndex={-1}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={MOTION_SPRING.modal}
              className={cn("outline-none", panelClassName)}
            >
              {children}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </OverlayPortal>
  );
}

export function SlideDrawer({
  open,
  side = "right",
  onBackdropClick,
  zIndexClass = "z-drawer",
  panelClassName,
  panelRef,
  ariaLabel,
  ariaLabelledBy,
  children,
}: {
  open: boolean;
  side?: "right" | "left";
  onBackdropClick?: () => void;
  zIndexClass?: string;
  panelClassName?: string;
  panelRef?: React.RefObject<HTMLDivElement | null>;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  children: React.ReactNode;
}) {
  const offsetX = side === "right" ? "100%" : "-100%";
  const mouseDownOnBackdropRef = useRef(false);

  return (
    <OverlayPortal>
      <AnimatePresence>
        {open && (
          <motion.div
            key="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={MOTION_TRANSITION.fadeFast}
            className={cn(
              "fixed inset-0 flex bg-overlay backdrop-blur-[2px]",
              side === "right" ? "justify-end" : "justify-start",
              zIndexClass
            )}
            onMouseDown={(e) => {
              mouseDownOnBackdropRef.current = e.button === 0 && e.target === e.currentTarget;
            }}
            onClick={(e) => {
              if (mouseDownOnBackdropRef.current && e.target === e.currentTarget) {
                onBackdropClick?.();
              }
              mouseDownOnBackdropRef.current = false;
            }}
          >
            <motion.div
              ref={panelRef}
              key="drawer-panel"
              role="dialog"
              aria-modal="true"
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              tabIndex={-1}
              initial={{ x: offsetX }}
              animate={{ x: 0 }}
              exit={{ x: offsetX }}
              transition={MOTION_SPRING.drawer}
              className={cn("outline-none", panelClassName)}
            >
              {children}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </OverlayPortal>
  );
}

export function ToastMotionList({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div role="region" aria-label="系统通知" className={className}>
      <AnimatePresence mode="popLayout">{children}</AnimatePresence>
    </div>
  );
}

export interface ToastMotionItemProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  children: React.ReactNode;
}

export const ToastMotionItem = React.forwardRef<HTMLDivElement, ToastMotionItemProps>(
  ({ className, children, role, "aria-live": ariaLive, onMouseEnter, onMouseLeave }, ref) => {
    return (
      <motion.div
        ref={ref}
        layout
        role={role}
        aria-live={ariaLive}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        initial={{ opacity: 0, y: 16, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.95 }}
        transition={MOTION_SPRING.toast}
        className={className}
      >
        {children}
      </motion.div>
    );
  }
);
ToastMotionItem.displayName = "ToastMotionItem";
