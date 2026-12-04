"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Flag,
  FolderPlus,
  GitFork,
  Plus,
  Sparkles,
} from "lucide-react";
import {
  Avatar,
  BlockerBadge,
  Modal,
  PriorityBadge,
  ProgressBar,
  RoleTagBadge,
  StatusPill,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { ProjectWorkspaceData, TaskItem, UserSummary } from "@/types/orbit";

export function HierarchyView({
  workspace,
  currentUser,
  users,
  onSelectTask,
  onRefresh,
  onToast,
}: {
  workspace: ProjectWorkspaceData;
  currentUser: UserSummary;
  users: UserSummary[];
  onSelectTask: (taskId: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: { title: string; description?: string; variant?: "success" | "error" }) => void;
}) {
  const { project, milestones, modules, tasks } = workspace;
  const canWrite = currentUser.role !== "VIEWER";
  const isAdmin = currentUser.role === "ADMIN";

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [newMilestoneOpen, setNewMilestoneOpen] = useState(false);
  const [newModuleOpen, setNewModuleOpen] = useState(false);
  const [quickTaskTarget, setQuickTaskTarget] = useState<{
    moduleId: string | null;
    parentId: string | null;
    label: string;
  } | null>(null);
  const [splitTarget, setSplitTarget] = useState<TaskItem | null>(null);

  // Forms
  const [msName, setMsName] = useState("");
  const [msStart, setMsStart] = useState("");
  const [msDue, setMsDue] = useState("");

  const [modName, setModName] = useState("");
  const [modMilestoneId, setModMilestoneId] = useState(milestones[0]?.id ?? "");
  const [modColor, setModColor] = useState("#6366f1");

  const [taskTitle, setTaskTitle] = useState("");
  const [taskAssigneeId, setTaskAssigneeId] = useState("");
  const [taskRoleTag, setTaskRoleTag] = useState("");
  const [taskHours, setTaskHours] = useState("16");

  // Quick role-split state
  const [splitRows, setSplitRows] = useState([
    { title: "后端接口设计与实现", roleTag: "后端", assigneeId: "", estimatedHours: 24 },
    { title: "前端页面与交互开发", roleTag: "前端", assigneeId: "", estimatedHours: 24 },
    { title: "前后端端到端联调", roleTag: "联调", assigneeId: "", estimatedHours: 12 },
    { title: "功能验收与边界测试", roleTag: "测试", assigneeId: "", estimatedHours: 12 },
  ]);

  const toggle = (key: string) => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  async function handleCreateMilestone(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/projects/${project.id}/milestones`, {
        method: "POST",
        body: JSON.stringify({
          name: msName,
          startDate: msStart || null,
          dueDate: msDue || null,
        }),
      });
      setMsName("");
      setMsStart("");
      setMsDue("");
      setNewMilestoneOpen(false);
      onToast({ title: "里程碑已创建", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    }
  }

  async function handleCreateModule(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/projects/${project.id}/modules`, {
        method: "POST",
        body: JSON.stringify({
          name: modName,
          milestoneId: modMilestoneId || null,
          color: modColor,
        }),
      });
      setModName("");
      setNewModuleOpen(false);
      onToast({ title: "功能模块已创建", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    }
  }

  async function handleQuickCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!quickTaskTarget) return;
    const hoursNum = Number(taskHours);
    if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
      onToast({ title: "预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    try {
      await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          moduleId: quickTaskTarget.moduleId,
          parentId: quickTaskTarget.parentId,
          title: taskTitle,
          assigneeId: taskAssigneeId || null,
          roleTag: taskRoleTag || null,
          estimatedHours: hoursNum,
        }),
      });
      setTaskTitle("");
      setTaskRoleTag("");
      setTaskHours("16");
      setQuickTaskTarget(null);
      onToast({ title: "任务创建成功", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    }
  }

  async function handleSplitSubtasks(e: React.FormEvent) {
    e.preventDefault();
    if (!splitTarget) return;
    const validRows = splitRows.filter((r) => r.title.trim());
    if (validRows.length === 0) {
      onToast({ title: "请至少填写 1 条子任务", variant: "error" });
      return;
    }
    if (validRows.some((r) => !Number.isFinite(r.estimatedHours) || r.estimatedHours <= 0)) {
      onToast({ title: "每条子任务的预估工时都必须大于 0", variant: "error" });
      return;
    }
    try {
      await apiFetch(`/api/tasks/${splitTarget.id}/split`, {
        method: "POST",
        body: JSON.stringify({
          chainDependencies: true,
          subtasks: validRows.map((r) => ({
            title: `${splitTarget.title} · ${r.title.trim()}`,
            roleTag: r.roleTag,
            assigneeId: r.assigneeId || null,
            estimatedHours: r.estimatedHours,
          })),
        }),
      });
      setSplitTarget(null);
      onToast({
        title: "已一键拆分角色子任务",
        description: "已自动串联前后置依赖并同步至甘特图与看板",
        variant: "success",
      });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "拆分失败", variant: "error" });
    }
  }

  function renderTaskRow(task: TaskItem, depth: number) {
    const subtasks = tasks.filter((t) => t.parentId === task.id);
    const hasSubs = subtasks.length > 0;
    const isCollapsed = collapsed[`task:${task.id}`];

    return (
      <React.Fragment key={task.id}>
        <div
          className="group flex items-center gap-2 border-b border-[var(--border-hairline)] px-4 py-2 transition-colors hover:bg-[var(--bg-hover)]"
          style={{ paddingLeft: `${depth * 24 + 16}px` }}
        >
          {hasSubs ? (
            <button
              onClick={() => toggle(`task:${task.id}`)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <span className="inline-block w-4 shrink-0 text-center text-[var(--text-muted)]">
              {depth > 0 ? "└" : "•"}
            </span>
          )}

          <button
            onClick={() => onSelectTask(task.id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="shrink-0 font-mono-code text-[11px] text-[var(--text-muted)]">
              {task.key}
            </span>
            <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
              {task.title}
            </span>
            <RoleTagBadge tag={task.roleTag} />
            {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
            {task.isOverdue && (
              <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                超期
              </span>
            )}
          </button>

          {/* Actions on hover for parent tasks */}
          {canWrite && !task.parentId && (
            <div className="hidden items-center gap-1 group-hover:flex">
              <button
                onClick={() =>
                  setQuickTaskTarget({
                    moduleId: task.moduleId,
                    parentId: task.id,
                    label: `${task.key} 子任务`,
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3 w-3" />
                子任务
              </button>
              {!hasSubs && (
                <button
                  onClick={() => {
                    const memberUsers = users.filter((u) => u.role !== "VIEWER");
                    setSplitRows([
                      {
                        title: "后端接口实现",
                        roleTag: "后端",
                        assigneeId: memberUsers[1]?.id ?? "",
                        estimatedHours: 24,
                      },
                      {
                        title: "前端界面开发",
                        roleTag: "前端",
                        assigneeId: memberUsers[2]?.id ?? "",
                        estimatedHours: 24,
                      },
                      {
                        title: "端到端联调",
                        roleTag: "联调",
                        assigneeId: memberUsers[3]?.id ?? "",
                        estimatedHours: 12,
                      },
                      {
                        title: "回归与验收测试",
                        roleTag: "测试",
                        assigneeId: memberUsers[4]?.id ?? "",
                        estimatedHours: 12,
                      },
                    ]);
                    setSplitTarget(task);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                  一键拆角色
                </button>
              )}
            </div>
          )}

          {/* Progress pill for parent tasks */}
          {hasSubs && (
            <div className="flex w-24 shrink-0 items-center gap-1.5 tabular-nums">
              <ProgressBar percent={task.progress.percent} height="h-1" className="w-12" />
              <span className="font-mono-code text-[11px] text-[var(--text-secondary)]">
                {task.progress.completed}/{task.progress.total}
              </span>
            </div>
          )}

          <div className="w-24 shrink-0">
            <StatusPill name={task.status.name} color={task.status.color} />
          </div>

          <div className="w-10 shrink-0 text-center">
            <PriorityBadge priority={task.priority} compact />
          </div>

          <div className="hidden w-36 shrink-0 font-mono-code text-[11px] tabular-nums text-[var(--text-muted)] xl:block">
            {task.startDate && task.dueDate ? `${task.startDate.slice(5)} → ${task.dueDate.slice(5)}` : "未排期"}
          </div>

          <div className="w-24 shrink-0">
            {task.assignee ? (
              <span className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size="xs" />
                <span className="truncate">{task.assignee.name}</span>
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">未指派</span>
            )}
          </div>
        </div>

        {hasSubs && !isCollapsed && subtasks.map((sub) => renderTaskRow(sub, depth + 1))}
      </React.Fragment>
    );
  }

  const unassignedModules = modules.filter((m) => !m.milestoneId);
  const unassignedModuleTasks = tasks.filter((t) => !t.moduleId && !t.parentId);

  return (
    <div className="mx-auto max-w-[1240px] space-y-5 px-6 py-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            WBS 层级拆解与进度汇总
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            里程碑 → 功能模块 → 父任务 / 子任务，所有进度自动按已完成叶子任务占比向上汇总。
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setNewMilestoneOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <Flag className="h-3.5 w-3.5" />
                新建里程碑
              </button>
              <button
                type="button"
                onClick={() => {
                  setModMilestoneId(milestones[0]?.id ?? "");
                  setNewModuleOpen(true);
                }}
                className="orbit-btn-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                新建模块
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tree Container */}
      <div className="orbit-card overflow-hidden rounded-xl">
        {milestones.map((ms) => {
          const msMods = modules.filter((m) => m.milestoneId === ms.id);
          const msCollapsed = collapsed[`ms:${ms.id}`];

          return (
            <div key={ms.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
              {/* Milestone Row */}
              <div className="flex items-center justify-between gap-3 bg-[var(--bg-sidebar)] px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => toggle(`ms:${ms.id}`)}
                  className="flex items-center gap-2 text-left"
                >
                  {msCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                  )}
                  <Flag className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                    {ms.name}
                  </span>
                  {ms.dueDate && (
                    <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                      截止 {ms.dueDate}
                    </span>
                  )}
                </button>

                <div className="flex items-center gap-3 tabular-nums">
                  <ProgressBar percent={ms.progress.percent} color="var(--accent)" className="w-24" />
                  <span className="w-24 text-right font-mono-code text-xs font-medium text-[var(--text-primary)]">
                    {ms.progress.percent}% ({ms.progress.completed}/{ms.progress.total})
                  </span>
                </div>
              </div>

              {/* Modules inside Milestone */}
              {!msCollapsed &&
                msMods.map((mod) => {
                  const modTasks = tasks.filter((t) => t.moduleId === mod.id && !t.parentId);
                  const modCollapsed = collapsed[`mod:${mod.id}`];

                  return (
                    <div key={mod.id}>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 px-4 py-2 pl-8">
                        <button
                          type="button"
                          onClick={() => toggle(`mod:${mod.id}`)}
                          className="flex items-center gap-2 text-left"
                        >
                          {modCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                          )}
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: mod.color }}
                          />
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {mod.name}
                          </span>
                        </button>

                        <div className="flex items-center gap-3">
                          {canWrite && (
                            <button
                              type="button"
                              onClick={() =>
                                setQuickTaskTarget({
                                  moduleId: mod.id,
                                  parentId: null,
                                  label: `模块「${mod.name}」`,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            >
                              <Plus className="h-3 w-3" />
                              加任务
                            </button>
                          )}
                          <div className="flex items-center gap-2 tabular-nums">
                            <ProgressBar
                              percent={mod.progress.percent}
                              color={mod.progress.percent === 100 ? "#10b981" : "var(--accent)"}
                              height="h-1"
                              className="w-20"
                            />
                            <span className="w-20 text-right font-mono-code text-[11px] text-[var(--text-secondary)]">
                              {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                            </span>
                          </div>
                        </div>
                      </div>

                      {!modCollapsed &&
                        (modTasks.length > 0 ? (
                          modTasks.map((t) => renderTaskRow(t, 1))
                        ) : (
                          <div className="border-t border-[var(--border-hairline)] py-3 pl-16 text-xs text-[var(--text-muted)]">
                            该模块暂无任务
                          </div>
                        ))}
                    </div>
                  );
                })}
            </div>
          );
        })}

        {unassignedModules.map((mod) => {
          const modTasks = tasks.filter((t) => t.moduleId === mod.id && !t.parentId);
          const modCollapsed = collapsed[`mod:${mod.id}`];
          return (
            <div key={mod.id} className="border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between gap-3 bg-[var(--bg-subtle)]/45 px-4 py-2">
                <button
                  type="button"
                  onClick={() => toggle(`mod:${mod.id}`)}
                  className="flex items-center gap-2 text-left"
                >
                  {modCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  )}
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: mod.color }}
                  />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    未归属里程碑 · {mod.name}
                  </span>
                </button>
                <div className="flex items-center gap-3">
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() =>
                        setQuickTaskTarget({
                          moduleId: mod.id,
                          parentId: null,
                          label: `模块「${mod.name}」`,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Plus className="h-3 w-3" />
                      加任务
                    </button>
                  )}
                  <span className="font-mono-code text-[11px] text-[var(--text-secondary)]">
                    {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                  </span>
                </div>
              </div>
              {!modCollapsed &&
                (modTasks.length > 0 ? (
                  modTasks.map((t) => renderTaskRow(t, 0))
                ) : (
                  <div className="border-t border-[var(--border-hairline)] py-3 pl-10 text-xs text-[var(--text-muted)]">
                    该模块暂无任务
                  </div>
                ))}
            </div>
          );
        })}

        {unassignedModuleTasks.length > 0 && (
          <div className="border-t border-[var(--border-hairline)]">
            <div className="flex items-center justify-between bg-[var(--bg-subtle)]/45 px-4 py-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                未归属模块任务 ({unassignedModuleTasks.length})
              </span>
            </div>
            {unassignedModuleTasks.map((t) => renderTaskRow(t, 0))}
          </div>
        )}
      </div>

      {/* Modals */}
      <Modal
        open={newMilestoneOpen}
        onClose={() => setNewMilestoneOpen(false)}
        title="新建阶段里程碑"
      >
        <form onSubmit={handleCreateMilestone} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
              里程碑名称
            </label>
            <input
              required
              value={msName}
              onChange={(e) => setMsName(e.target.value)}
              placeholder="例如：M4 · 国际化与高可用升级"
              className="orbit-input h-9 w-full rounded-lg px-3 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                开始日期
              </label>
              <input
                type="date"
                value={msStart}
                onChange={(e) => setMsStart(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-3 font-mono-code text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                目标截止日期
              </label>
              <input
                type="date"
                value={msDue}
                onChange={(e) => setMsDue(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-3 font-mono-code text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
            <button
              type="button"
              onClick={() => setNewMilestoneOpen(false)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="orbit-btn-primary rounded-lg px-4 py-1.5 text-xs font-medium"
            >
              创建
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={newModuleOpen} onClose={() => setNewModuleOpen(false)} title="新建功能模块">
        <form onSubmit={handleCreateModule} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
              模块名称
            </label>
            <input
              required
              value={modName}
              onChange={(e) => setModName(e.target.value)}
              placeholder="例如：开放 MCP 集成网关"
              className="orbit-input h-9 w-full rounded-lg px-3 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                所属里程碑
              </label>
              <select
                value={modMilestoneId}
                onChange={(e) => setModMilestoneId(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
              >
                <option value="">暂不归属</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                标识色
              </label>
              <input
                type="color"
                value={modColor}
                onChange={(e) => setModColor(e.target.value)}
                className="h-9 w-full cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
            <button
              type="button"
              onClick={() => setNewModuleOpen(false)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="orbit-btn-primary rounded-lg px-4 py-1.5 text-xs font-medium"
            >
              创建
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(quickTaskTarget)}
        onClose={() => setQuickTaskTarget(null)}
        title={`新建任务 · ${quickTaskTarget?.label ?? ""}`}
      >
        <form onSubmit={handleQuickCreateTask} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
              任务标题
            </label>
            <input
              required
              autoFocus
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="输入具体的开发或交付任务..."
              className="orbit-input h-9 w-full rounded-lg px-3 text-xs"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                负责人
              </label>
              <select
                value={taskAssigneeId}
                onChange={(e) => setTaskAssigneeId(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
              >
                <option value="">未指派</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                角色标签
              </label>
              <input
                value={taskRoleTag}
                onChange={(e) => setTaskRoleTag(e.target.value)}
                placeholder="后端/前端/测试"
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                预估工时(h) <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="number"
                min="0.5"
                max="10000"
                step="0.5"
                value={taskHours}
                onChange={(e) => setTaskHours(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 font-mono-code text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
            <button
              type="button"
              onClick={() => setQuickTaskTarget(null)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="orbit-btn-primary rounded-lg px-4 py-1.5 text-xs font-medium"
            >
              创建任务
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(splitTarget)}
        onClose={() => setSplitTarget(null)}
        title={`一键按角色拆分子任务 · ${splitTarget?.key ?? ""}`}
        subtitle="将自动生成各角色子任务并按顺序串联前后置依赖（后端 → 前端 → 联调 → 测试）"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSplitSubtasks} className="space-y-3">
          <div className="space-y-2">
            {splitRows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-12 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-2"
              >
                <div className="col-span-2">
                  <input
                    value={row.roleTag}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, roleTag: e.target.value } : r))
                      )
                    }
                    className="orbit-input h-8 w-full rounded-md px-2 text-xs"
                  />
                </div>
                <div className="col-span-5">
                  <input
                    value={row.title}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                      )
                    }
                    className="orbit-input h-8 w-full rounded-md px-2 text-xs"
                  />
                </div>
                <div className="col-span-3">
                  <select
                    value={row.assigneeId}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, assigneeId: e.target.value } : r))
                      )
                    }
                    className="orbit-input h-8 w-full rounded-md px-2 text-xs"
                  >
                    <option value="">未指派</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <input
                    required
                    type="number"
                    min="0.5"
                    max="10000"
                    step="0.5"
                    value={row.estimatedHours}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, estimatedHours: Number(e.target.value) } : r
                        )
                      )
                    }
                    className="orbit-input h-8 w-full rounded-md px-2 font-mono-code text-xs"
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-3.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <GitFork className="h-3.5 w-3.5 text-[var(--accent)]" />
              自动按序建立 FS 甘特依赖链
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSplitTarget(null)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="orbit-btn-primary rounded-lg px-4 py-1.5 text-xs font-medium"
              >
                确认一键拆分
              </button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
