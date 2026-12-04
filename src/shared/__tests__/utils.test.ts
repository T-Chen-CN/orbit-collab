import { describe, expect, it } from "vitest";
import { cn } from "@/shared/utils";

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
