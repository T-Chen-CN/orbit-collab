"use client";

import React from "react";
import {
  Code2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Package,
  RotateCcw,
  Tag,
} from "lucide-react";
import { Badge } from "@/design-system";
import type { GitEventKind } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

export const GIT_EVENT_KIND_OPTIONS: { value: GitEventKind; label: string }[] = [
  { value: "COMMIT", label: "Commit" },
  { value: "PR", label: "PR" },
  { value: "BRANCH", label: "Branch" },
  { value: "TAG", label: "Tag" },
  { value: "RELEASE", label: "Release" },
  { value: "MERGE", label: "Merge" },
  { value: "REVERT", label: "Revert" },
  { value: "OTHER", label: "其他动作" },
];

export function getGitKindLabel(kind: GitEventKind): string {
  return GIT_EVENT_KIND_OPTIONS.find((item) => item.value === kind)?.label ?? kind;
}

export function getGitStateBadgeTone(
  state: string
): "success" | "accent" | "warning" | "danger" | "neutral" {
  const upper = (state || "").toUpperCase();
  if (upper === "MERGED" || upper === "PUBLISHED") return "success";
  if (upper === "OPEN" || upper === "ACTIVE" || upper === "PRERELEASE") return "accent";
  if (upper === "DELETED" || upper === "REVERTED") return "danger";
  if (upper === "DRAFT" || upper === "CLOSED") return "warning";
  return "neutral";
}

export function GitEventKindIcon({
  kind,
  className,
}: {
  kind: GitEventKind;
  className?: string;
}) {
  const cls = cn("h-3.5 w-3.5 shrink-0 text-fg-muted", className);
  switch (kind) {
    case "PR":
      return <GitPullRequest className={cls} />;
    case "BRANCH":
      return <GitBranch className={cls} />;
    case "TAG":
      return <Tag className={cls} />;
    case "RELEASE":
      return <Package className={cls} />;
    case "MERGE":
      return <GitMerge className={cls} />;
    case "REVERT":
      return <RotateCcw className={cls} />;
    case "OTHER":
      return <Code2 className={cls} />;
    case "COMMIT":
    default:
      return <GitCommitHorizontal className={cls} />;
  }
}

export function GitEventKindBadge({ kind }: { kind: GitEventKind }) {
  const tone =
    kind === "PR"
      ? "accent"
      : kind === "RELEASE"
        ? "success"
        : kind === "REVERT"
          ? "danger"
          : kind === "MERGE"
            ? "warning"
            : "neutral";
  return (
    <Badge tone={tone} size="xs" className="shrink-0 font-mono-code">
      {getGitKindLabel(kind)}
    </Badge>
  );
}
