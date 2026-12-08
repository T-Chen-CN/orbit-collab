"use client";

import React, { useState } from "react";
import { AlertOctagon, CheckCircle2 } from "lucide-react";
import { tasksApi } from "@/client/api";
import { BlockerBadge, PriorityBadge, RoleTagBadge, StatusPill } from "@/components/domain";
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  FadeIn,
  PageHeader,
  Section,
  StaggerGroup,
  StaggerItem,
  Text,
} from "@/design-system";
import type { ProjectWorkspaceData, TaskItem, UserSummary } from "@/shared/types/orbit";
import { canRoleEditTask } from "@/shared/utils";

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
  const [resolvingIds, setResolvingIds] = useState<Record<string, boolean>>({});

  async function resolveBlocker(e: React.MouseEvent, task: TaskItem) {
    e.stopPropagation();
    if (resolvingIds[task.id]) return;
    setResolvingIds((prev) => ({ ...prev, [task.id]: true }));
    try {
      await tasksApi.update(task.id, { isBlocked: false, blockReason: "" });
      onToast({ title: `已解除 ${task.key} 的阻塞标记`, variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "操作失败", variant: "error" });
    } finally {
      setResolvingIds((prev) => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
    }
  }

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-8 px-6 py-8 md:px-8">
      <PageHeader
        title="风险与阻塞预警"
        description="自动聚合所有被标记阻塞、已超期和 4 天内到期的未完成任务，快速协同解除卡点。"
      />

      {/* Blocked Section */}
      <Section
        title="已阻塞任务"
        count={risks.blockedCount}
        dotColor="var(--status-danger-solid)"
      >
        {risks.blockedTasks.length === 0 ? (
          <EmptyState
            dotColor="var(--status-success-solid)"
            title="目前没有被阻塞的任务"
          />
        ) : (
          <StaggerGroup className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {risks.blockedTasks.map((task) => {
              const canEdit = canRoleEditTask(currentUser.role, currentUser.id, task.assigneeId);
              const isResolving = Boolean(resolvingIds[task.id]);
              return (
                <StaggerItem key={task.id}>
                  <Card
                    interactive
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectTask(task.id)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectTask(task.id);
                      }
                    }}
                    className="group relative overflow-hidden py-4 pl-5 pr-4 focus-visible:outline-2 focus-visible:outline-transparent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas"
                  >
                    <span className="absolute inset-y-0 left-0 w-[3px] bg-danger-solid" />

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Text as="span" variant="mono" tone="muted">
                          {task.key}
                        </Text>
                        <BlockerBadge reason={task.blockReason} />
                        <RoleTagBadge tag={task.roleTag} />
                      </div>
                      <PriorityBadge priority={task.priority} />
                    </div>

                    <Text
                      variant="body"
                      className="mt-2 font-medium transition-colors duration-[var(--duration-fast)] group-hover:text-accent"
                    >
                      {task.title}
                    </Text>

                    <div className="mt-2.5 flex items-start gap-2 rounded-control bg-subtle px-3 py-2 text-caption leading-relaxed text-fg-secondary">
                      <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                      <span>{task.blockReason || "未填写具体阻塞原因，点击补充"}</span>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between border-t border-hairline pt-3">
                      <div className="flex items-center gap-2.5">
                        <StatusPill name={task.status.name} color={task.status.color} />
                        {task.assignee && (
                          <span className="flex items-center gap-1.5 text-caption text-fg-secondary">
                            <Avatar
                              name={task.assignee.name}
                              color={task.assignee.avatarColor}
                              src={task.assignee.avatarUrl}
                              size="xs"
                            />
                            {task.assignee.name}
                          </span>
                        )}
                      </div>
                      {canEdit && (
                        <Button
                          variant="secondary"
                          size="xs"
                          loading={isResolving}
                          onClick={(e) => void resolveBlocker(e, task)}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="hover:border-success-border hover:text-success"
                        >
                          {!isResolving && <CheckCircle2 className="h-3.5 w-3.5" />}
                          <span>{isResolving ? "解除中..." : "标记已解除"}</span>
                        </Button>
                      )}
                    </div>
                  </Card>
                </StaggerItem>
              );
            })}
          </StaggerGroup>
        )}
      </Section>

      {/* Overdue & Due Soon */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Section
          title="已超期任务"
          count={risks.overdueCount}
          dotColor="var(--status-warning-solid)"
        >
          <Card className="divide-y divide-hairline overflow-hidden">
            {risks.overdueTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="relative flex w-full items-center justify-between gap-3 py-3 pl-4 pr-4 text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-subtle/75"
              >
                <span className="absolute inset-y-2.5 left-0 w-[2.5px] rounded-r-pill bg-warning-solid" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Text as="span" variant="mono" tone="muted">
                      {task.key}
                    </Text>
                    <Text as="span" variant="mono" tone="warning" className="font-medium">
                      截止 {task.dueDate}
                    </Text>
                  </div>
                  <Text variant="label" className="mt-1 truncate">
                    {task.title}
                  </Text>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill name={task.status.name} color={task.status.color} />
                  {task.assignee && (
                    <Avatar name={task.assignee.name} color={task.assignee.avatarColor} src={task.assignee.avatarUrl} size="xs" />
                  )}
                </div>
              </button>
            ))}
            {risks.overdueTasks.length === 0 && (
              <div className="p-6 text-center text-caption text-fg-muted">暂无已超期任务</div>
            )}
          </Card>
        </Section>

        <Section title="4 天内即将到期" count={risks.dueSoonCount} dotColor="var(--accent)">
          <Card className="divide-y divide-hairline overflow-hidden">
            {risks.dueSoonTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-subtle/75"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Text as="span" variant="mono" tone="muted">
                      {task.key}
                    </Text>
                    <Text as="span" variant="mono" tone="accent">
                      截止 {task.dueDate}
                    </Text>
                  </div>
                  <Text variant="label" className="mt-1 truncate">
                    {task.title}
                  </Text>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill name={task.status.name} color={task.status.color} />
                  {task.assignee && (
                    <Avatar name={task.assignee.name} color={task.assignee.avatarColor} src={task.assignee.avatarUrl} size="xs" />
                  )}
                </div>
              </button>
            ))}
            {risks.dueSoonTasks.length === 0 && (
              <div className="p-6 text-center text-caption text-fg-muted">近 4 天无临期任务</div>
            )}
          </Card>
        </Section>
      </div>
    </FadeIn>
  );
}
