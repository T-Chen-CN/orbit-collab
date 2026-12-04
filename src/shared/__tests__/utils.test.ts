import { describe, expect, it } from "vitest";
import {
  canRoleEditTask,
  cn,
  formatIsoDate,
  formatLocalIsoDate,
  generateEvenRanks,
  generateRankBetween,
  isValidSortOrder,
  parseDateInput,
  todayLocalAsUtcDate,
} from "@/shared/utils";

describe("cn() custom design-system tailwind-merge integration", () => {
  it("keeps both semantic font-size tokens and semantic text color tokens", () => {
    expect(cn("bg-action text-action-fg shadow-ds-xs h-8 px-3 text-label")).toBe(
      "bg-action text-action-fg shadow-ds-xs h-8 px-3 text-label"
    );
    expect(
      cn("border-danger-border bg-danger-soft text-danger px-1.5 py-0.5 text-caption")
    ).toBe("border-danger-border bg-danger-soft text-danger px-1.5 py-0.5 text-caption");
    expect(cn("text-caption text-fg-secondary")).toBe("text-caption text-fg-secondary");
    expect(cn("font-semibold text-fg text-page-title")).toBe(
      "font-semibold text-fg text-page-title"
    );
    expect(cn("text-micro font-medium text-fg-muted")).toBe(
      "text-micro font-medium text-fg-muted"
    );
  });

  it("deduplicates conflicting font-size tokens and conflicting text-color tokens independently", () => {
    expect(cn("text-body text-fg", "text-caption")).toBe("text-fg text-caption");
    expect(cn("text-body text-fg", "text-danger")).toBe("text-body text-danger");
    expect(cn("text-display text-fg", "text-section-title text-accent")).toBe(
      "text-section-title text-accent"
    );
  });

  it("merges custom radius, shadow, and z-index ladder utilities cleanly", () => {
    expect(cn("rounded-control", "rounded-md")).toBe("rounded-md");
    expect(cn("rounded-t-card", "rounded-t-control")).toBe("rounded-t-control");
    expect(cn("shadow-ds-xs", "shadow-ds-popover")).toBe("shadow-ds-popover");
    expect(cn("z-modal", "z-command")).toBe("z-command");
    expect(cn("hover:not-disabled:bg-hover", "hover:not-disabled:bg-surface")).toBe(
      "hover:not-disabled:bg-surface"
    );
  });
});

describe("Shared RBAC helper (Policy 2A), Date Parsing & Fractional Indexing", () => {
  it("enforces Policy 2A in canRoleEditTask across ADMIN, MEMBER, and VIEWER", () => {
    expect(canRoleEditTask("ADMIN", "u-admin", "u-other")).toBe(true);
    expect(canRoleEditTask("ADMIN", "u-admin", null)).toBe(true);
    expect(canRoleEditTask("MEMBER", "u-alice", "u-alice")).toBe(true);
    expect(canRoleEditTask("MEMBER", "u-alice", "u-bob")).toBe(false);
    expect(canRoleEditTask("MEMBER", "u-alice", null)).toBe(false);
    expect(canRoleEditTask("VIEWER", "u-viewer", "u-viewer")).toBe(false);
  });

  it("formats local calendar dates consistently between formatLocalIsoDate and todayLocalAsUtcDate", () => {
    const sample = new Date(2026, 11, 5, 0, 30, 0); // local 2026-12-05 00:30
    expect(formatLocalIsoDate(sample)).toBe("2026-12-05");
    expect(formatIsoDate(todayLocalAsUtcDate(sample))).toBe("2026-12-05");
  });

  it("rejects ISO date rollovers, timezone-naive datetimes, and bare numbers in parseDateInput", () => {
    expect(formatIsoDate(parseDateInput("2026-12-05"))).toBe("2026-12-05");
    expect(formatIsoDate(parseDateInput("2026-12-05T10:30:00Z"))).toBe("2026-12-05");
    expect(formatIsoDate(parseDateInput("2026-12-05T10:30:00+08:00"))).toBe("2026-12-05");
    expect(parseDateInput("2026-02-31T00:00:00Z")).toBeNull();
    expect(parseDateInput("2026-04-31T12:00:00Z")).toBeNull();
    expect(parseDateInput("2026-12-05T12:00:00")).toBeNull();
    expect(parseDateInput("1")).toBeNull();
    expect(parseDateInput("   ")).toBeNull();
  });

  it("validates sortOrder bounds and sustains 80+ repeated head & midpoint insertions without inversion", () => {
    expect(isValidSortOrder("V")).toBe(true);
    expect(isValidSortOrder("a1Z")).toBe(true);
    expect(isValidSortOrder("")).toBe(false);
    expect(isValidSortOrder("a0")).toBe(false);
    expect(isValidSortOrder("a-b")).toBe(false);

    const even = generateEvenRanks(25);
    expect(even).toHaveLength(25);
    for (let i = 1; i < even.length; i++) {
      expect(even[i - 1] < even[i]).toBe(true);
      expect(isValidSortOrder(even[i])).toBe(true);
    }

    let head = generateRankBetween(null, null);
    for (let i = 0; i < 80; i++) {
      const prev = generateRankBetween(null, head);
      expect(prev < head).toBe(true);
      expect(isValidSortOrder(prev)).toBe(true);
      head = prev;
    }

    let left = "a1";
    const right = "a2";
    for (let i = 0; i < 80; i++) {
      const mid = generateRankBetween(left, right);
      expect(left < mid).toBe(true);
      expect(mid < right).toBe(true);
      expect(isValidSortOrder(mid)).toBe(true);
      left = mid;
    }
  });
});
