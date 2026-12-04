"use client";

import React from "react";
import {
  AlertOctagon,
  ArrowUpRight,
  CalendarClock,
  Flag,
} from "lucide-react";
import {
  AgentBadge,
  Avatar,
  BlockerBadge,
  PriorityBadge,
  ProgressBar,
  StatusPill,
} from "@/components/ui/primitives";
import { ProjectWorkspaceData } from "@/shared/types/orbit";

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
    <div className="mx-auto max-w-[1240px] space-y-6 px-6 py-6">
      {/* Clean Frameless Project Header */}
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ backgroundColor: project.color }}
            />
            <span className="font-mono-code text-xs font-medium text-[var(--text-muted)]">
              {project.key}
            </span>
            <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {project.name}
            </h1>
          </div>
          {project.description && (
            <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {project.description}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
          {project.startDate && project.targetDate && (
            <span className="inline-flex items-center gap-1.5 font-mono-code text-[11.5px] tabular-nums">
              <CalendarClock className="h-3.5 w-3.5" />
              {project.startDate} ~ {project.targetDate}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-[11.5px]">
            <Flag className="h-3.5 w-3.5" />
            {milestones.length} 里程碑 · {modules.length} 模块
          </span>
        </div>
      </div>

      {/* Unified 4-Column Metric Strip (Zero duplication, zero heavy nested boxes) */}
      <div className="orbit-card grid grid-cols-2 divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <button
          type="button"
          onClick={() => onNavigateTab("hierarchy")}
          className="group p-4 text-left transition-colors hover:bg-[var(--bg-subtle)]/70"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>总体完成度</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-[24px] font-semibold leading-none tracking-tight text-[var(--text-primary)]">
              {project.progress.percent}%
            </span>
            <span className="font-mono-code text-xs text-[var(--text-muted)]">
              {project.progress.completed}/{project.progress.total} 项
            </span>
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
          className="group p-4 text-left transition-colors hover:bg-[var(--bg-subtle)]/70"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
              进行中 / 联调测试
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-[24px] font-semibold leading-none tracking-tight text-[var(--text-primary)]">
              {inProgressCount}
            </span>
            <span className="text-xs text-[var(--text-muted)]">项活跃</span>
          </div>
          <div className="mt-2.5 text-[11px] text-[var(--text-muted)]">前往执行看板查看流转</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("blockers")}
          className="group p-4 text-left transition-colors hover:bg-[var(--bg-subtle)]/70"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  risks.blockedCount > 0 ? "bg-rose-500" : "bg-emerald-500"
                }`}
              />
              当前阻塞任务
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span
              className={`text-[24px] font-semibold leading-none tracking-tight ${
                risks.blockedCount > 0
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-[var(--text-primary)]"
              }`}
            >
              {risks.blockedCount}
            </span>
            <span className="text-xs text-[var(--text-muted)]">项受阻</span>
          </div>
          <div className="mt-2.5 text-[11px] text-[var(--text-muted)]">
            {risks.blockedCount > 0 ? "需优先协同解除卡点" : "当前推进顺畅"}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("gantt")}
          className="group p-4 text-left transition-colors hover:bg-[var(--bg-subtle)]/70"
        >
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  risks.overdueCount > 0 ? "bg-amber-500" : "bg-emerald-500"
                }`}
              />
              超期 / 临期预警
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span
              className={`text-[24px] font-semibold leading-none tracking-tight ${
                risks.overdueCount > 0
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-[var(--text-primary)]"
              }`}
            >
              {risks.overdueCount}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              超期 · {risks.dueSoonCount} 临期
            </span>
          </div>
          <div className="mt-2.5 text-[11px] text-[var(--text-muted)]">前往甘特图微调排期</div>
        </button>
      </div>

      {/* Main Split: Left Milestones & Modules, Right Risks + Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Flat Hairline-Separated Milestone & Module List (No card-in-card nesting) */}
        <section className="space-y-3 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
              阶段里程碑与模块进度
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab("hierarchy")}
              className="text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              展开 WBS 层级 →
            </button>
          </div>

          {milestones.length === 0 && modules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-10 text-center text-xs text-[var(--text-muted)]">
              暂无里程碑，请到「WBS 层级拆解」新建阶段与功能模块。
            </div>
          ) : (
            <div className="orbit-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
              {milestones.map((ms) => {
                const msModules = modules.filter((m) => m.milestoneId === ms.id);
                return (
                  <div key={ms.id} className="p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                          {ms.name}
                        </div>
                        {ms.description && (
                          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                            {ms.description}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="font-mono-code text-[13px] font-semibold text-[var(--text-primary)]">
                          {ms.progress.percent}%
                        </div>
                        <div className="font-mono-code text-[11px] text-[var(--text-muted)]">
                          {ms.progress.completed}/{ms.progress.total} · {ms.dueDate || "未定"}
                        </div>
                      </div>
                    </div>

                    <ProgressBar
                      percent={ms.progress.percent}
                      color="var(--accent)"
                      height="h-1"
                      className="mt-3"
                    />

                    {msModules.length > 0 && (
                      <div className="mt-3 divide-y divide-[var(--border-hairline)] rounded-lg bg-[var(--bg-subtle)]/55 px-3">
                        {msModules.map((mod) => (
                          <div
                            key={mod.id}
                            className="flex items-center justify-between gap-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: mod.color }}
                              />
                              <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                                {mod.name}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <ProgressBar
                                percent={mod.progress.percent}
                                color={mod.progress.percent === 100 ? "#10b981" : "var(--accent)"}
                                height="h-1"
                                className="hidden w-20 sm:block"
                              />
                              <span className="w-20 text-right font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)]">
                                {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                              </span>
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
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">
                    未归属里程碑的功能模块
                  </div>
                  <div className="mt-2.5 divide-y divide-[var(--border-hairline)] rounded-lg bg-[var(--bg-subtle)]/55 px-3">
                    {ungroupedModules.map((mod) => (
                      <div key={mod.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: mod.color }}
                          />
                          <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                            {mod.name}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <ProgressBar
                            percent={mod.progress.percent}
                            color={mod.progress.percent === 100 ? "#10b981" : "var(--accent)"}
                            height="h-1"
                            className="hidden w-20 sm:block"
                          />
                          <span className="w-20 text-right font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)]">
                            {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right: Risks & Activity */}
        <section className="space-y-6 lg:col-span-5">
          {/* Risk Snapshot */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
                风险与阻塞
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab("blockers")}
                className="text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                全部风险 →
              </button>
            </div>

            <div className="orbit-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
              {topRisks.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-6 text-xs text-[var(--text-muted)]">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  <span>当前无阻塞或超期任务，项目推进健康</span>
                </div>
              ) : (
                topRisks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task.id)}
                    className="group relative block w-full py-3 pl-4 pr-3.5 text-left transition-colors hover:bg-[var(--bg-subtle)]/75"
                  >
                    <span
                      className={`absolute inset-y-2.5 left-0 w-[2.5px] rounded-r-full ${
                        task.isBlocked ? "bg-rose-500" : "bg-amber-500"
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                          {task.key}
                        </span>
                        {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
                        {task.isOverdue && (
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-500/10 px-1.5 py-0.5 font-mono-code text-[10.5px] font-medium text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:text-amber-400">
                            超期 {task.dueDate}
                          </span>
                        )}
                      </div>
                      <PriorityBadge priority={task.priority} compact />
                    </div>

                    <div className="mt-1.5 truncate text-[13px] font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                      {task.title}
                    </div>

                    {task.isBlocked && task.blockReason && (
                      <div className="mt-1 flex items-start gap-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        <AlertOctagon className="mt-0.5 h-3 w-3 shrink-0 text-rose-500" />
                        <span className="line-clamp-2">{task.blockReason}</span>
                      </div>
                    )}

                    <div className="mt-2.5 flex items-center justify-between">
                      <StatusPill name={task.status.name} color={task.status.color} />
                      {task.assignee && (
                        <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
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
            </div>
          </div>

          {/* Activity Stream */}
          <div className="space-y-3">
            <h2 className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
              人机协同动态
            </h2>
            <div className="orbit-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
              {activities.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--text-muted)]">暂无动态记录</div>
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
                        <span className="text-xs font-medium text-[var(--text-primary)]">
                          {act.actorUser?.name ?? "系统"}
                        </span>
                        {act.actorType === "AGENT" && <AgentBadge tokenName={act.mcpTokenName} />}
                        <span className="ml-auto font-mono-code text-[10.5px] text-[var(--text-muted)]">
                          {formatRelativeTime(act.createdAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {act.summary}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
