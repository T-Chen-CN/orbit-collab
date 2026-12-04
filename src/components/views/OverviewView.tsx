"use client";

import React from "react";
import {
  AlertOctagon,
  CalendarClock,
  CheckCircle2,
  Clock,
  Flag,
  FolderKanban,
  Layers,
  TrendingUp,
} from "lucide-react";
import {
  AgentBadge,
  Avatar,
  BlockerBadge,
  PriorityBadge,
  ProgressBar,
  StatusPill,
} from "@/components/ui/primitives";
import { ProjectWorkspaceData } from "@/types/orbit";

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

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-6">
      {/* Project Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 md:flex-row md:items-center">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center rounded-md px-2 py-0.5 font-mono-code text-xs font-semibold text-white"
              style={{ backgroundColor: project.color }}
            >
              {project.key}
            </span>
            <h1 className="truncate text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              {project.name}
            </h1>
          </div>
          {project.description && (
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-[var(--text-secondary)]">
              {project.description}
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-muted)]">
            {project.startDate && project.targetDate && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <CalendarClock className="h-3.5 w-3.5" />
                排期周期：{project.startDate} ~ {project.targetDate}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Flag className="h-3.5 w-3.5" />
              {milestones.length} 个阶段里程碑 · {modules.length} 个功能模块
            </span>
          </div>
        </div>

        {/* Big Overall Progress Pill */}
        <div className="flex shrink-0 items-center gap-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-5 py-3.5">
          <div>
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">项目总完成度</div>
            <div className="mt-0.5 flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                {project.progress.percent}%
              </span>
              <span className="text-xs text-[var(--text-muted)]">
                {project.progress.completed} / {project.progress.total} 任务
              </span>
            </div>
            <ProgressBar
              percent={project.progress.percent}
              color={project.color}
              height="h-1.5"
              className="mt-2 w-40"
            />
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          onClick={() => onNavigateTab("hierarchy")}
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>已完成交付项</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-2xl font-semibold text-[var(--text-primary)]">
              {project.progress.completed}
            </span>
            <span className="text-xs text-[var(--text-muted)]">/ {project.progress.total}</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">按完成数量直算汇总</div>
        </button>

        <button
          onClick={() => onNavigateTab("kanban")}
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>进行中 / 联调测试</span>
            <TrendingUp className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {inProgressCount}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">点击切到执行看板</div>
        </button>

        <button
          onClick={() => onNavigateTab("blockers")}
          className="rounded-xl border border-rose-500/45 bg-[var(--bg-surface)] p-4 text-left transition-colors hover:border-rose-500/75"
        >
          <div className="flex items-center justify-between text-xs text-rose-600 dark:text-rose-400">
            <span>当前阻塞任务</span>
            <AlertOctagon className="h-4 w-4" />
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
            {risks.blockedCount}
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">需优先协同解除卡点</div>
        </button>

        <button
          onClick={() => onNavigateTab("gantt")}
          className="rounded-xl border border-amber-500/45 bg-[var(--bg-surface)] p-4 text-left transition-colors hover:border-amber-500/75"
        >
          <div className="flex items-center justify-between text-xs text-amber-600 dark:text-amber-400">
            <span>已超期 / 临期预警</span>
            <Clock className="h-4 w-4" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-semibold text-amber-600 dark:text-amber-400">
              {risks.overdueCount}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              超期 · {risks.dueSoonCount} 临期
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">点击切到甘特图调排期</div>
        </button>
      </div>

      {/* Main Split: Left Milestones & Modules Progress, Right Risks + Activity */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Milestone -> Module Progress Tree */}
        <div className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <Layers className="h-4 w-4 text-indigo-400" />
              阶段里程碑与功能模块进度
            </h2>
            <button
              onClick={() => onNavigateTab("hierarchy")}
              className="text-xs text-indigo-400 hover:text-indigo-300"
            >
              展开完整 WBS 层级 →
            </button>
          </div>

          <div className="space-y-3">
            {milestones.map((ms) => {
              const msModules = modules.filter((m) => m.milestoneId === ms.id);
              return (
                <div
                  key={ms.id}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Flag className="h-3.5 w-3.5 text-indigo-400" />
                        <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                          {ms.name}
                        </span>
                      </div>
                      {ms.description && (
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          {ms.description}
                        </p>
                      )}
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {ms.progress.percent}%
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {ms.progress.completed}/{ms.progress.total} · 截止 {ms.dueDate || "未定"}
                      </div>
                    </div>
                  </div>

                  <ProgressBar percent={ms.progress.percent} className="mt-3" />

                  {msModules.length > 0 && (
                    <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {msModules.map((mod) => (
                        <div
                          key={mod.id}
                          className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 truncate text-xs font-medium text-[var(--text-primary)]">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: mod.color }}
                              />
                              <span className="truncate">{mod.name}</span>
                            </span>
                            <span className="shrink-0 font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)]">
                              {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                            </span>
                          </div>
                          <ProgressBar
                            percent={mod.progress.percent}
                            color={mod.color}
                            height="h-1"
                            className="mt-2"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {modules.some((m) => !m.milestoneId) && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  未归属阶段里程碑的功能模块
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {modules
                    .filter((m) => !m.milestoneId)
                    .map((mod) => (
                      <div
                        key={mod.id}
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 truncate text-xs font-medium text-[var(--text-primary)]">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: mod.color }}
                            />
                            <span className="truncate">{mod.name}</span>
                          </span>
                          <span className="shrink-0 font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)]">
                            {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                          </span>
                        </div>
                        <ProgressBar
                          percent={mod.progress.percent}
                          color={mod.color}
                          height="h-1"
                          className="mt-2"
                        />
                      </div>
                    ))}
                </div>
              </div>
            )}

            {milestones.length === 0 && modules.length === 0 && (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-8 text-center text-xs text-[var(--text-muted)]">
                暂无里程碑，请到「层级视图」新建阶段与功能模块。
              </div>
            )}
          </div>
        </div>

        {/* Right: Risks & Live Activity Feed */}
        <div className="space-y-5 lg:col-span-5">
          {/* Risk & Blocker Snapshot */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                <AlertOctagon className="h-4 w-4 text-rose-500" />
                风险与阻塞高亮
              </h2>
              <button
                onClick={() => onNavigateTab("blockers")}
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                全部风险 →
              </button>
            </div>

            <div className="mt-3 space-y-2">
              {[...risks.blockedTasks, ...risks.overdueTasks.filter((o) => !o.isBlocked)]
                .slice(0, 5)
                .map((task) => (
                  <button
                    key={task.id}
                    onClick={() => onSelectTask(task.id)}
                    className={`w-full rounded-lg border bg-[var(--bg-sidebar)] p-2.5 text-left transition-colors hover:bg-[var(--bg-hover)] ${
                      task.isBlocked
                        ? "border-rose-500/45 hover:border-rose-500/75"
                        : "border-amber-500/45 hover:border-amber-500/75"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                          {task.key}
                        </span>
                        {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
                        {task.isOverdue && (
                          <span className="shrink-0 whitespace-nowrap rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                            超期 {task.dueDate}
                          </span>
                        )}
                      </div>
                      <PriorityBadge priority={task.priority} compact />
                    </div>
                    <div className="mt-1 truncate text-xs font-medium text-[var(--text-primary)]">
                      {task.title}
                    </div>
                    {task.isBlocked && task.blockReason && (
                      <div className="mt-1 line-clamp-2 text-[11px] text-rose-700 dark:text-rose-300">
                        阻塞原因：{task.blockReason}
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-between">
                      <StatusPill name={task.status.name} color={task.status.color} />
                      {task.assignee && (
                        <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                          <Avatar
                            name={task.assignee.name}
                            color={task.assignee.avatarColor}
                            size="xs"
                          />
                          {task.assignee.name}
                        </span>
                      )}
                    </div>
                  </button>
                ))}

              {risks.blockedCount === 0 && risks.overdueCount === 0 && (
                <div className="rounded-lg bg-[var(--bg-sidebar)] p-5 text-center text-xs text-emerald-400">
                  当前无阻塞或超期任务，项目推进健康！
                </div>
              )}
            </div>
          </div>

          {/* Dual-Track Activity Stream (HUMAN vs AGENT) */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <FolderKanban className="h-4 w-4 text-indigo-400" />
              人机协同动态流
            </h2>
            <div className="mt-3 space-y-2.5">
              {activities.slice(0, 8).map((act) => (
                <div
                  key={act.id}
                  className="flex items-start gap-2.5 border-b border-[var(--border-hairline)] pb-2.5 last:border-b-0 last:pb-0"
                >
                  <Avatar
                    name={act.actorUser?.name ?? "系统"}
                    color={act.actorUser?.avatarColor ?? "#6366f1"}
                    size="xs"
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-[var(--text-primary)]">
                        {act.actorUser?.name ?? "系统"}
                      </span>
                      {act.actorType === "AGENT" && <AgentBadge tokenName={act.mcpTokenName} />}
                      <span className="ml-auto text-[10px] text-[var(--text-muted)]">
                        {formatRelativeTime(act.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {act.summary}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
