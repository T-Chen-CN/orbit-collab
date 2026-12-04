import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/utils";

function getAvatarInitials(name: string): string {
  const trimmed = (name || "").trim();
  if (!trimmed) return "?";
  if (/[\u4e00-\u9fff]/.test(trimmed)) {
    return trimmed.slice(-1);
  }
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export const avatarVariants = cva(
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-pill font-semibold select-none",
  {
    variants: {
      size: {
        // Place leading-none AFTER text-* token so tailwind-merge v3 preserves line-height: 1
        xs: "h-5 w-5 text-micro leading-none",
        sm: "h-6 w-6 text-caption leading-none",
        md: "h-7 w-7 text-label leading-none",
        lg: "h-9 w-9 text-body leading-none",
      },
    },
    defaultVariants: {
      size: "sm",
    },
  }
);

export interface AvatarProps extends VariantProps<typeof avatarVariants> {
  name: string;
  color?: string;
  className?: string;
}

export function Avatar({ name, color, size = "sm", className }: AvatarProps) {
  const label = getAvatarInitials(name);
  const tint = color || "#52525b";

  return (
    <span
      title={name}
      aria-label={name}
      style={{
        backgroundColor: `color-mix(in srgb, ${tint} 11%, transparent)`,
        color: `color-mix(in srgb, ${tint} 82%, var(--text-primary))`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${tint} 25%, transparent)`,
      }}
      className={cn(avatarVariants({ size }), className)}
    >
      {label}
    </span>
  );
}
