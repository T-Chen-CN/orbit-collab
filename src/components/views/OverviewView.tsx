"use client";

import React, { useMemo, useState } from "react";
import { ArrowUpRight, CalendarClock, ChevronDown, Flag } from "lucide-react";
import {
  AgentBadge,
  BlockerBadge,
  PriorityBadge,
  StatusPill,
} from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Collapse,
  EmptyState,
  FadeIn,
  Heading,
  ProgressBar,
  Section,
  Text,
} from "@/design-system";
import type {
  MilestoneItem,
  ModuleItem,
  ProjectWorkspaceData,
  TaskItem,
} from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

type MilestoneVisualState = "done" | "in_progress" | "not_started";

function getMilestoneVisualState(
  ms: MilestoneItem,
  msModules: ModuleItem[],
  tasks: TaskItem[]
): MilestoneVisualState {
  if (ms.progress.total > 0 && ms.progress.percent >= 100) {
    return "done";
  }
  if (ms.progress.completed > 0) {
    return "in_progress";
  }
  const modIds = new Set(msModules.map((m) => m.id));
  const hasActiveTask = tasks.some(
    (t) =>
      t.moduleId !== null &&
      modIds.has(t.moduleId) &&
      t.subtaskCount === 0 &&
      (t.status.category === "IN_PROGRESS" || t.status.category === "REVIEW")
  );
  return hasActiveTask ? "in_progress" : "not_started";
}

