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

const avatarVariants = cva(
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-pill font-semibold leading-none select-none",
  {
    variants: {
      size: {
        xs: "h-5 w-5 text-micro",
        sm: "h-6 w-6 text-caption",
        md: "h-7 w-7 text-label",
        lg: "h-9 w-9 text-body",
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
      style={{
        backgroundColor: `${tint}1c`,
        color: `color-mix(in srgb, ${tint} 82%, var(--text-primary))`,
        boxShadow: `inset 0 0 0 1px ${tint}40`,
      }}
      className={cn(avatarVariants({ size }), className)}
    >
      {label}
    </span>
  );
}
