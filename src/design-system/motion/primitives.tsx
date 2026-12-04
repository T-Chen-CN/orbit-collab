"use client";

import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/shared/utils";
import { MOTION_DURATION, MOTION_EASE, MOTION_SPRING, MOTION_TRANSITION } from "./tokens";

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
  children,
}: {
  open: boolean;
  onBackdropClick?: () => void;
  zIndexClass?: string;
  align?: "center" | "top";
  panelClassName?: string;
  children: React.ReactNode;
}) {
  return (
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
            if (e.target === e.currentTarget) onBackdropClick?.();
          }}
        >
          <motion.div
            key="dialog-panel"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={MOTION_SPRING.modal}
            className={panelClassName}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SlideDrawer({
  open,
  side = "right",
  onBackdropClick,
  zIndexClass = "z-drawer",
  panelClassName,
  children,
}: {
  open: boolean;
  side?: "right" | "left";
  onBackdropClick?: () => void;
  zIndexClass?: string;
  panelClassName?: string;
  children: React.ReactNode;
}) {
  const offsetX = side === "right" ? "100%" : "-100%";

  return (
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
            if (e.target === e.currentTarget) onBackdropClick?.();
          }}
        >
          <motion.div
            key="drawer-panel"
            initial={{ x: offsetX }}
            animate={{ x: 0 }}
            exit={{ x: offsetX }}
            transition={MOTION_SPRING.drawer}
            className={panelClassName}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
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
    <div className={className}>
      <AnimatePresence mode="popLayout">{children}</AnimatePresence>
    </div>
  );
}

export interface ToastMotionItemProps {
  className?: string;
  children: React.ReactNode;
}

export const ToastMotionItem = React.forwardRef<HTMLDivElement, ToastMotionItemProps>(
  ({ className, children }, ref) => {
    return (
      <motion.div
        ref={ref}
        layout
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
