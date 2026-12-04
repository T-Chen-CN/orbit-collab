"use client";

import React from "react";
import { AlertOctagon, CalendarClock, CheckCircle2, Clock } from "lucide-react";
import {
  Avatar,
  BlockerBadge,
  PriorityBadge,
  RoleTagBadge,
  StatusPill,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { ProjectWorkspaceData, TaskItem, UserSummary } from "@/types/orbit";

export function BlockersView({
  workspace,
  currentUser,
  onSelectTask,
  onRefresh,
  onToast,
}: {
  workspace: ProjectWorkspaceData;
  currentUser: UserSummary;
  onSelectTask: (id: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: { title: string; variant?: "success" | "error" }) => void;
}) {
  const { risks } = workspace;
  const canWrite = currentUser.role !== "VIEWER";

  async function resolveBlocker(e: React.MouseEvent, task: TaskItem) {
    e.stopPropagation();
    try {
      await apiFetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isBlocked: false, blockReason: "" }),
      });
      onToast({ title: `已解除 ${task.key} 的阻塞标记`, variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "操作失败", variant: "error" });
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <h1 className="text-base font-semibold text-[var(--text-primary)]">风险与阻塞预警面板</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          自动聚合所有被标记阻塞、已超期和 4 天内到期的未完成任务，替代低效口头站会。
        </p>
      </div>

      {/* Blocked Section */}
      <section className="space-y-2.5">
        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-500">
          <AlertOctagon className="h-4 w-4" />
          已阻塞任务 ({risks.blockedCount})
        </h2>
        {risks.blockedTasks.length === 0 ? (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center text-xs text-emerald-400">
            目前没有被阻塞的任务
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {risks.blockedTasks.map((task) => (
              <div
                key={task.id}
                onClick={() => onSelectTask(task.id)}
                className="cursor-pointer rounded-xl border border-rose-500/50 bg-[var(--bg-surface)] p-4 transition-colors hover:border-rose-500/80"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-code text-xs text-[var(--text-muted)]">
                      {task.key}
                    </span>
                    <BlockerBadge reason={task.blockReason} />
                    <RoleTagBadge tag={task.roleTag} />
                  </div>
                  <PriorityBadge priority={task.priority} />
                </div>
                <div className="mt-2 text-sm font-medium text-[var(--text-primary)]">
                  {task.title}
                </div>
                <div className="mt-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {task.blockReason || "未填写具体阻塞原因，点击补充"}
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <StatusPill name={task.status.name} color={task.status.color} />
                    {task.assignee && (
                      <span className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <Avatar
                          name={task.assignee.name}
                          color={task.assignee.avatarColor}
                          size="xs"
                        />
                        {task.assignee.name}
                      </span>
                    )}
                  </div>
                  {canWrite && (
                    <button
                      onClick={(e) => resolveBlocker(e, task)}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-500/50 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      标记已解除
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Overdue & Due Soon */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="space-y-2.5">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-500">
            <Clock className="h-4 w-4" />
            已超期任务 ({risks.overdueCount})
          </h2>
          <div className="space-y-2">
            {risks.overdueTasks.map((task) => (
              <button
                key={task.id}
                onClick={() => onSelectTask(task.id)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-[var(--bg-surface)] px-4 py-3 text-left hover:border-amber-500/80"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-code text-xs text-[var(--text-muted)]">
                      {task.key}
                    </span>
                    <span className="font-mono-code text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      截止 {task.dueDate}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-xs font-medium text-[var(--text-primary)]">
                    {task.title}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill name={task.status.name} color={task.status.color} />
                  {task.assignee && (
                    <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size="xs" />
                  )}
                </div>
              </button>
            ))}
            {risks.overdueTasks.length === 0 && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-center text-xs text-[var(--text-muted)]">
                暂无已超期任务
              </div>
            )}
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
            <CalendarClock className="h-4 w-4" />
            4 天内即将到期 ({risks.dueSoonCount})
          </h2>
          <div className="space-y-2">
            {risks.dueSoonTasks.map((task) => (
              <button
                key={task.id}
                onClick={() => onSelectTask(task.id)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-left hover:border-[var(--border-strong)]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-code text-xs text-[var(--text-muted)]">
                      {task.key}
                    </span>
                    <span className="font-mono-code text-[11px] text-sky-400">
                      截止 {task.dueDate}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-xs font-medium text-[var(--text-primary)]">
                    {task.title}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill name={task.status.name} color={task.status.color} />
                  {task.assignee && (
                    <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size="xs" />
                  )}
                </div>
              </button>
            ))}
            {risks.dueSoonTasks.length === 0 && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-center text-xs text-[var(--text-muted)]">
                近 4 天无临期任务
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
