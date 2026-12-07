"use client";

import React from "react";
import { ArrowUpRight, CalendarClock, Flag } from "lucide-react";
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
  EmptyState,
  FadeIn,
  Heading,
  ProgressBar,
  Section,
  Text,
} from "@/design-system";
import type { ProjectWorkspaceData } from "@/shared/types/orbit";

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
          <div className="flex items-center justify-between text-caption font-medium text-fg-muted">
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
          <div className="flex items-center justify-between text-caption font-medium text-fg-muted">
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
          <div className="flex items-center justify-between text-caption font-medium text-fg-muted">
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
          <div className="flex items-center justify-between text-caption font-medium text-fg-muted">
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

      {/* Main Split: Left Milestones & Modules (No Box-in-Box!), Right Risks + Activity */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Milestone & Module List */}
        <Section
          title="阶段里程碑"
          className="lg:col-span-7"
          action={
            <Button variant="ghost" size="xs" onClick={() => onNavigateTab("hierarchy")}>
              查看 WBS →
            </Button>
          }
        >
          {milestones.length === 0 && modules.length === 0 ? (
            <EmptyState
              title="暂无里程碑"
              description="请到「WBS 层级拆解」新建阶段与功能模块。"
            />
          ) : (
            <div className="divide-y divide-hairline border-t border-hairline">
              {milestones.map((ms) => {
                const msModules = modules.filter((m) => m.milestoneId === ms.id);
                return (
                  <div key={ms.id} className="py-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <Text variant="body" className="font-semibold tracking-tight">
                          {ms.name}
                        </Text>
                        {ms.description && (
                          <Text variant="caption" tone="secondary" className="mt-1">
                            {ms.description}
                          </Text>
                        )}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <Text variant="label" className="font-mono-code font-semibold">
                          {ms.progress.percent}%
                        </Text>
                        <Text variant="caption" tone="muted" className="font-mono-code">
                          {ms.progress.completed}/{ms.progress.total}
                          {ms.dueDate ? ` · ${ms.dueDate}` : ""}
                        </Text>
                      </div>
                    </div>

                    <ProgressBar
                      percent={ms.progress.percent}
                      color="var(--accent)"
                      height="h-1.5"
                      className="mt-3.5"
                    />

                    {msModules.length > 0 && (
                      <div className="mt-4 space-y-2.5 pl-1">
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
                    )}
                  </div>
                );
              })}

              {ungroupedModules.length > 0 && (
                <div className="py-5">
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
