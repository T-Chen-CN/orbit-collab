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
import { tasksApi } from "@/client/api";
import { AgentBadge, BlockerBadge, RoleTagBadge, StatusPill } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Collapse,
  ConfirmDialog,
  Drawer,
  Field,
  IconButton,
  Input,
  ProgressBar,
  Select,
  Spinner,
  Text,
  Textarea,
} from "@/design-system";
import type { TaskDetailData, ToastItem, UserSummary } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

export function TaskDetailDrawer({
  taskId,
  currentUser,
  users,
  refreshSignal = 0,
  disableEscape = false,
  onClose,
  onSelectTask,
  onRefresh,
  onToast,
}: {
  taskId: string | null;
  currentUser: UserSummary;
  users: UserSummary[];
  refreshSignal?: number;
  disableEscape?: boolean;
  onClose: () => void;
  onSelectTask: (id: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const [detail, setDetail] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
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
        const res = await tasksApi.getDetail(id);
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
      setDeleteConfirmOpen(false);
    }
  }, [taskId, loadDetail]);

  // Keep open drawer synchronized with live SSE updates
  useEffect(() => {
    if (taskId && refreshSignal > 0) {
      void loadDetail(taskId, true);
    }
  }, [taskId, refreshSignal, loadDetail]);

  async function patchField(patch: Record<string, unknown>) {
    if (!detail || !canWrite) return;
    try {
      const res = await tasksApi.update(detail.id, patch);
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
            await tasksApi.restoreSchedule({ projectId: projId, items: snapshot });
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
      await tasksApi.create({
        projectId: detail.projectId,
        moduleId: detail.moduleId,
        parentId: detail.id,
        title: newSubTitle.trim(),
        roleTag: newSubRole || null,
        assigneeId: newSubAssignee || null,
        startDate: detail.startDate,
        dueDate: detail.dueDate,
        estimatedHours: hoursNum,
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
      await tasksApi.addDependency({ predecessorId: selectedPredId, successorId: detail.id });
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
      await tasksApi.removeDependency(depId);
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
      await tasksApi.logTime(detail.id, { hours: Number(logHours), note: logNote });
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
    setDeleting(true);
    try {
      await tasksApi.delete(detail.id);
      setDeleteConfirmOpen(false);
      onToast({ title: `已删除 ${detail.key}`, variant: "success" });
      onClose();
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "删除失败", variant: "error" });
    } finally {
      setDeleting(false);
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

  // Keep previous detail only during close exit transition; avoid flashing stale task when switching/reopening
  const visibleDetail = taskId ? (detail && detail.id === taskId ? detail : null) : detail;
  const showLoading = Boolean(taskId) && (loading || !visibleDetail);

  return (
    <>
      <Drawer
        open={Boolean(taskId)}
        onClose={onClose}
        disableEscape={deleteConfirmOpen || disableEscape}
        widthClass="w-full max-w-[560px]"
        className="bg-elevated"
      >
        {/* Top Bar */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-hairline px-5">
          <div className="flex items-center gap-2">
            {visibleDetail && (
              <Badge tone="neutral" size="xs" className="font-mono-code">
                {visibleDetail.projectKey}
              </Badge>
            )}
            {visibleDetail?.parent && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectTask(visibleDetail.parent!.id)}
                  className="font-mono-code text-caption text-accent hover:underline"
                >
                  {visibleDetail.parent.key}
                </button>
                <span className="text-caption text-strong">/</span>
              </>
            )}
            <Text as="span" variant="mono" className="font-semibold">
              {visibleDetail?.key ?? "..."}
            </Text>
            {visibleDetail?.isBlocked && <BlockerBadge reason={visibleDetail.blockReason} />}
          </div>

          <div className="flex items-center gap-1">
            {canWrite && visibleDetail && !showLoading && (
              <IconButton
                variant="danger"
                size="sm"
                title="删除任务"
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 className="h-4 w-4" />
              </IconButton>
            )}
            <IconButton variant="ghost" size="sm" title="关闭抽屉" onClick={onClose}>
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {showLoading || !detail || !visibleDetail ? (
            <div className="flex items-center justify-center gap-2 py-12 text-caption text-fg-muted">
              <Spinner size="sm" />
              <span>加载任务详情...</span>
            </div>
          ) : (
            <>
              {/* Title & Description */}
              <div className="space-y-2.5">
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
                  className="w-full rounded-control bg-transparent text-section-title font-semibold text-fg outline-none transition-shadow duration-[var(--duration-fast)] focus:ring-2 focus:ring-accent-soft"
                />
                <Textarea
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
                  className="resize-none text-caption leading-relaxed text-fg-secondary"
                />
              </div>

              {/* Blocker Callout Control */}
              <div
                className={cn(
                  "relative overflow-hidden rounded-card border p-3.5 transition-colors duration-[var(--duration-fast)]",
                  detail.isBlocked
                    ? "border-danger-border bg-danger-soft pl-4"
                    : "border-hairline bg-sidebar"
                )}
              >
                {detail.isBlocked && (
                  <span className="absolute inset-y-0 left-0 w-[3px] bg-danger-solid" />
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-label font-medium text-fg">
                    <AlertOctagon
                      className={cn("h-3.5 w-3.5", detail.isBlocked ? "text-danger" : "text-fg-muted")}
                    />
                    独立阻塞标记（不改变当前阶段）
                  </span>
                  <Button
                    variant={detail.isBlocked ? "danger" : "secondary"}
                    size="xs"
                    disabled={!canWrite}
                    onClick={() =>
                      void patchField({
                        isBlocked: !detail.isBlocked,
                        blockReason: !detail.isBlocked ? blockReason || "等待依赖或外部协同" : "",
                      })
                    }
                  >
                    {detail.isBlocked ? "解除阻塞" : "标记阻塞"}
                  </Button>
                </div>
                <Collapse open={detail.isBlocked}>
                  <div className="mt-2.5 flex gap-2">
                    <Input
                      size="sm"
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
                    />
                  </div>
                </Collapse>
              </div>

              {/* Property Grid */}
              <div className="grid grid-cols-2 gap-3 rounded-card border border-hairline bg-sidebar p-4">
                <Field label="工作流状态">
                  <Select
                    size="sm"
                    disabled={!canWrite}
                    value={detail.statusId}
                    onChange={(e) => void patchField({ statusId: e.target.value })}
                  >
                    {detail.projectStatuses.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="负责人">
                  <Select
                    size="sm"
                    disabled={!canWrite}
                    value={detail.assigneeId ?? ""}
                    onChange={(e) => void patchField({ assigneeId: e.target.value || null })}
                  >
                    <option value="">未指派</option>
                    {assigneeOptions.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}（{u.title}）
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="优先级">
                  <Select
                    size="sm"
                    disabled={!canWrite}
                    value={detail.priority}
                    onChange={(e) => void patchField({ priority: e.target.value })}
                  >
                    <option value="URGENT">紧急</option>
                    <option value="HIGH">高</option>
                    <option value="MEDIUM">中</option>
                    <option value="LOW">低</option>
                  </Select>
                </Field>

                <Field label={`所属模块${detail.parentId ? "（跟随父任务）" : ""}`}>
                  <Select
                    size="sm"
                    disabled={!canWrite || Boolean(detail.parentId)}
                    value={detail.moduleId ?? ""}
                    onChange={(e) => void patchField({ moduleId: e.target.value || null })}
                  >
                    <option value="">未归属模块</option>
                    {detail.projectModules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="开始日期">
                  <Input
                    size="sm"
                    disabled={!canWrite}
                    type="date"
                    value={detail.startDate ?? ""}
                    onChange={(e) => void patchField({ startDate: e.target.value || null })}
                    className="font-mono-code"
                  />
                </Field>

                <Field label="截止日期（改晚自动顺延）">
                  <Input
                    size="sm"
                    disabled={!canWrite}
                    type="date"
                    value={detail.dueDate ?? ""}
                    onChange={(e) => void patchField({ dueDate: e.target.value || null })}
                    className="font-mono-code"
                  />
                </Field>

                <Field label="预估工时 (h)" required>
                  <Input
                    size="sm"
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
                    className="font-mono-code"
                  />
                </Field>

                <Field label="角色标签">
                  <Input
                    size="sm"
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
                  />
                </Field>
              </div>

              {/* Subtasks */}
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
                        <span className="flex items-center gap-1.5 text-label font-semibold text-fg">
                          <GitBranch className="h-3.5 w-3.5 text-fg-muted" />
                          子任务分工 {subTotal > 0 ? `(${subDone}/${subTotal})` : "(0)"}
                        </span>
                        {subTotal > 0 && (
                          <Text as="span" variant="mono" tone="muted">
                            {subPercent}%
                          </Text>
                        )}
                      </div>
                      {subTotal > 0 && <ProgressBar percent={subPercent} height="h-1" />}

                      {detail.subtasks.length > 0 && (
                        <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
                          {detail.subtasks.map((sub) => (
                            <div
                              key={sub.id}
                              onClick={() => onSelectTask(sub.id)}
                              className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 transition-colors duration-[var(--duration-fast)] hover:bg-hover"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <Text as="span" variant="mono" tone="muted">
                                  {sub.key}
                                </Text>
                                <RoleTagBadge tag={sub.roleTag} />
                                <Text as="span" variant="caption" className="truncate">
                                  {sub.title}
                                </Text>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <Text as="span" variant="mono" tone="muted">
                                  {sub.estimatedHours}h
                                </Text>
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
                        </Card>
                      )}

                      {canWrite && (
                        <form onSubmit={handleAddSubtask} className="flex flex-wrap gap-1.5">
                          <Input
                            size="sm"
                            value={newSubRole}
                            onChange={(e) => setNewSubRole(e.target.value)}
                            className="w-14"
                            placeholder="角色"
                          />
                          <Input
                            size="sm"
                            required
                            value={newSubTitle}
                            onChange={(e) => setNewSubTitle(e.target.value)}
                            placeholder="快速添加子任务..."
                            className="min-w-[140px] flex-1"
                          />
                          <Input
                            size="sm"
                            required
                            type="number"
                            min="0.5"
                            max="10000"
                            step="0.5"
                            value={newSubHours}
                            onChange={(e) => setNewSubHours(e.target.value)}
                            title="预估工时 (h)"
                            placeholder="工时h"
                            className="w-16 font-mono-code"
                          />
                          <Select
                            size="sm"
                            value={newSubAssignee}
                            onChange={(e) => setNewSubAssignee(e.target.value)}
                            className="w-20 px-1.5"
                          >
                            <option value="">负责人</option>
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </Select>
                          <Button type="submit" variant="primary" size="sm" title="添加子任务" className="px-2.5">
                            <Plus className="h-3.5 w-3.5" />
                          </Button>
                        </form>
                      )}
                    </div>
                  );
                })()}

              {/* Dependencies (DAG) */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-label font-semibold text-fg">
                  <Link2 className="h-3.5 w-3.5 text-fg-muted" />
                  前后置依赖 (Finish-to-Start)
                </div>

                {detail.predecessors.length > 0 && (
                  <div className="space-y-1">
                    <Text variant="caption" tone="muted">
                      前置任务：
                    </Text>
                    <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
                      {detail.predecessors.map((p) => (
                        <div
                          key={p.dependencyId}
                          className="flex items-center justify-between px-3 py-2 text-caption"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectTask(p.taskId)}
                            className="flex min-w-0 items-center gap-2 text-left transition-colors hover:text-accent"
                          >
                            <Text as="span" variant="mono" tone="muted">
                              {p.key}
                            </Text>
                            <span className="truncate">{p.title}</span>
                          </button>
                          {canWrite && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => void handleRemoveDependency(p.dependencyId)}
                              className="h-6 px-2 text-fg-muted hover:text-danger"
                            >
                              移除
                            </Button>
                          )}
                        </div>
                      ))}
                    </Card>
                  </div>
                )}

                {detail.successors.length > 0 && (
                  <div className="space-y-1">
                    <Text variant="caption" tone="muted">
                      下游任务（本任务延期自动顺延）：
                    </Text>
                    <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
                      {detail.successors.map((s) => (
                        <div
                          key={s.dependencyId}
                          className="flex items-center justify-between px-3 py-2 text-caption"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectTask(s.taskId)}
                            className="flex min-w-0 items-center gap-2 text-left transition-colors hover:text-accent"
                          >
                            <Text as="span" variant="mono" tone="muted">
                              {s.key}
                            </Text>
                            <span className="truncate">{s.title}</span>
                          </button>
                          <Text as="span" variant="mono" tone="muted">
                            {s.startDate || "未排"}
                          </Text>
                        </div>
                      ))}
                    </Card>
                  </div>
                )}

                {canWrite && (
                  <form onSubmit={handleAddDependency} className="flex gap-2">
                    <Select
                      size="sm"
                      value={selectedPredId}
                      onChange={(e) => setSelectedPredId(e.target.value)}
                      className="flex-1"
                    >
                      <option value="">选择前置任务（防循环依赖检测）...</option>
                      {candidatePredecessors.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.key} · {t.title}
                        </option>
                      ))}
                    </Select>
                    <Button type="submit" variant="secondary" size="sm" disabled={!selectedPredId}>
                      建立前置
                    </Button>
                  </form>
                )}
              </div>

              {/* Lightweight Time Logging */}
              <div className="space-y-2.5 rounded-card border border-hairline bg-sidebar p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-label font-semibold text-fg">
                    <Clock className="h-3.5 w-3.5 text-fg-muted" />
                    实际耗时补录
                  </span>
                  <Text as="span" variant="mono" tone="secondary">
                    已记 {detail.loggedHours}h / 预估 {detail.estimatedHours}h
                  </Text>
                </div>

                {canWrite && (
                  <form onSubmit={handleLogTime} className="flex gap-1.5">
                    <Input
                      size="sm"
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="200"
                      value={logHours}
                      onChange={(e) => setLogHours(e.target.value)}
                      className="w-16 font-mono-code"
                    />
                    <Input
                      size="sm"
                      value={logNote}
                      onChange={(e) => setLogNote(e.target.value)}
                      placeholder="简短说明（可选）..."
                      className="flex-1"
                    />
                    <Button type="submit" variant="primary" size="sm">
                      登记
                    </Button>
                  </form>
                )}

                {detail.timeLogs.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {detail.timeLogs.slice(0, 4).map((l) => (
                      <div
                        key={l.id}
                        className="flex items-center justify-between text-caption text-fg-secondary"
                      >
                        <span>
                          {l.user.name} ·{" "}
                          <strong className="font-mono-code text-fg">{l.hours}h</strong>
                          {l.note ? ` — ${l.note}` : ""}
                        </span>
                        <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                          {l.loggedDate}
                        </Text>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Linked Git Commits & Pull Requests */}
              <div className="space-y-2.5 rounded-card border border-hairline bg-sidebar p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-label font-semibold text-fg">
                    <GitPullRequest className="h-3.5 w-3.5 text-fg-muted" />
                    关联代码提交与 PR ({detail.gitLinks?.length ?? 0})
                  </span>
                  <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                    提交含 {detail.key} 自动关联
                  </Text>
                </div>

                {detail.gitLinks && detail.gitLinks.length > 0 ? (
                  <Card elevation="flat" className="divide-y divide-hairline overflow-hidden">
                    {detail.gitLinks.map((g) => {
                      const stateBadgeTone =
                        g.state === "MERGED"
                          ? "success"
                          : g.state === "OPEN"
                            ? "accent"
                            : "neutral";
                      const safeUrl = /^https?:\/\//i.test(g.url);
                      return (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 text-caption"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {g.kind === "PR" ? (
                              <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            ) : (
                              <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            )}
                            <Badge tone="neutral" size="xs">
                              {g.provider}
                            </Badge>
                            <Text as="span" variant="mono" className="shrink-0 font-semibold">
                              {g.ref}
                            </Text>
                            <Text as="span" variant="caption" tone="secondary" className="truncate">
                              {g.title}
                            </Text>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Badge tone={stateBadgeTone} size="xs" className="font-mono-code">
                              {g.state}
                            </Badge>
                            {safeUrl && (
                              <a
                                href={g.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="打开代码链接"
                                className="text-fg-muted transition-colors hover:text-accent"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </Card>
                ) : (
                  <Text variant="caption" tone="muted">
                    暂无代码提交记录。在提交信息或 PR 标题中包含{" "}
                    <span className="font-mono-code font-medium text-fg-secondary">
                      {detail.key}
                    </span>{" "}
                    即可自动关联。
                  </Text>
                )}
              </div>

              {/* Dual-Track Activity Audit Log */}
              <div className="space-y-2 pb-4">
                <Text variant="label" className="font-semibold">
                  操作审计记录
                </Text>
                <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
                  {detail.activities.map((a) => (
                    <div key={a.id} className="flex items-start gap-2.5 px-3 py-2.5 text-caption">
                      <Avatar
                        name={a.actorUser?.name ?? "系统"}
                        color={a.actorUser?.avatarColor ?? "#52525b"}
                        size="xs"
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Text as="span" variant="caption" className="font-medium">
                            {a.actorUser?.name ?? "系统"}
                          </Text>
                          {a.actorType === "AGENT" && <AgentBadge tokenName={a.mcpTokenName} />}
                          <Text
                            as="span"
                            variant="micro"
                            tone="muted"
                            className="ml-auto font-mono-code"
                          >
                            {new Date(a.createdAt).toLocaleString("zh-CN", {
                              month: "2-digit",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </Text>
                        </div>
                        <Text variant="caption" tone="secondary" className="mt-0.5">
                          {a.summary}
                        </Text>
                      </div>
                    </div>
                  ))}
                  {detail.activities.length === 0 && (
                    <div className="p-4 text-center text-caption text-fg-muted">暂无操作记录</div>
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      </Drawer>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
        loading={deleting}
        title={`确认删除任务 ${detail?.key ?? ""}`}
        description={
          <>
            删除后不可恢复，如存在子任务也会同步删除。即将永久删除：
            <strong className="font-mono-code text-fg"> {detail?.key}</strong> · {detail?.title}
          </>
        }
        confirmLabel="确认删除"
        variant="danger"
      />
    </>
  );
}
