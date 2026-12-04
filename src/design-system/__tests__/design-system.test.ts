import { afterEach, describe, expect, it } from "vitest";
import {
  hasOpenOverlay,
  registerOverlay,
  resetOverlayStackForTests,
} from "@/design-system/motion/overlay";
import { avatarVariants } from "@/design-system/ui/avatar";
import { badgeVariants } from "@/design-system/ui/badge";
import { cn } from "@/shared/utils";

afterEach(() => {
  resetOverlayStackForTests();
});

describe("Design System Variants & Tailwind-Merge Integrity", () => {
  it("preserves leading-none in Badge and Avatar variants after tailwind-merge", () => {
    expect(cn(badgeVariants({ size: "xs" })).split(/\s+/)).toContain("leading-none");
    expect(cn(badgeVariants({ size: "sm" })).split(/\s+/)).toContain("leading-none");
    expect(cn(badgeVariants({ size: "md" })).split(/\s+/)).toContain("leading-none");
    expect(cn(avatarVariants({ size: "xs" })).split(/\s+/)).toContain("leading-none");
    expect(cn(avatarVariants({ size: "sm" })).split(/\s+/)).toContain("leading-none");
    expect(cn(avatarVariants({ size: "md" })).split(/\s+/)).toContain("leading-none");
    expect(cn(avatarVariants({ size: "lg" })).split(/\s+/)).toContain("leading-none");
  });
});

describe("Design System LIFO Overlay Stack", () => {
  it("tracks open overlays cleanly across nested and out-of-order releases", () => {
    expect(hasOpenOverlay()).toBe(false);
    const releaseA = registerOverlay({ id: "drawer-1", lockScroll: false });
    expect(hasOpenOverlay()).toBe(true);
    const releaseB = registerOverlay({ id: "confirm-2", lockScroll: false });
    expect(hasOpenOverlay()).toBe(true);

    // Out-of-order release still keeps remaining overlay tracked
    releaseA();
    expect(hasOpenOverlay()).toBe(true);
    // Double release is idempotent
    releaseA();
    expect(hasOpenOverlay()).toBe(true);

    releaseB();
    expect(hasOpenOverlay()).toBe(false);
  });
});
