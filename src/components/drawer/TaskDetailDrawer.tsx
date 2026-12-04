"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  Clock,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Link2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  AgentBadge,
  Avatar,
  Modal,
  ProgressBar,
  RoleTagBadge,
  StatusPill,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { TaskDetailData, ToastItem, UserSummary } from "@/types/orbit";

export function TaskDetailDrawer({
  taskId,
  currentUser,
  users,
  refreshSignal = 0,
  onClose,
  onSelectTask,
  onRefresh,
  onToast,
}: {
  taskId: string | null;
  currentUser: UserSummary;
  users: UserSummary[];
  refreshSignal?: number;
  onClose: () => void;
  onSelectTask: (id: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const [detail, setDetail] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  // Editable draft fields
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [estHoursInput, setEstHoursInput] = useState("");
  const [roleTagInput, setRoleTagInput] = useState("");
  const [newSubTitle, setNewSubTitle] = useState("");
  const [newSubRole, setNewSubRole] = useState("后端");
  const [newSubAssignee, setNewSubAssignee] = useState("");
  const [newSubHours, setNewSubHours] = useState("4");
  const [selectedPredId, setSelectedPredId] = useState("");
  const [logHours, setLogHours] = useState("2");
  const [logNote, setLogNote] = useState("");

  const reqSeqRef = useRef(0);
  const focusedFieldRef = useRef<string | null>(null);
  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const canWrite = currentUser.role !== "VIEWER";

  useEffect(() => {
    if (!taskId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !deleteConfirmOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [taskId, onClose, deleteConfirmOpen]);

  const syncDraftFields = useCallback((task: TaskDetailData, forceAll: boolean) => {
    if (forceAll || focusedFieldRef.current !== "title") setTitle(task.title);
    if (forceAll || focusedFieldRef.current !== "description") setDescription(task.description);
    if (forceAll || focusedFieldRef.current !== "blockReason") setBlockReason(task.blockReason);
    if (forceAll || focusedFieldRef.current !== "estimatedHours") {
      setEstHoursInput(String(task.estimatedHours));
    }
    if (forceAll || focusedFieldRef.current !== "roleTag") setRoleTagInput(task.roleTag ?? "");
  }, []);

  const loadDetail = useCallback(
    async (id: string, isBackgroundRefresh = false) => {
      const seq = ++reqSeqRef.current;
      if (!isBackgroundRefresh) setLoading(true);
      try {
        const res = await apiFetch<{ task: TaskDetailData }>(`/api/tasks/${id}`);
        if (seq !== reqSeqRef.current) return;
        setDetail(res.task);
        syncDraftFields(res.task, !isBackgroundRefresh);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (!isBackgroundRefresh) {
          onToastRef.current({
            title: err instanceof Error ? err.message : "加载任务详情失败",
            variant: "error",
          });
        }
      } finally {
        if (seq === reqSeqRef.current && !isBackgroundRefresh) setLoading(false);
      }
    },
    [syncDraftFields]
  );

  useEffect(() => {
    if (taskId) {
      void loadDetail(taskId, false);
    } else {
      setDetail(null);
      setDeleteConfirmOpen(false);
    }
  }, [taskId, loadDetail]);

  // Keep open drawer synchronized with live SSE updates
  useEffect(() => {
    if (taskId && refreshSignal > 0) {
      void loadDetail(taskId, true);
    }
  }, [taskId, refreshSignal, loadDetail]);

  if (!taskId) return null;

  async function patchField(patch: Record<string, unknown>) {
    if (!detail || !canWrite) return;
    try {
      const res = await apiFetch<{
        task: TaskDetailData;
        cascaded: { key: string; newDueDate: string }[];
        undoSnapshot: { taskId: string; startDate: string | null; dueDate: string | null }[];
      }>(`/api/tasks/${detail.id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setDetail(res.task);
      syncDraftFields(res.task, true);
      await onRefresh();

      if (res.cascaded && res.cascaded.length > 0) {
        const snapshot = res.undoSnapshot;
        const projId = detail.projectId;
        const tid = detail.id;
        onToast({
          title: `已自动级联顺延 ${res.cascaded.length} 条下游依赖任务`,
          description: res.cascaded.map((c) => `${c.key} → ${c.newDueDate}`).join("，"),
          variant: "warning",
          actionLabel: "撤销本次顺延",
          onAction: async () => {
            await apiFetch("/api/tasks/restore-schedule", {
              method: "POST",
              body: JSON.stringify({ projectId: projId, items: snapshot }),
            });
            await onRefresh();
            await loadDetail(tid, true);
          },
        });
      }
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "更新失败", variant: "error" });
      if (detail) syncDraftFields(detail, true);
    }
  }

  async function handleAddSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !newSubTitle.trim()) return;
    const hoursNum = Number(newSubHours);
    if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
      onToast({ title: "子任务预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    try {
      await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          projectId: detail.projectId,
          moduleId: detail.moduleId,
          parentId: detail.id,
          title: newSubTitle.trim(),
          roleTag: newSubRole || null,
          assigneeId: newSubAssignee || null,
          startDate: detail.startDate,
          dueDate: detail.dueDate,
          estimatedHours: hoursNum,
        }),
      });
      setNewSubTitle("");
      setNewSubHours("4");
      await loadDetail(detail.id, true);
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建子任务失败", variant: "error" });
    }
  }

  async function handleAddDependency(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !selectedPredId) return;
    try {
      await apiFetch("/api/dependencies", {
        method: "POST",
        body: JSON.stringify({ predecessorId: selectedPredId, successorId: detail.id }),
      });
      setSelectedPredId("");
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({ title: "已添加前置依赖", variant: "success" });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "添加依赖失败", variant: "error" });
    }
  }

  async function handleRemoveDependency(depId: string) {
    if (!detail) return;
    try {
      await apiFetch(`/api/dependencies/${depId}`, { method: "DELETE" });
      await loadDetail(detail.id, true);
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "移除失败", variant: "error" });
    }
  }

  async function handleLogTime(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`/api/tasks/${detail.id}/time-logs`, {
        method: "POST",
        body: JSON.stringify({ hours: Number(logHours), note: logNote }),
      });
      setLogNote("");
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({ title: `已补录实际耗时 ${logHours}h`, variant: "success" });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "记录耗时失败", variant: "error" });
    }
  }

  async function handleConfirmDelete() {
    if (!detail) return;
    try {
      await apiFetch(`/api/tasks/${detail.id}`, { method: "DELETE" });
      setDeleteConfirmOpen(false);
      onToast({ title: `已删除 ${detail.key}`, variant: "success" });
      onClose();
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "删除失败", variant: "error" });
    }
  }

  const candidatePredecessors = (detail?.projectTasks ?? []).filter(
    (t) => t.id !== detail?.id && !detail?.predecessors.some((p) => p.taskId === t.id)
  );

  // Include current assignee in dropdown if it was a historically disabled user
  const assigneeOptions =
    detail?.assignee && !users.some((u) => u.id === detail.assignee!.id)
      ? [
          ...users,
          {
            id: detail.assignee.id,
            name: `${detail.assignee.name}（已停用）`,
            title: detail.assignee.title,
          },
        ]
      : users;

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[1px]"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="flex h-full w-full max-w-[560px] flex-col border-l border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
          {/* Top Bar */}
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3">
            <div className="flex items-center gap-2">
              {detail && (
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)]">
                  {detail.projectKey}
                </span>
              )}
              {detail?.parent && (
                <>
                  <button
                    onClick={() => onSelectTask(detail.parent!.id)}
                    className="font-mono-code text-xs text-indigo-400 hover:underline"
                  >
                    {detail.parent.key}
                  </button>
                  <span className="text-xs text-[var(--text-muted)]">/</span>
                </>
              )}
              <span className="font-mono-code text-xs font-semibold text-[var(--text-primary)]">
                {detail?.key ?? "..."}
              </span>
              {detail?.isBlocked && (
                <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-400">
                  <AlertOctagon className="h-3 w-3" />
                  阻塞中
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {canWrite && detail && (
                <button
                  onClick={() => setDeleteConfirmOpen(true)}
                  title="删除任务"
                  className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              <button
                onClick={onClose}
                className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {loading || !detail ? (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">加载任务详情...</div>
            ) : (
              <>
                {/* Title & Description */}
                <div className="space-y-2">
                  <input
                    disabled={!canWrite}
                    value={title}
                    onFocus={() => {
                      focusedFieldRef.current = "title";
                    }}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={() => {
                      focusedFieldRef.current = null;
                      if (title.trim() && title.trim() !== detail.title) {
                        void patchField({ title: title.trim() });
                      } else {
                        setTitle(detail.title);
                      }
                    }}
                    className="w-full bg-transparent text-base font-semibold text-[var(--text-primary)] outline-none focus:rounded focus:ring-1 focus:ring-indigo-500/40"
                  />
                  <textarea
                    disabled={!canWrite}
                    rows={3}
                    value={description}
                    onFocus={() => {
                      focusedFieldRef.current = "description";
                    }}
                    onChange={(e) => setDescription(e.target.value)}
                    onBlur={() => {
                      focusedFieldRef.current = null;
                      if (description !== detail.description) void patchField({ description });
                    }}
                    placeholder="补充任务需求背景、接口约定或验收标准..."
                    className="w-full resize-none rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-secondary)] outline-none focus:border-indigo-500"
                  />
                </div>

                {/* Blocker Callout Control */}
                <div
                  className={cn(
                    "rounded-xl border p-3 transition-colors",
                    detail.isBlocked
                      ? "border-rose-500/40 bg-rose-500/10"
                      : "border-[var(--border-hairline)] bg-[var(--bg-sidebar)]"
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <AlertOctagon
                        className={cn("h-4 w-4", detail.isBlocked ? "text-rose-400" : "text-[var(--text-muted)]")}
                      />
                      独立阻塞标记（不改变原阶段，自动上浮至风险面板）
                    </span>
                    <button
                      disabled={!canWrite}
                      onClick={() =>
                        void patchField({
                          isBlocked: !detail.isBlocked,
                          blockReason: !detail.isBlocked ? blockReason || "等待依赖或外部协同" : "",
                        })
                      }
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50",
                        detail.isBlocked
                          ? "bg-rose-500 text-white hover:bg-rose-400"
                          : "border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      )}
                    >
                      {detail.isBlocked ? "解除阻塞" : "标记阻塞"}
                    </button>
                  </div>
                  {detail.isBlocked && (
                    <div className="mt-2 flex gap-2">
                      <input
                        disabled={!canWrite}
                        value={blockReason}
                        onFocus={() => {
                          focusedFieldRef.current = "blockReason";
                        }}
                        onChange={(e) => setBlockReason(e.target.value)}
                        onBlur={() => {
                          focusedFieldRef.current = null;
                          if (blockReason !== detail.blockReason) {
                            void patchField({ isBlocked: true, blockReason });
                          }
                        }}
                        placeholder="填写具体卡点原因..."
                        className="flex-1 rounded-md border border-rose-500/30 bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                      />
                    </div>
                  )}
                </div>

                {/* Property Grid (strictly bound to detail.projectStatuses & detail.projectModules!) */}
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5 text-xs">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">工作流状态</label>
                    <select
                      disabled={!canWrite}
                      value={detail.statusId}
                      onChange={(e) => void patchField({ statusId: e.target.value })}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs outline-none"
                    >
                      {detail.projectStatuses.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">负责人</label>
                    <select
                      disabled={!canWrite}
                      value={detail.assigneeId ?? ""}
                      onChange={(e) => void patchField({ assigneeId: e.target.value || null })}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs outline-none"
                    >
                      <option value="">未指派</option>
                      {assigneeOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}（{u.title}）
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">优先级</label>
                    <select
                      disabled={!canWrite}
                      value={detail.priority}
                      onChange={(e) => void patchField({ priority: e.target.value })}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs outline-none"
                    >
                      <option value="URGENT">紧急</option>
                      <option value="HIGH">高</option>
                      <option value="MEDIUM">中</option>
                      <option value="LOW">低</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      所属功能模块{detail.parentId ? "（跟随父任务）" : ""}
                    </label>
                    <select
                      disabled={!canWrite || Boolean(detail.parentId)}
                      value={detail.moduleId ?? ""}
                      onChange={(e) => void patchField({ moduleId: e.target.value || null })}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs outline-none disabled:opacity-60"
                    >
                      <option value="">未归属模块</option>
                      {detail.projectModules.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">开始日期</label>
                    <input
                      disabled={!canWrite}
                      type="date"
                      value={detail.startDate ?? ""}
                      onChange={(e) => void patchField({ startDate: e.target.value || null })}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono-code text-xs outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      截止日期（改晚自动顺延下游）
                    </label>
                    <input
                      disabled={!canWrite}
                      type="date"
                      value={detail.dueDate ?? ""}
                      onChange={(e) => void patchField({ dueDate: e.target.value || null })}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono-code text-xs outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      预估工时 (h) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      disabled={!canWrite}
                      required
                      type="number"
                      min="0.5"
                      max="10000"
                      step="0.5"
                      value={estHoursInput}
                      onFocus={() => {
                        focusedFieldRef.current = "estimatedHours";
                      }}
                      onChange={(e) => setEstHoursInput(e.target.value)}
                      onBlur={() => {
                        focusedFieldRef.current = null;
                        const nextVal = Number(estHoursInput);
                        if (!estHoursInput.trim() || !Number.isFinite(nextVal) || nextVal <= 0) {
                          onToast({ title: "预估工时不能为空且必须大于 0", variant: "error" });
                          setEstHoursInput(String(detail.estimatedHours));
                          return;
                        }
                        if (nextVal !== detail.estimatedHours) {
                          void patchField({ estimatedHours: nextVal });
                        }
                      }}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono-code text-xs outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">角色标签</label>
                    <input
                      disabled={!canWrite}
                      value={roleTagInput}
                      onFocus={() => {
                        focusedFieldRef.current = "roleTag";
                      }}
                      onChange={(e) => setRoleTagInput(e.target.value)}
                      placeholder="后端 / 前端 / 联调 / 测试"
                      onBlur={() => {
                        focusedFieldRef.current = null;
                        const nextVal = roleTagInput.trim() || null;
                        if (nextVal !== detail.roleTag) {
                          void patchField({ roleTag: nextVal });
                        }
                      }}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs outline-none"
                    />
                  </div>
                </div>

                {/* Subtasks (only on top-level tasks) */}
                {!detail.parentId &&
                  (() => {
                    const subTotal = detail.subtasks.length;
                    const subDone = detail.subtasks.filter(
                      (s) => s.status.category === "DONE"
                    ).length;
                    const subPercent = subTotal === 0 ? 0 : Math.round((subDone / subTotal) * 100);
                    return (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                            <GitBranch className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
                            子任务分工 {subTotal > 0 ? `(${subDone}/${subTotal})` : "(0)"}
                          </span>
                          {subTotal > 0 && (
                            <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                              {subPercent}%
                            </span>
                          )}
                        </div>
                        {subTotal > 0 && <ProgressBar percent={subPercent} height="h-1" />}

                        <div className="space-y-1.5">
                          {detail.subtasks.map((sub) => (
                            <div
                              key={sub.id}
                              onClick={() => onSelectTask(sub.id)}
                              className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3 py-2 hover:border-[var(--border-strong)]"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                                  {sub.key}
                                </span>
                                <RoleTagBadge tag={sub.roleTag} />
                                <span className="truncate text-xs text-[var(--text-primary)]">
                                  {sub.title}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span className="font-mono-code text-[10px] text-[var(--text-muted)]">
                                  {sub.estimatedHours}h
                                </span>
                                <StatusPill name={sub.status.name} color={sub.status.color} />
                                {sub.assignee && (
                                  <Avatar
                                    name={sub.assignee.name}
                                    color={sub.assignee.avatarColor}
                                    size="xs"
                                  />
                                )}
                              </div>
                            </div>
                          ))}
                        </div>

                        {canWrite && (
                          <form onSubmit={handleAddSubtask} className="flex flex-wrap gap-1.5">
                            <input
                              value={newSubRole}
                              onChange={(e) => setNewSubRole(e.target.value)}
                              className="w-14 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1.5 text-xs outline-none"
                              placeholder="角色"
                            />
                            <input
                              required
                              value={newSubTitle}
                              onChange={(e) => setNewSubTitle(e.target.value)}
                              placeholder="快速添加子任务..."
                              className="min-w-[140px] flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                            />
                            <input
                              required
                              type="number"
                              min="0.5"
                              max="10000"
                              step="0.5"
                              value={newSubHours}
                              onChange={(e) => setNewSubHours(e.target.value)}
                              title="预估工时 (h)"
                              placeholder="工时h"
                              className="w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1.5 font-mono-code text-xs outline-none focus:border-indigo-500"
                            />
                            <select
                              value={newSubAssignee}
                              onChange={(e) => setNewSubAssignee(e.target.value)}
                              className="w-20 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-1.5 text-xs outline-none"
                            >
                              <option value="">负责人</option>
                              {users.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="submit"
                              title="添加子任务"
                              className="rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })()}

                {/* Dependencies (DAG) */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Link2 className="h-3.5 w-3.5 text-sky-400" />
                    前后置依赖 (Finish-to-Start)
                  </div>

                  {detail.predecessors.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-[var(--text-muted)]">前置任务（必须先完成）：</div>
                      {detail.predecessors.map((p) => (
                        <div
                          key={p.dependencyId}
                          className="flex items-center justify-between rounded-md border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-xs"
                        >
                          <button
                            onClick={() => onSelectTask(p.taskId)}
                            className="flex min-w-0 items-center gap-2 text-left hover:text-indigo-400"
                          >
                            <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                              {p.key}
                            </span>
                            <span className="truncate">{p.title}</span>
                          </button>
                          {canWrite && (
                            <button
                              onClick={() => void handleRemoveDependency(p.dependencyId)}
                              className="text-[11px] text-[var(--text-muted)] hover:text-rose-400"
                            >
                              移除
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {detail.successors.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-[var(--text-muted)]">
                        下游任务（本任务延期将自动顺延未完成下游）：
                      </div>
                      {detail.successors.map((s) => (
                        <div
                          key={s.dependencyId}
                          className="flex items-center justify-between rounded-md border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-xs"
                        >
                          <button
                            onClick={() => onSelectTask(s.taskId)}
                            className="flex min-w-0 items-center gap-2 text-left hover:text-indigo-400"
                          >
                            <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                              {s.key}
                            </span>
                            <span className="truncate">{s.title}</span>
                          </button>
                          <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                            {s.startDate || "未排"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {canWrite && (
                    <form onSubmit={handleAddDependency} className="flex gap-2">
                      <select
                        value={selectedPredId}
                        onChange={(e) => setSelectedPredId(e.target.value)}
                        className="flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none"
                      >
                        <option value="">选择前置任务（防循环依赖检测）...</option>
                        {candidatePredecessors.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.key} · {t.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={!selectedPredId}
                        className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
                      >
                        建立前置
                      </button>
                    </form>
                  )}
                </div>

                {/* Lightweight Time Logging */}
                <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <Clock className="h-3.5 w-3.5 text-emerald-400" />
                      实际耗时补录（可选）
                    </span>
                    <span className="font-mono-code text-[11px] text-[var(--text-secondary)]">
                      已记 {detail.loggedHours}h / 预估 {detail.estimatedHours}h
                    </span>
                  </div>

                  {canWrite && (
                    <form onSubmit={handleLogTime} className="flex gap-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        max="200"
                        value={logHours}
                        onChange={(e) => setLogHours(e.target.value)}
                        className="w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-xs outline-none"
                      />
                      <input
                        value={logNote}
                        onChange={(e) => setLogNote(e.target.value)}
                        placeholder="简短说明（可选）..."
                        className="flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                      >
                        记一笔
                      </button>
                    </form>
                  )}

                  {detail.timeLogs.length > 0 && (
                    <div className="space-y-1 pt-1">
                      {detail.timeLogs.slice(0, 4).map((l) => (
                        <div
                          key={l.id}
                          className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]"
                        >
                          <span>
                            {l.user.name} · <strong className="text-[var(--text-primary)]">{l.hours}h</strong>
                            {l.note ? ` — ${l.note}` : ""}
                          </span>
                          <span className="font-mono-code text-[10px] text-[var(--text-muted)]">
                            {l.loggedDate}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Linked Git Commits & Pull Requests */}
                <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <GitPullRequest className="h-3.5 w-3.5 text-violet-500" />
                      关联代码提交与 PR ({detail.gitLinks?.length ?? 0})
                    </span>
                    <span className="font-mono-code text-[10px] text-[var(--text-muted)]">
                      提交含 {detail.key} 自动关联
                    </span>
                  </div>

                  {detail.gitLinks && detail.gitLinks.length > 0 ? (
                    <div className="space-y-1.5">
                      {detail.gitLinks.map((g) => {
                        const stateTone =
                          g.state === "MERGED"
                            ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            : g.state === "OPEN"
                              ? "border-violet-500/35 bg-violet-500/12 text-violet-700 dark:text-violet-300"
                              : g.state === "CLOSED"
                                ? "border-slate-500/35 bg-slate-500/12 text-slate-600 dark:text-slate-400"
                                : "border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300";
                        const safeUrl = /^https?:\/\//i.test(g.url);
                        return (
                          <div
                            key={g.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {g.kind === "PR" ? (
                                <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-violet-500" />
                              ) : (
                                <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                              )}
                              <span className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                                {g.provider}
                              </span>
                              <span className="font-mono-code shrink-0 text-[11px] font-semibold text-[var(--text-primary)]">
                                {g.ref}
                              </span>
                              <span className="truncate text-[11px] text-[var(--text-secondary)]">
                                {g.title}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={cn(
                                  "rounded border px-1.5 py-0.5 font-mono-code text-[10px] font-medium",
                                  stateTone
                                )}
                              >
                                {g.state}
                              </span>
                              {safeUrl && (
                                <a
                                  href={g.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="打开代码链接"
                                  className="text-[var(--text-muted)] hover:text-indigo-500"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      暂无代码提交记录。在 GitHub / GitLab / Gitee 提交信息或 PR 标题中包含{" "}
                      <span className="font-mono-code font-medium text-[var(--text-secondary)]">
                        {detail.key}
                      </span>{" "}
                      即可自动关联。
                    </div>
                  )}
                </div>

                {/* Dual-Track Activity Audit Log */}
                <div className="space-y-2 pb-4">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    操作审计记录（人工 / MCP Agent）
                  </div>
                  <div className="space-y-2">
                    {detail.activities.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3 py-2 text-xs"
                      >
                        <Avatar
                          name={a.actorUser?.name ?? "系统"}
                          color={a.actorUser?.avatarColor ?? "#6366f1"}
                          size="xs"
                          className="mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-[var(--text-primary)]">
                              {a.actorUser?.name ?? "系统"}
                            </span>
                            {a.actorType === "AGENT" && <AgentBadge tokenName={a.mcpTokenName} />}
                            <span className="ml-auto font-mono-code text-[10px] text-[var(--text-muted)]">
                              {new Date(a.createdAt).toLocaleString("zh-CN", {
                                month: "2-digit",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                            {a.summary}
                          </div>
                        </div>
                      </div>
                    ))}
                    {detail.activities.length === 0 && (
                      <div className="text-xs text-[var(--text-muted)]">暂无操作记录</div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Styled Delete Confirmation Modal */}
      <Modal
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        title={`确认删除任务 ${detail?.key ?? ""}`}
        subtitle="删除后不可恢复，如存在子任务也会同步删除。"
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-rose-700 dark:text-rose-300">
            即将永久删除：<strong>{detail?.key}</strong> · {detail?.title}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(false)}
              className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDelete()}
              className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-medium text-white hover:bg-rose-500"
            >
              确认删除
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
