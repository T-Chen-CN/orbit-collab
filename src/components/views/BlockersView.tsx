"use client";

import React from "react";
import { AlertOctagon, CheckCircle2 } from "lucide-react";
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
    <div className="mx-auto max-w-[1200px] space-y-6 px-6 py-6">
      <div>
        <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
          风险与阻塞预警
        </h1>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          自动聚合所有被标记阻塞、已超期和 4 天内到期的未完成任务，快速协同解除卡点。
        </p>
      </div>

      {/* Blocked Section */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <span className="h-2 w-2 rounded-full bg-rose-500" />
          <span>已阻塞任务</span>
          <span className="font-mono-code text-[11px] font-normal text-[var(--text-muted)]">
            {risks.blockedCount}
          </span>
        </div>

        {risks.blockedTasks.length === 0 ? (
          <div className="orbit-card flex items-center justify-center gap-2 rounded-xl p-8 text-xs text-[var(--text-muted)]">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span>目前没有被阻塞的任务</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {risks.blockedTasks.map((task) => (
              <div
                key={task.id}
                onClick={() => onSelectTask(task.id)}
                className="orbit-card group relative cursor-pointer overflow-hidden rounded-xl py-4 pl-5 pr-4 transition-all hover:border-[var(--border-strong)]"
              >
                <span className="absolute inset-y-0 left-0 w-[3px] bg-rose-500" />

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

                <div className="mt-2 text-[14px] font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                  {task.title}
                </div>

                <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                  <span>{task.blockReason || "未填写具体阻塞原因，点击补充"}</span>
                </div>

                <div className="mt-3.5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3">
                  <div className="flex items-center gap-2.5">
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
                      type="button"
                      onClick={(e) => resolveBlocker(e, task)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] shadow-xs transition-colors hover:border-emerald-500/40 hover:text-emerald-600 dark:hover:text-emerald-400"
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
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            <span>已超期任务</span>
            <span className="font-mono-code text-[11px] font-normal text-[var(--text-muted)]">
              {risks.overdueCount}
            </span>
          </div>

          <div className="orbit-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
            {risks.overdueTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="relative flex w-full items-center justify-between gap-3 py-3 pl-4 pr-4 text-left transition-colors hover:bg-[var(--bg-subtle)]/75"
              >
                <span className="absolute inset-y-2.5 left-0 w-[2.5px] rounded-r-full bg-amber-500" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                      {task.key}
                    </span>
                    <span className="font-mono-code text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      截止 {task.dueDate}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[13px] font-medium text-[var(--text-primary)]">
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
              <div className="p-6 text-center text-xs text-[var(--text-muted)]">暂无已超期任务</div>
            )}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
            <span>4 天内即将到期</span>
            <span className="font-mono-code text-[11px] font-normal text-[var(--text-muted)]">
              {risks.dueSoonCount}
            </span>
          </div>

          <div className="orbit-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
            {risks.dueSoonTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)]/75"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                      {task.key}
                    </span>
                    <span className="font-mono-code text-[11px] text-[var(--accent)]">
                      截止 {task.dueDate}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[13px] font-medium text-[var(--text-primary)]">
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
              <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                近 4 天无临期任务
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
