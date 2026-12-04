"use client";

import { useEffect, useRef } from "react";

interface OverlayEntry {
  id: string;
  onEscape?: () => void;
  lockScroll: boolean;
}

const overlayStack: OverlayEntry[] = [];
let keydownBound = false;
let scrollLockCount = 0;
let previousBodyOverflow = "";

function handleGlobalKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (overlayStack.length === 0) return;
  const top = overlayStack[overlayStack.length - 1];
  if (top.onEscape) {
    e.preventDefault();
    e.stopPropagation();
    top.onEscape();
  }
}

function ensureKeydownListener() {
  if (keydownBound || typeof window === "undefined") return;
  window.addEventListener("keydown", handleGlobalKeyDown, true);
  keydownBound = true;
}

function maybeRemoveKeydownListener() {
  if (!keydownBound || overlayStack.length > 0 || typeof window === "undefined") return;
  window.removeEventListener("keydown", handleGlobalKeyDown, true);
  keydownBound = false;
}

function lockBodyScroll() {
  if (typeof document === "undefined") return;
  if (scrollLockCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLockCount += 1;
}

function unlockBodyScroll() {
  if (typeof document === "undefined") return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = previousBodyOverflow;
  }
}

/**
 * Registers an overlay (Modal, Drawer, CommandPalette) in the shared LIFO stack.
 * - Guarantees pressing Escape only dismisses the topmost overlay.
 * - Reference-counts body scroll locking across stacked overlays.
 */
export function registerOverlay(entry: {
  id: string;
  onEscape?: () => void;
  lockScroll?: boolean;
}): () => void {
  const item: OverlayEntry = {
    id: entry.id,
    onEscape: entry.onEscape,
    lockScroll: entry.lockScroll ?? true,
  };
  overlayStack.push(item);
  ensureKeydownListener();
  if (item.lockScroll) lockBodyScroll();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const idx = overlayStack.lastIndexOf(item);
    if (idx !== -1) overlayStack.splice(idx, 1);
    if (item.lockScroll) unlockBodyScroll();
    maybeRemoveKeydownListener();
  };
}

export function hasOpenOverlay(): boolean {
  return overlayStack.length > 0;
}

export function resetOverlayStackForTests(): void {
  overlayStack.length = 0;
  scrollLockCount = 0;
  if (typeof document !== "undefined") {
    document.body.style.overflow = "";
  }
  maybeRemoveKeydownListener();
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("aria-hidden") && el.tabIndex !== -1
  );
}

/**
 * Traps keyboard Tab navigation inside `containerRef` while `open` is true,
 * moves initial focus inside the overlay if not already contained,
 * and restores focus to the triggering element on close.
 */
export function useOverlayFocusTrap(
  open: boolean,
  containerRef: React.RefObject<HTMLElement | null>
): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const raf = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      if (container.contains(document.activeElement)) return;
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const container = containerRef.current;
      if (!container) return;
      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open, containerRef]);
}