function formatRelativeTime(iso: string) {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.round(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  return `${Math.round(diffHour / 24)} 天前`;
}

export function OverviewView({
  workspace,
  onSelectTask,
  onNavigateTab,
}: {
  workspace: ProjectWorkspaceData;
  onSelectTask: (taskId: string) => void;
  onNavigateTab: (tab: "hierarchy" | "kanban" | "gantt" | "workload" | "blockers") => void;
}) {
  const { project, milestones, modules, tasks, risks, activities } = workspace;

  // User manual expand/collapse overrides; unset milestones default to collapsed when done, expanded otherwise
  const [collapsedOverrides, setCollapsedOverrides] = useState<Record<string, boolean>>({});

  const inProgressCount = tasks.filter(
    (t) =>
      t.subtaskCount === 0 &&
      (t.status.category === "IN_PROGRESS" || t.status.category === "REVIEW")
  ).length;

  const ungroupedModules = modules.filter((m) => !m.milestoneId);
  const topRisks = [
    ...risks.blockedTasks,
    ...risks.overdueTasks.filter((o) => !o.isBlocked),
  ].slice(0, 5);

  const milestoneEntries = useMemo(() => {
    return milestones.map((ms) => {
      const msModules = modules.filter((m) => m.milestoneId === ms.id);
      const state = getMilestoneVisualState(ms, msModules, tasks);
      const isCollapsed = collapsedOverrides[ms.id] ?? state === "done";
      return { ms, msModules, state, isCollapsed };
    });
  }, [collapsedOverrides, milestones, modules, tasks]);

  const collapsibleEntries = milestoneEntries.filter((e) => e.msModules.length > 0);
  const anyExpanded = collapsibleEntries.some((e) => !e.isCollapsed);

  const handleToggleMilestone = (msId: string, currentCollapsed: boolean) => {
    setCollapsedOverrides((prev) => ({ ...prev, [msId]: !currentCollapsed }));
  };

  const handleToggleAllMilestones = () => {
    const nextCollapsed = anyExpanded;
    const next: Record<string, boolean> = {};
    for (const { ms } of collapsibleEntries) {
      next[ms.id] = nextCollapsed;
    }
    setCollapsedOverrides(next);
  };

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-9 px-6 py-8 md:px-8">
      {/* Clean Editorial Project Header */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ backgroundColor: project.color }}
            />
            <Text as="span" variant="mono" tone="muted" className="font-medium">
              {project.key}
            </Text>
          </div>
          <Heading level="page" as="h1" className="mt-1.5 truncate">
            {project.name}
          </Heading>
          {project.description && (
            <Text variant="body" tone="secondary" className="mt-2 max-w-2xl">
              {project.description}
            </Text>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-5 text-caption text-fg-muted">
          {project.startDate && project.targetDate && (
            <span className="inline-flex items-center gap-1.5 font-mono-code tabular-nums">
              <CalendarClock className="h-3.5 w-3.5" />
              {project.startDate} ~ {project.targetDate}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <Flag className="h-3.5 w-3.5" />
            {milestones.length} 里程碑 · {modules.length} 模块
          </span>
        </div>
      </div>

      {/* Borderless Soft Metric Strip — Apple Clarity, Zero Filler Copy */}
      <Card
        elevation="subtle"
        className="grid grid-cols-2 divide-y divide-hairline overflow-hidden lg:grid-cols-4 lg:divide-x lg:divide-y-0"
      >
        <button
          type="button"
          onClick={() => onNavigateTab("hierarchy")}
          className="group flex flex-col justify-start p-6 text-left transition-colors duration-[var(--duration-fast)] hover:bg-hover/60"
        >
          <div className="flex w-full items-center justify-between text-caption font-medium text-fg-muted">
            <span>总体完成度</span>
            <ArrowUpRight className="h-4 w-4 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-3 flex items-baseline gap-2.5 tabular-nums">
            <span className="text-display font-semibold leading-none text-fg">
              {project.progress.percent}%
            </span>
            <Text as="span" variant="mono" tone="muted">
              {project.progress.completed}/{project.progress.total}
            </Text>
          </div>
          <ProgressBar
            percent={project.progress.percent}
            color="var(--accent)"
            height="h-1.5"
            className="mt-4"
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("kanban")}
          className="group flex flex-col justify-start p-6 text-left transition-colors duration-[var(--duration-fast)] hover:bg-hover/60"
        >
          <div className="flex w-full items-center justify-between text-caption font-medium text-fg-muted">
            <span>进行中与评审</span>
            <ArrowUpRight className="h-4 w-4 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-3 flex items-baseline gap-2 tabular-nums">
            <span className="text-display font-semibold leading-none text-fg">
              {inProgressCount}
            </span>
            <Text as="span" variant="caption" tone="muted">
              项活跃任务
            </Text>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("blockers")}
          className="group flex flex-col justify-start p-6 text-left transition-colors duration-[var(--duration-fast)] hover:bg-hover/60"
        >
          <div className="flex w-full items-center justify-between text-caption font-medium text-fg-muted">
            <span>当前阻塞</span>
            <ArrowUpRight className="h-4 w-4 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-3 flex items-baseline gap-2 tabular-nums">
            <span
              className={`text-display font-semibold leading-none ${
                risks.blockedCount > 0 ? "text-danger" : "text-fg"
              }`}
            >
              {risks.blockedCount}
            </span>
            <Text as="span" variant="caption" tone="muted">
              {risks.blockedCount > 0 ? "项待解除" : "推进顺畅"}
            </Text>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("gantt")}
          className="group flex flex-col justify-start p-6 text-left transition-colors duration-[var(--duration-fast)] hover:bg-hover/60"
        >
          <div className="flex w-full items-center justify-between text-caption font-medium text-fg-muted">
            <span>排期预警</span>
            <ArrowUpRight className="h-4 w-4 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-3 flex items-baseline gap-2 tabular-nums">
            <span
              className={`text-display font-semibold leading-none ${
                risks.overdueCount > 0 ? "text-warning" : "text-fg"
              }`}
            >
              {risks.overdueCount}
            </span>
            <Text as="span" variant="caption" tone="muted">
              超期 · {risks.dueSoonCount} 临期
            </Text>
          </div>
        </button>
      </Card>

      {/* Main Split: Left Collapsible Three-State Milestones, Right Risks + Activity */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Milestone & Module List */}
        <Section
          title="阶段里程碑"
          className="lg:col-span-7"
          action={
            <div className="flex items-center gap-1">
              {collapsibleEntries.length > 0 && (
                <Button variant="ghost" size="xs" onClick={handleToggleAllMilestones}>
                  {anyExpanded ? "全部收起" : "全部展开"}
                </Button>
              )}
              <Button variant="ghost" size="xs" onClick={() => onNavigateTab("hierarchy")}>
                查看 WBS →
              </Button>
            </div>
          }
        >
          {milestones.length === 0 && modules.length === 0 ? (
            <EmptyState
              title="暂无里程碑"
              description="请到「WBS 层级拆解」新建阶段与功能模块。"
            />
          ) : (
            <div className="divide-y divide-hairline border-t border-hairline">
              {milestoneEntries.map(({ ms, msModules, state, isCollapsed }) => {
                const hasModules = msModules.length > 0;
                const rowTintClass =
                  state === "done"
                    ? "bg-gradient-to-b from-success-soft via-success-soft/40 to-transparent"
                    : state === "in_progress"
                      ? "bg-gradient-to-b from-accent-soft via-accent-soft/35 to-transparent"
                      : "bg-transparent";
                const progressColor =
                  state === "done"
                    ? "var(--status-success-solid)"
                    : state === "in_progress"
                      ? "var(--accent)"
                      : "var(--border-strong)";

                return (
                  <div
                    key={ms.id}
                    className={cn(
                      "px-4 py-4 transition-colors duration-[var(--duration-fast)]",
                      rowTintClass
                    )}
                  >
                    <button
                      type="button"
                      aria-expanded={hasModules ? !isCollapsed : undefined}
                      disabled={!hasModules}
                      onClick={() => hasModules && handleToggleMilestone(ms.id, isCollapsed)}
                      className={cn(
                        "group flex w-full items-center justify-between gap-4 text-left",
                        hasModules ? "cursor-pointer" : "cursor-default"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {hasModules && (
                          <ChevronDown
                            className={cn(
                              "h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] group-hover:text-fg",
                              isCollapsed && "-rotate-90"
                            )}
                          />
                        )}
                        <Text
                          as="span"
                          variant="body"
                          className="truncate font-semibold tracking-tight"
                        >
                          {ms.name}
                        </Text>
                      </div>

                      <div className="flex shrink-0 items-center gap-3 tabular-nums">
                        {isCollapsed && (
                          <ProgressBar
                            percent={ms.progress.percent}
                            color={progressColor}
                            height="h-1.5"
                            className="hidden w-20 sm:block"
                          />
                        )}
                        <Text as="span" variant="label" className="font-mono-code font-semibold">
                          {ms.progress.percent}%
                        </Text>
                        <Text as="span" variant="caption" tone="muted" className="font-mono-code">
                          {ms.progress.completed}/{ms.progress.total}
                          {ms.dueDate ? ` · ${ms.dueDate}` : ""}
                        </Text>
                      </div>
                    </button>

                    {hasModules ? (
                      <Collapse open={!isCollapsed}>
                        <div className="pt-1">
                          {ms.description && (
                            <Text variant="caption" tone="secondary" className="pl-5.5">
                              {ms.description}
                            </Text>
                          )}
                          <ProgressBar
                            percent={ms.progress.percent}
                            color={progressColor}
                            height="h-1.5"
                            className="mt-3"
                          />
                          <div className="mt-3.5 space-y-2.5 pb-1 pl-5.5">
                            {msModules.map((mod) => (
                              <div
                                key={mod.id}
                                className="flex items-center justify-between gap-4"
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-pill"
                                    style={{ backgroundColor: mod.color }}
                                  />
                                  <Text
                                    as="span"
                                    variant="label"
                                    tone="secondary"
                                    className="truncate font-normal"
                                  >
                                    {mod.name}
                                  </Text>
                                </div>
                                <div className="flex shrink-0 items-center gap-3.5">
                                  <ProgressBar
                                    percent={mod.progress.percent}
                                    height="h-1"
                                    className="hidden w-24 sm:block"
                                  />
                                  <Text
                                    as="span"
                                    variant="mono"
                                    tone="muted"
                                    className="w-24 text-right"
                                  >
                                    {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                                  </Text>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </Collapse>
                    ) : (
                      <div className="pt-1">
                        {ms.description && (
                          <Text variant="caption" tone="secondary">
                            {ms.description}
                          </Text>
                        )}
                        <ProgressBar
                          percent={ms.progress.percent}
                          color={progressColor}
                          height="h-1.5"
                          className="mt-3"
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {ungroupedModules.length > 0 && (
                <div className="px-4 py-5">
                  <Text variant="label" tone="muted" className="font-medium">
                    其他功能模块
                  </Text>
                  <div className="mt-3 space-y-2.5 pl-1">
                    {ungroupedModules.map((mod) => (
                      <div key={mod.id} className="flex items-center justify-between gap-4">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="h-2 w-2 shrink-0 rounded-pill"
                            style={{ backgroundColor: mod.color }}
                          />
                          <Text as="span" variant="label" tone="secondary" className="truncate font-normal">
                            {mod.name}
                          </Text>
                        </div>
                        <div className="flex shrink-0 items-center gap-3.5">
                          <ProgressBar
                            percent={mod.progress.percent}
                            height="h-1"
                            className="hidden w-24 sm:block"
                          />
                          <Text as="span" variant="mono" tone="muted" className="w-24 text-right">
                            {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                          </Text>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Section>

        {/* Right: Risks & Activity */}
        <div className="space-y-8 lg:col-span-5">
          {/* Risk Snapshot */}
          <Section
            title="焦点风险"
            action={
              <Button variant="ghost" size="xs" onClick={() => onNavigateTab("blockers")}>
                全部 →
              </Button>
            }
          >
            {topRisks.length === 0 ? (
              <div className="rounded-card bg-subtle px-5 py-6 text-center text-caption text-fg-muted">
                当前无阻塞或超期任务，项目推进健康
              </div>
            ) : (
              <div className="divide-y divide-hairline border-t border-hairline">
                {topRisks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task.id)}
                    className="group -mx-3 block w-[calc(100%+1.5rem)] rounded-control px-3 py-3.5 text-left transition-colors duration-[var(--duration-fast)] hover:bg-subtle"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Text as="span" variant="mono" tone="muted">
                          {task.key}
                        </Text>
                        {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
                        {task.isOverdue && (
                          <Badge tone="warning" size="xs" className="font-mono-code">
                            超期 {task.dueDate}
                          </Badge>
                        )}
                      </div>
                      <PriorityBadge priority={task.priority} compact />
                    </div>

                    <Text
                      variant="body"
                      className="mt-1.5 truncate font-medium transition-colors group-hover:text-accent"
                    >
                      {task.title}
                    </Text>

                    {task.isBlocked && task.blockReason && (
                      <Text variant="caption" tone="secondary" className="mt-1 line-clamp-2">
                        {task.blockReason}
                      </Text>
                    )}

                    <div className="mt-2.5 flex items-center justify-between">
                      <StatusPill name={task.status.name} color={task.status.color} />
                      {task.assignee && (
                        <span className="flex items-center gap-1.5 text-caption text-fg-muted">
                          <Avatar
                            name={task.assignee.name}
                            color={task.assignee.avatarColor}
                            src={task.assignee.avatarUrl}
                            size="xs"
                          />
                          <span>{task.assignee.name}</span>
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Section>

          {/* Activity Stream */}
          <Section title="最新动态">
            {activities.length === 0 ? (
              <div className="rounded-card bg-subtle px-5 py-6 text-center text-caption text-fg-muted">
                暂无动态记录
              </div>
            ) : (
              <div className="divide-y divide-hairline border-t border-hairline">
                {activities.slice(0, 7).map((act) => (
                  <div key={act.id} className="flex items-start gap-3 py-3.5">
                    <Avatar
                      name={act.actorUser?.name ?? "系统"}
                      color={act.actorUser?.avatarColor ?? "#52525b"}
                      src={act.actorUser?.avatarUrl}
                      size="sm"
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Text as="span" variant="label" className="font-medium">
                          {act.actorUser?.name ?? "系统"}
                        </Text>
                        {act.actorType === "AGENT" && <AgentBadge tokenName={act.mcpTokenName} />}
                        <Text as="span" variant="caption" tone="muted" className="ml-auto font-mono-code">
                          {formatRelativeTime(act.createdAt)}
                        </Text>
                      </div>
                      <Text variant="caption" tone="secondary" className="mt-0.5">
                        {act.summary}
                      </Text>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      </div>
    </FadeIn>
  );
}
