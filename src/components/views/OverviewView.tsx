"use client";

import React from "react";
import { AlertOctagon, ArrowUpRight, CalendarClock, Flag } from "lucide-react";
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
    <FadeIn className="mx-auto max-w-[1240px] space-y-6 px-6 py-6">
      {/* Clean Frameless Project Header */}
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ backgroundColor: project.color }}
            />
            <Text as="span" variant="mono" tone="muted" className="font-medium">
              {project.key}
            </Text>
            <Heading level="page" as="h1" className="truncate">
              {project.name}
            </Heading>
          </div>
          {project.description && (
            <Text variant="body" tone="secondary" className="mt-1.5 max-w-3xl leading-relaxed">
              {project.description}
            </Text>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-4 text-caption text-fg-muted">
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

      {/* Unified 4-Column Metric Strip */}
      <Card className="grid grid-cols-2 divide-y divide-hairline overflow-hidden sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <button
          type="button"
          onClick={() => onNavigateTab("hierarchy")}
          className="group p-4 text-left transition-colors duration-[var(--duration-fast)] hover:bg-subtle/70"
        >
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span>总体完成度</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-display font-semibold leading-none text-fg">
              {project.progress.percent}%
            </span>
            <Text as="span" variant="mono" tone="muted">
              {project.progress.completed}/{project.progress.total} 项
            </Text>
          </div>
          <ProgressBar
            percent={project.progress.percent}
            color="var(--accent)"
            height="h-1"
            className="mt-3"
          />
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("kanban")}
          className="group p-4 text-left transition-colors duration-[var(--duration-fast)] hover:bg-subtle/70"
        >
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-pill bg-accent" />
              进行中 / 联调测试
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-display font-semibold leading-none text-fg">
              {inProgressCount}
            </span>
            <Text as="span" variant="caption" tone="muted">
              项活跃
            </Text>
          </div>
          <Text variant="caption" tone="muted" className="mt-2.5">
            前往执行看板查看流转
          </Text>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("blockers")}
          className="group p-4 text-left transition-colors duration-[var(--duration-fast)] hover:bg-subtle/70"
        >
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-pill ${
                  risks.blockedCount > 0 ? "bg-danger-solid" : "bg-success-solid"
                }`}
              />
              当前阻塞任务
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span
              className={`text-display font-semibold leading-none ${
                risks.blockedCount > 0 ? "text-danger" : "text-fg"
              }`}
            >
              {risks.blockedCount}
            </span>
            <Text as="span" variant="caption" tone="muted">
              项受阻
            </Text>
          </div>
          <Text variant="caption" tone="muted" className="mt-2.5">
            {risks.blockedCount > 0 ? "需优先协同解除卡点" : "当前推进顺畅"}
          </Text>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("gantt")}
          className="group p-4 text-left transition-colors duration-[var(--duration-fast)] hover:bg-subtle/70"
        >
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-pill ${
                  risks.overdueCount > 0 ? "bg-warning-solid" : "bg-success-solid"
                }`}
              />
              超期 / 临期预警
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-fg-muted opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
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
          <Text variant="caption" tone="muted" className="mt-2.5">
            前往甘特图微调排期
          </Text>
        </button>
      </Card>

      {/* Main Split: Left Milestones & Modules, Right Risks + Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Milestone & Module List */}
        <Section
          title="阶段里程碑与模块进度"
          className="lg:col-span-7"
          action={
            <Button variant="ghost" size="xs" onClick={() => onNavigateTab("hierarchy")}>
              展开 WBS 层级 →
            </Button>
          }
        >
          {milestones.length === 0 && modules.length === 0 ? (
            <EmptyState
              title="暂无里程碑"
              description="请到「WBS 层级拆解」新建阶段与功能模块。"
              className="border-dashed border-strong"
            />
          ) : (
            <Card className="divide-y divide-hairline overflow-hidden">
              {milestones.map((ms) => {
                const msModules = modules.filter((m) => m.milestoneId === ms.id);
                return (
                  <div key={ms.id} className="p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <Text variant="body" className="font-semibold tracking-tight">
                          {ms.name}
                        </Text>
                        {ms.description && (
                          <Text variant="caption" tone="secondary" className="mt-0.5">
                            {ms.description}
                          </Text>
                        )}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <Text variant="mono" className="font-semibold">
                          {ms.progress.percent}%
                        </Text>
                        <Text variant="mono" tone="muted">
                          {ms.progress.completed}/{ms.progress.total} · {ms.dueDate || "未定"}
                        </Text>
                      </div>
                    </div>

                    <ProgressBar
                      percent={ms.progress.percent}
                      color="var(--accent)"
                      height="h-1"
                      className="mt-3"
                    />

                    {msModules.length > 0 && (
                      <div className="mt-3 divide-y divide-hairline rounded-control bg-subtle/55 px-3">
                        {msModules.map((mod) => (
                          <div
                            key={mod.id}
                            className="flex items-center justify-between gap-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-pill"
                                style={{ backgroundColor: mod.color }}
                              />
                              <Text as="span" variant="label" className="truncate">
                                {mod.name}
                              </Text>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <ProgressBar
                                percent={mod.progress.percent}
                                height="h-1"
                                className="hidden w-20 sm:block"
                              />
                              <Text
                                as="span"
                                variant="mono"
                                tone="secondary"
                                className="w-20 text-right"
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
                <div className="p-4">
                  <Text variant="label" tone="secondary" className="font-semibold">
                    未归属里程碑的功能模块
                  </Text>
                  <div className="mt-2.5 divide-y divide-hairline rounded-control bg-subtle/55 px-3">
                    {ungroupedModules.map((mod) => (
                      <div key={mod.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-pill"
                            style={{ backgroundColor: mod.color }}
                          />
                          <Text as="span" variant="label" className="truncate">
                            {mod.name}
                          </Text>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <ProgressBar
                            percent={mod.progress.percent}
                            height="h-1"
                            className="hidden w-20 sm:block"
                          />
                          <Text as="span" variant="mono" tone="secondary" className="w-20 text-right">
                            {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                          </Text>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}
        </Section>

        {/* Right: Risks & Activity */}
        <div className="space-y-6 lg:col-span-5">
          {/* Risk Snapshot */}
          <Section
            title="风险与阻塞"
            action={
              <Button variant="ghost" size="xs" onClick={() => onNavigateTab("blockers")}>
                全部风险 →
              </Button>
            }
          >
            <Card className="divide-y divide-hairline overflow-hidden">
              {topRisks.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-6 text-caption text-fg-muted">
                  <span className="h-2 w-2 rounded-pill bg-success-solid" />
                  <span>当前无阻塞或超期任务，项目推进健康</span>
                </div>
              ) : (
                topRisks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task.id)}
                    className="group relative block w-full py-3 pl-4 pr-3.5 text-left transition-colors duration-[var(--duration-fast)] hover:bg-subtle/75"
                  >
                    <span
                      className={`absolute inset-y-2.5 left-0 w-[2.5px] rounded-r-pill ${
                        task.isBlocked ? "bg-danger-solid" : "bg-warning-solid"
                      }`}
                    />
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
                      variant="label"
                      className="mt-1.5 truncate transition-colors group-hover:text-accent"
                    >
                      {task.title}
                    </Text>

                    {task.isBlocked && task.blockReason && (
                      <div className="mt-1 flex items-start gap-1.5 text-caption leading-relaxed text-fg-secondary">
                        <AlertOctagon className="mt-0.5 h-3 w-3 shrink-0 text-danger" />
                        <span className="line-clamp-2">{task.blockReason}</span>
                      </div>
                    )}

                    <div className="mt-2.5 flex items-center justify-between">
                      <StatusPill name={task.status.name} color={task.status.color} />
                      {task.assignee && (
                        <span className="flex items-center gap-1.5 text-caption text-fg-secondary">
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
                ))
              )}
            </Card>
          </Section>

          {/* Activity Stream */}
          <Section title="人机协同动态">
            <Card className="divide-y divide-hairline overflow-hidden">
              {activities.length === 0 ? (
                <div className="p-6 text-center text-caption text-fg-muted">暂无动态记录</div>
              ) : (
                activities.slice(0, 8).map((act) => (
                  <div key={act.id} className="flex items-start gap-2.5 px-4 py-3">
                    <Avatar
                      name={act.actorUser?.name ?? "系统"}
                      color={act.actorUser?.avatarColor ?? "#52525b"}
                      size="xs"
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Text as="span" variant="caption" className="font-medium">
                          {act.actorUser?.name ?? "系统"}
                        </Text>
                        {act.actorType === "AGENT" && <AgentBadge tokenName={act.mcpTokenName} />}
                        <Text as="span" variant="micro" tone="muted" className="ml-auto font-mono-code">
                          {formatRelativeTime(act.createdAt)}
                        </Text>
                      </div>
                      <Text variant="caption" tone="secondary" className="mt-0.5 leading-relaxed">
                        {act.summary}
                      </Text>
                    </div>
                  </div>
                ))
              )}
            </Card>
          </Section>
        </div>
      </div>
    </FadeIn>
  );
}
