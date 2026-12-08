"use client";

import React, { useEffect, useState } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/utils";

const SAFE_AVATAR_DATA_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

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
  "inline-flex shrink-0 items-center justify-center overflow-hidden whitespace-nowrap rounded-pill font-semibold select-none",
  {
    variants: {
      size: {
        // Place leading-none AFTER text-* token so tailwind-merge v3 preserves line-height: 1
        xs: "h-5 w-5 text-micro leading-none",
        sm: "h-6 w-6 text-caption leading-none",
        md: "h-7 w-7 text-label leading-none",
        lg: "h-9 w-9 text-body leading-none",
        xl: "h-16 w-16 text-page-title leading-none",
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
  src?: string | null;
  className?: string;
}

export function Avatar({ name, color, src, size = "sm", className }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const safeSrc = src && !imgFailed && SAFE_AVATAR_DATA_RE.test(src) ? src : null;
  const label = getAvatarInitials(name);
  const tint = color || "#52525b";

  if (safeSrc) {
    return (
      <span
        title={name}
        aria-label={name}
        className={cn(
          avatarVariants({ size }),
          "ring-1 ring-inset ring-hairline bg-subtle",
          className
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={safeSrc}
          alt={name}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      </span>
    );
  }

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
