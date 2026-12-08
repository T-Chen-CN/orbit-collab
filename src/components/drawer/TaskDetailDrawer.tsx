"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  Clock,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { projectsApi, tasksApi } from "@/client/api";
import {
  AgentBadge,
  BlockerBadge,
  GIT_EVENT_KIND_OPTIONS,
  GitEventKindBadge,
  GitEventKindIcon,
  RoleTagBadge,
  StatusPill,
  getGitStateBadgeTone,
} from "@/components/domain";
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
  Modal,
  ProgressBar,
  Select,
  Spinner,
  Text,
  Textarea,
} from "@/design-system";
import type {
  GitEventItem,
  GitEventKind,
  TaskDetailData,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";
import { canRoleEditTask, cn } from "@/shared/utils";

function formatCompactDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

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
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [addingDep, setAddingDep] = useState(false);
  const [removingDepId, setRemovingDepId] = useState<string | null>(null);
  const [loggingTime, setLoggingTime] = useState(false);
  const [unlinkingGitEventId, setUnlinkingGitEventId] = useState<string | null>(null);

  // Git event attribution modal state
  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [gitModalTab, setGitModalTab] = useState<"pick" | "manual">("pick");
  const [projectGitEvents, setProjectGitEvents] = useState<GitEventItem[]>([]);
  const [loadingProjectGitEvents, setLoadingProjectGitEvents] = useState(false);
  const [gitPickFilter, setGitPickFilter] = useState<"unlinked" | "all">("unlinked");
  const [gitPickKind, setGitPickKind] = useState<string>("");
  const [gitPickQuery, setGitPickQuery] = useState("");
  const [selectedGitEventIds, setSelectedGitEventIds] = useState<string[]>([]);
  const [linkingGit, setLinkingGit] = useState(false);

  // Manual Git event form inside modal
  const [manualKind, setManualKind] = useState<GitEventKind>("COMMIT");
  const [manualRef, setManualRef] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const [manualRepo, setManualRepo] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  const [manualState, setManualState] = useState("");
  const [manualAuthor, setManualAuthor] = useState("");

  // Editable draft fields
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [estHoursInput, setEstHoursInput] = useState("");
  const [roleTagInput, setRoleTagInput] = useState("");
  const [newSubTitle, setNewSubTitle] = useState("");
  const [newSubRole, setNewSubRole] = useState("后端");
  const [newSubAssignee, setNewSubAssignee] = useState(
    currentUser.role === "MEMBER" ? currentUser.id : ""
  );
  const [newSubHours, setNewSubHours] = useState("4");
  const [selectedPredId, setSelectedPredId] = useState("");
  const [logHours, setLogHours] = useState("2");
  const [logNote, setLogNote] = useState("");

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const activeTaskIdRef = useRef<string | null>(taskId);
  activeTaskIdRef.current = taskId;
  const prevRefreshSignalRef = useRef(refreshSignal);
  const focusedFieldRef = useRef<string | null>(null);
  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const isAdmin = currentUser.role === "ADMIN";
  const canEdit = detail
    ? canRoleEditTask(currentUser.role, currentUser.id, detail.assigneeId)
    : false;
  const canReassign = canEdit && isAdmin;

  useEffect(() => {
    if (currentUser.role === "MEMBER") {
      setNewSubAssignee(currentUser.id);
    }
  }, [currentUser.role, currentUser.id]);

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
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++reqSeqRef.current;
      if (!isBackgroundRefresh) setLoading(true);
      try {
        const res = await tasksApi.getDetail(id, { signal: controller.signal });
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        setDetail(res.task);
        syncDraftFields(res.task, !isBackgroundRefresh);
      } catch (err) {
        if (seq !== reqSeqRef.current || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!isBackgroundRefresh) {
          onToastRef.current({
            title: err instanceof Error ? err.message : "加载任务详情失败",
            variant: "error",
          });
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [syncDraftFields]
  );

  useEffect(() => {
    if (taskId) {
      void loadDetail(taskId, false);
    } else {
      abortRef.current?.abort();
      setLoading(false);
      setDeleteConfirmOpen(false);
      setGitModalOpen(false);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [taskId, loadDetail]);

  // Keep open drawer synchronized with live SSE updates without double-fetching on open
  useEffect(() => {
    if (refreshSignal !== prevRefreshSignalRef.current) {
      prevRefreshSignalRef.current = refreshSignal;
      if (taskId) {
        void loadDetail(taskId, true);
      }
    }
  }, [taskId, refreshSignal, loadDetail]);

  async function patchField(patch: Record<string, unknown>) {
    if (!detail || !canEdit) return;
    const targetTaskId = detail.id;
    const projId = detail.projectId;
    try {
      const res = await tasksApi.update(targetTaskId, patch);
      if (activeTaskIdRef.current === res.task.id) {
        setDetail(res.task);
        syncDraftFields(res.task, false);
      }
      await onRefresh();

      if (res.cascaded && res.cascaded.length > 0) {
        const snapshot = res.undoSnapshot;
        onToast({
          title: `已自动级联顺延 ${res.cascaded.length} 条下游依赖任务`,
          description: res.cascaded.map((c) => `${c.key} → ${c.newDueDate}`).join("，"),
          variant: "warning",
          actionLabel: "撤销本次顺延",
          onAction: async () => {
            try {
              await tasksApi.restoreSchedule({ projectId: projId, items: snapshot });
              await onRefresh();
              if (activeTaskIdRef.current === targetTaskId) {
                await loadDetail(targetTaskId, true);
              }
              onToastRef.current({ title: "已撤销本次排期顺延", variant: "success" });
            } catch (err) {
              onToastRef.current({
                title: err instanceof Error ? err.message : "撤销顺延失败",
                variant: "error",
              });
            }
          },
        });
      }
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "更新失败", variant: "error" });
      if (detail && activeTaskIdRef.current === targetTaskId) {
        syncDraftFields(detail, true);
      }
    }
  }

  async function handleAddSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !canEdit || addingSubtask || !newSubTitle.trim()) return;
    const hoursNum = Number(newSubHours);
    if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
      onToast({ title: "子任务预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    setAddingSubtask(true);
    try {
      await tasksApi.create({
        projectId: detail.projectId,
        moduleId: detail.moduleId,
        parentId: detail.id,
        title: newSubTitle.trim(),
        roleTag: newSubRole || null,
        assigneeId: isAdmin ? newSubAssignee || null : currentUser.id,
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
    } finally {
      setAddingSubtask(false);
    }
  }

  async function handleAddDependency(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !canEdit || addingDep || !selectedPredId) return;
    setAddingDep(true);
    try {
      await tasksApi.addDependency({ predecessorId: selectedPredId, successorId: detail.id });
      setSelectedPredId("");
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({ title: "已添加前置依赖", variant: "success" });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "添加依赖失败", variant: "error" });
    } finally {
      setAddingDep(false);
    }
  }

  async function handleRemoveDependency(depId: string) {
    if (!detail || !canEdit || removingDepId) return;
    setRemovingDepId(depId);
    try {
      await tasksApi.removeDependency(depId);
      await loadDetail(detail.id, true);
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "移除失败", variant: "error" });
    } finally {
      setRemovingDepId(null);
    }
  }

  async function handleLogTime(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !canEdit || loggingTime) return;
    const hoursNum = Number(logHours);
    if (!Number.isFinite(hoursNum) || hoursNum < 0.1) {
      onToast({ title: "工时必须至少为 0.1 小时", variant: "error" });
      return;
    }
    setLoggingTime(true);
    try {
      await tasksApi.logTime(detail.id, { hours: hoursNum, note: logNote });
      setLogNote("");
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({ title: `已补录实际耗时 ${hoursNum}h`, variant: "success" });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "记录耗时失败", variant: "error" });
    } finally {
      setLoggingTime(false);
    }
  }

  async function handleConfirmDelete() {
    if (!detail || !canEdit) return;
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

  const loadProjectGitEventsForPicker = useCallback(async (projectId: string) => {
    setLoadingProjectGitEvents(true);
    try {
      const res = await projectsApi.listGitEvents(projectId);
      setProjectGitEvents(res.events);
    } catch (err) {
      onToastRef.current({
        title: err instanceof Error ? err.message : "拉取项目 Git 动作列表失败",
        variant: "error",
      });
    } finally {
      setLoadingProjectGitEvents(false);
    }
  }, []);

  function handleOpenGitLinkModal() {
    if (!detail || !canEdit) return;
    setGitModalOpen(true);
    setGitModalTab("pick");
    setGitPickFilter("unlinked");
    setGitPickKind("");
    setGitPickQuery("");
    setSelectedGitEventIds([]);
    setManualKind("COMMIT");
    setManualRef("");
    setManualTitle("");
    setManualRepo("");
    setManualUrl("");
    setManualState("");
    setManualAuthor("");
    void loadProjectGitEventsForPicker(detail.projectId);
  }

  function toggleSelectedGitEventId(eventId: string) {
    setSelectedGitEventIds((prev) =>
      prev.includes(eventId) ? prev.filter((id) => id !== eventId) : [...prev, eventId]
    );
  }

  async function handleSubmitPickedGitEvents() {
    if (!detail || !canEdit || linkingGit || selectedGitEventIds.length === 0) return;
    setLinkingGit(true);
    try {
      const res = await tasksApi.linkGitEvents(detail.id, { gitEventIds: selectedGitEventIds });
      setGitModalOpen(false);
      setSelectedGitEventIds([]);
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({
        title: `已为 ${detail.key} 关联 ${res.newlyLinkedCount} 条 Git 动作`,
        variant: "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "关联 Git 动作失败", variant: "error" });
    } finally {
      setLinkingGit(false);
    }
  }

  async function handleSubmitManualGitEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !canEdit || linkingGit) return;
    if (!manualRef.trim() && !manualUrl.trim()) {
      onToast({ title: "请填写引用标识（如 Commit SHA / PR 号 / 分支名）或 Git 链接", variant: "error" });
      return;
    }
    setLinkingGit(true);
    try {
      await tasksApi.linkGitEvents(detail.id, {
        events: [
          {
            kind: manualKind,
            ref: manualRef.trim() || undefined,
            title: manualTitle.trim() || undefined,
            repoFullName: manualRepo.trim() || undefined,
            url: manualUrl.trim() || undefined,
            state: manualState.trim() || undefined,
            author: manualAuthor.trim() || undefined,
          },
        ],
      });
      setGitModalOpen(false);
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({ title: `已为 ${detail.key} 录入并关联 Git 动作`, variant: "success" });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "录入关联失败", variant: "error" });
    } finally {
      setLinkingGit(false);
    }
  }

  async function handleUnlinkGitEvent(gitEventId: string) {
    if (!detail || !canEdit || unlinkingGitEventId) return;
    setUnlinkingGitEventId(gitEventId);
    try {
      await tasksApi.unlinkGitEvent(detail.id, gitEventId);
      await loadDetail(detail.id, true);
      await onRefresh();
      onToast({
        title: "已解除该条 Git 动作关联",
        description: "原 Git 动作仍保留在项目中，若无其他任务关联将标记为未归属。",
        variant: "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "解除关联失败", variant: "error" });
    } finally {
      setUnlinkingGitEventId(null);
    }
  }

  const linkedGitEventIdSet = useMemo(
    () => new Set((detail?.gitLinks ?? []).map((g) => g.gitEventId)),
    [detail?.gitLinks]
  );

  const filteredPickerGitEvents = useMemo(() => {
    const q = gitPickQuery.trim().toLowerCase();
    return projectGitEvents.filter((ev) => {
      if (gitPickFilter === "unlinked" && !ev.isUnlinked) return false;
      if (gitPickKind && ev.kind !== gitPickKind) return false;
      if (q) {
        const hay = `${ev.ref} ${ev.title} ${ev.author} ${ev.repoFullName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projectGitEvents, gitPickFilter, gitPickKind, gitPickQuery]);

  const unlinkedProjectGitCount = useMemo(
    () => projectGitEvents.filter((ev) => ev.isUnlinked).length,
    [projectGitEvents]
  );

  const candidatePredecessors = (detail?.projectTasks ?? []).filter(
    (t) => t.id !== detail?.id && !detail?.predecessors.some((p) => p.taskId === t.id)
  );

  // Exclude VIEWER from assignable candidates, while retaining current assignee if historically assigned
  const assignableUsers = users.filter((u) => u.role !== "VIEWER");
  const assigneeOptions =
    detail?.assignee && !assignableUsers.some((u) => u.id === detail.assignee!.id)
      ? [
          ...assignableUsers,
          {
            id: detail.assignee.id,
            name: `${detail.assignee.name}（当前）`,
            title: detail.assignee.title,
          },
        ]
      : assignableUsers;

  // Keep previous detail only during close exit transition; avoid flashing stale task when switching/reopening
  const visibleDetail = taskId ? (detail && detail.id === taskId ? detail : null) : detail;
  const showLoading = Boolean(taskId) && (loading || !visibleDetail);

  return (
    <>
      <Drawer
        open={Boolean(taskId)}
        onClose={onClose}
        disableEscape={deleteConfirmOpen || gitModalOpen || disableEscape}
        ariaLabel={visibleDetail ? `任务详情 ${visibleDetail.key}` : "任务详情"}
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
            {visibleDetail && !showLoading && !canEdit && (
              <Badge tone="neutral" size="xs" className="mr-1 gap-1">
                <Lock className="h-3 w-3" />
                {currentUser.role === "VIEWER" ? "只读权限" : "仅负责人或管理员可编辑"}
              </Badge>
            )}
            {canEdit && visibleDetail && !showLoading && (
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
                  disabled={!canEdit}
                  aria-label="任务标题"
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
                  className="w-full rounded-control bg-transparent text-page-title font-semibold text-fg outline-none transition-shadow duration-[var(--duration-fast)] focus:ring-2 focus:ring-accent-soft disabled:opacity-70"
                />
                <Textarea
                  disabled={!canEdit}
                  aria-label="任务描述"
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
                  className="resize-none text-body leading-relaxed text-fg-secondary"
                />
              </div>

              {/* Blocker Callout Control */}
              <div
                className={cn(
                  "relative overflow-hidden rounded-card p-4 transition-colors duration-[var(--duration-fast)]",
                  detail.isBlocked
                    ? "bg-danger-soft pl-5"
                    : "bg-subtle"
                )}
              >
                {detail.isBlocked && (
                  <span className="absolute inset-y-0 left-0 w-[3px] bg-danger-solid" />
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-label font-medium text-fg">
                    <AlertOctagon
                      className={cn("h-4 w-4", detail.isBlocked ? "text-danger" : "text-fg-muted")}
                    />
                    独立阻塞标记（不改变当前阶段）
                  </span>
                  <Button
                    variant={detail.isBlocked ? "danger" : "secondary"}
                    size="xs"
                    disabled={!canEdit}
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
                  <div className="mt-3 flex gap-2">
                    <Input
                      size="sm"
                      disabled={!canEdit}
                      aria-label="阻塞原因"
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
              <div className="grid grid-cols-2 gap-3.5 rounded-card bg-subtle p-5">
                <Field label="工作流状态">
                  <Select
                    size="sm"
                    disabled={!canEdit}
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

                <Field label={isAdmin ? "负责人" : "负责人（仅管理员可改派）"}>
                  <Select
                    size="sm"
                    disabled={!canReassign}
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
                    disabled={!canEdit}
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
                    disabled={!canEdit || Boolean(detail.parentId)}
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
                    disabled={!canEdit}
                    type="date"
                    value={detail.startDate ?? ""}
                    onChange={(e) => void patchField({ startDate: e.target.value || null })}
                    className="font-mono-code"
                  />
                </Field>

                <Field label="截止日期（改晚自动顺延）">
                  <Input
                    size="sm"
                    disabled={!canEdit}
                    type="date"
                    value={detail.dueDate ?? ""}
                    onChange={(e) => void patchField({ dueDate: e.target.value || null })}
                    className="font-mono-code"
                  />
                </Field>

                <Field label="预估工时 (h)" required>
                  <Input
                    size="sm"
                    disabled={!canEdit}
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
                    disabled={!canEdit}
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
                                    src={sub.assignee.avatarUrl}
                                    size="xs"
                                  />
                                )}
                              </div>
                            </div>
                          ))}
                        </Card>
                      )}

                      {canEdit && (
                        <form onSubmit={handleAddSubtask} className="flex flex-wrap gap-1.5">
                          <Input
                            size="sm"
                            aria-label="子任务角色标签"
                            value={newSubRole}
                            onChange={(e) => setNewSubRole(e.target.value)}
                            className="w-14"
                            placeholder="角色"
                          />
                          <Input
                            size="sm"
                            aria-label="子任务标题"
                            required
                            value={newSubTitle}
                            onChange={(e) => setNewSubTitle(e.target.value)}
                            placeholder="快速添加子任务..."
                            className="min-w-[140px] flex-1"
                          />
                          <Input
                            size="sm"
                            aria-label="子任务预估工时"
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
                            aria-label="子任务负责人"
                            disabled={!isAdmin}
                            value={isAdmin ? newSubAssignee : currentUser.id}
                            onChange={(e) => setNewSubAssignee(e.target.value)}
                            className="w-20 px-1.5"
                          >
                            {isAdmin && <option value="">负责人</option>}
                            {assignableUsers.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </Select>
                          <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            loading={addingSubtask}
                            title="添加子任务"
                            aria-label="添加子任务"
                            className="px-2.5"
                          >
                            {!addingSubtask && <Plus className="h-3.5 w-3.5" />}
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
                          {canEdit && (
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={removingDepId === p.dependencyId}
                              onClick={() => void handleRemoveDependency(p.dependencyId)}
                              className="h-6 px-2 text-fg-muted hover:text-danger"
                            >
                              {removingDepId === p.dependencyId ? "移除中" : "移除"}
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

                {canEdit && (
                  <form onSubmit={handleAddDependency} className="flex gap-2">
                    <Select
                      size="sm"
                      aria-label="选择前置任务"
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
                    <Button
                      type="submit"
                      variant="secondary"
                      size="sm"
                      loading={addingDep}
                      disabled={!selectedPredId}
                    >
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

                {canEdit && (
                  <form onSubmit={handleLogTime} className="flex gap-1.5">
                    <Input
                      size="sm"
                      aria-label="工时（小时）"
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
                      aria-label="工时说明"
                      value={logNote}
                      onChange={(e) => setLogNote(e.target.value)}
                      placeholder="简短说明（可选）..."
                      className="flex-1"
                    />
                    <Button type="submit" variant="primary" size="sm" loading={loggingTime}>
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

              {/* Linked Git Activities (Full, untruncated, supports all Git action kinds & multiple commits) */}
              <div className="space-y-2.5 rounded-card border border-hairline bg-sidebar p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-label font-semibold text-fg">
                    <GitCommitHorizontal className="h-3.5 w-3.5 text-fg-muted" />
                    关联的 Git 动作 ({detail.gitLinks?.length ?? 0})
                  </span>
                  {canEdit ? (
                    <Button variant="secondary" size="xs" onClick={handleOpenGitLinkModal}>
                      <Plus className="h-3 w-3" />
                      <span>关联 Git 动作</span>
                    </Button>
                  ) : (
                    <Text as="span" variant="micro" tone="muted">
                      按功能显式归属（全量记录）
                    </Text>
                  )}
                </div>

                {detail.gitLinks && detail.gitLinks.length > 0 ? (
                  <Card elevation="flat" className="divide-y divide-hairline overflow-hidden">
                    {detail.gitLinks.map((g) => {
                      const stateBadgeTone = getGitStateBadgeTone(g.state);
                      const safeUrl = /^https?:\/\//i.test(g.url);
                      const isUnlinking = unlinkingGitEventId === g.gitEventId;
                      return (
                        <div
                          key={g.id}
                          className="flex flex-col gap-1.5 px-2.5 py-2 text-caption"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <GitEventKindIcon kind={g.kind} />
                              <GitEventKindBadge kind={g.kind} />
                              <Badge tone="neutral" size="xs" className="font-mono-code">
                                {g.repoFullName || (g.provider === "GIT" ? "本地 Git" : "GitHub")}
                              </Badge>
                              <Text as="span" variant="mono" className="shrink-0 font-semibold">
                                {g.ref}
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
                              {canEdit && (
                                <button
                                  type="button"
                                  disabled={Boolean(unlinkingGitEventId)}
                                  title="解除关联（保留项目 Git 记录）"
                                  onClick={() => void handleUnlinkGitEvent(g.gitEventId)}
                                  className="rounded p-0.5 text-fg-muted transition-colors hover:text-danger disabled:opacity-40"
                                >
                                  <Unlink className={cn("h-3 w-3", isUnlinking && "animate-pulse")} />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pl-5">
                            <Text as="span" variant="caption" tone="secondary" className="truncate">
                              {g.title}
                            </Text>
                            <div className="flex shrink-0 items-center gap-1.5 text-micro text-fg-muted">
                              {g.actorType === "AGENT" && (
                                <Badge tone="accent" size="xs">
                                  MCP
                                </Badge>
                              )}
                              {g.author && <span>{g.author}</span>}
                              {g.occurredAt && (
                                <span className="font-mono-code">
                                  {formatCompactDateTime(g.occurredAt)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </Card>
                ) : (
                  <Text variant="caption" tone="muted">
                    暂无关联的 Git 动作。可点击右上角「关联 Git 动作」从项目已同步的提交/PR/分支中挑选归属，或通过 MCP 显式关联。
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
                        src={a.actorUser?.avatarUrl}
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

      {/* Git Event Link Modal (Pick from project Git events OR manually record) */}
      <Modal
        open={gitModalOpen}
        onClose={() => {
          if (!linkingGit) setGitModalOpen(false);
        }}
        title={`为 ${detail?.key ?? ""} 关联 Git 动作`}
        subtitle="支持单个任务多次累加关联 Commit、PR、Branch、Tag、Release 等任意 Git 动作，不触发状态流转"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 border-b border-hairline pb-2.5">
            <Button
              variant={gitModalTab === "pick" ? "primary" : "secondary"}
              size="xs"
              onClick={() => setGitModalTab("pick")}
            >
              从项目 Git 动作挑选 ({projectGitEvents.length})
            </Button>
            <Button
              variant={gitModalTab === "manual" ? "primary" : "secondary"}
              size="xs"
              onClick={() => setGitModalTab("manual")}
            >
              手动录入 Git 动作
            </Button>
          </div>

          {gitModalTab === "pick" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <Button
                    variant={gitPickFilter === "unlinked" ? "primary" : "secondary"}
                    size="xs"
                    onClick={() => setGitPickFilter("unlinked")}
                  >
                    未归属 ({unlinkedProjectGitCount})
                  </Button>
                  <Button
                    variant={gitPickFilter === "all" ? "primary" : "secondary"}
                    size="xs"
                    onClick={() => setGitPickFilter("all")}
                  >
                    全部 ({projectGitEvents.length})
                  </Button>
                </div>

                <Select
                  size="sm"
                  value={gitPickKind}
                  onChange={(e) => setGitPickKind(e.target.value)}
                  className="w-28"
                >
                  <option value="">全部类型</option>
                  {GIT_EVENT_KIND_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>

                <div className="relative min-w-[140px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
                  <Input
                    size="sm"
                    value={gitPickQuery}
                    onChange={(e) => setGitPickQuery(e.target.value)}
                    placeholder="搜 SHA / 标题 / 作者..."
                    className="pl-8"
                  />
                </div>

                {detail && (
                  <IconButton
                    size="sm"
                    title="刷新项目 Git 动作"
                    disabled={loadingProjectGitEvents}
                    onClick={() => void loadProjectGitEventsForPicker(detail.projectId)}
                  >
                    <RefreshCw
                      className={cn("h-3.5 w-3.5", loadingProjectGitEvents && "animate-spin")}
                    />
                  </IconButton>
                )}
              </div>

              <div className="max-h-[320px] divide-y divide-hairline overflow-y-auto rounded-card border border-hairline">
                {loadingProjectGitEvents ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-caption text-fg-muted">
                    <Spinner size="sm" />
                    <span>正在加载项目全量 Git 动作...</span>
                  </div>
                ) : filteredPickerGitEvents.length === 0 ? (
                  <div className="py-10 text-center text-caption text-fg-muted">
                    {gitPickFilter === "unlinked" && projectGitEvents.length > 0
                      ? "当前没有未归属的 Git 动作，可切换到「全部」或「手动录入」。"
                      : "暂无匹配的 Git 动作，可先到代码仓同步或切换到「手动录入」。"}
                  </div>
                ) : (
                  filteredPickerGitEvents.map((ev) => {
                    const alreadyLinked = linkedGitEventIdSet.has(ev.id);
                    const checked = selectedGitEventIds.includes(ev.id);
                    return (
                      <label
                        key={ev.id}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-caption transition-colors hover:bg-subtle/60",
                          alreadyLinked && "cursor-default opacity-65"
                        )}
                      >
                        <input
                          type="checkbox"
                          disabled={alreadyLinked}
                          checked={alreadyLinked || checked}
                          onChange={() => toggleSelectedGitEventId(ev.id)}
                          className="mt-1 h-3.5 w-3.5 rounded accent-accent"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <GitEventKindIcon kind={ev.kind} />
                            <GitEventKindBadge kind={ev.kind} />
                            <Text as="span" variant="mono" className="font-semibold">
                              {ev.ref}
                            </Text>
                            <Badge tone={getGitStateBadgeTone(ev.state)} size="xs" className="font-mono-code">
                              {ev.state}
                            </Badge>
                            {ev.isUnlinked ? (
                              <Badge tone="warning" size="xs">
                                未归属
                              </Badge>
                            ) : alreadyLinked ? (
                              <Badge tone="success" size="xs">
                                已关联本任务
                              </Badge>
                            ) : (
                              <Badge tone="neutral" size="xs">
                                已归属 {ev.tasks.map((t) => t.key).join(", ")}
                              </Badge>
                            )}
                          </div>
                          <Text variant="caption" tone="secondary" className="truncate">
                            {ev.title}
                          </Text>
                          <div className="flex flex-wrap items-center gap-2 text-micro text-fg-muted">
                            <span>{ev.repoFullName || "本地 Git"}</span>
                            {ev.author && <span>· {ev.author}</span>}
                            <span className="font-mono-code">
                              · {formatCompactDateTime(ev.occurredAt)}
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between border-t border-hairline pt-3">
                <Text as="span" variant="caption" tone="muted">
                  已选 {selectedGitEventIds.length} 条（可多选累加关联）
                </Text>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={linkingGit}
                    onClick={() => setGitModalOpen(false)}
                  >
                    取消
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={linkingGit}
                    disabled={selectedGitEventIds.length === 0}
                    onClick={() => void handleSubmitPickedGitEvents()}
                  >
                    关联已选 ({selectedGitEventIds.length})
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitManualGitEvent} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Git 动作类型" required>
                  <Select
                    size="sm"
                    value={manualKind}
                    onChange={(e) => setManualKind(e.target.value as GitEventKind)}
                  >
                    {GIT_EVENT_KIND_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="引用标识（SHA / PR号 / 分支 / 标签）">
                  <Input
                    size="sm"
                    value={manualRef}
                    onChange={(e) => setManualRef(e.target.value)}
                    placeholder="如 a83f21c / #42 / feat/login"
                    className="font-mono-code"
                  />
                </Field>
              </div>

              <Field label="标题 / 提交说明">
                <Input
                  size="sm"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  placeholder="如 feat: 实现令牌刷新与单点登出"
                />
              </Field>

              <Field
                label="Git 链接 URL（可选）"
                hint="粘贴 GitHub Commit / PR / Branch / Release 链接时会自动补全仓库与引用标识"
              >
                <Input
                  size="sm"
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo/commit/..."
                />
              </Field>

              <div className="grid grid-cols-3 gap-2.5">
                <Field label="仓库名（可选）">
                  <Input
                    size="sm"
                    value={manualRepo}
                    onChange={(e) => setManualRepo(e.target.value)}
                    placeholder="owner/repo"
                    className="font-mono-code"
                  />
                </Field>
                <Field label="状态（可选）">
                  <Input
                    size="sm"
                    value={manualState}
                    onChange={(e) => setManualState(e.target.value)}
                    placeholder="COMMITTED / MERGED"
                    className="font-mono-code"
                  />
                </Field>
                <Field label="作者（可选）">
                  <Input
                    size="sm"
                    value={manualAuthor}
                    onChange={(e) => setManualAuthor(e.target.value)}
                    placeholder={currentUser.name}
                  />
                </Field>
              </div>

              <div className="flex justify-end gap-2 border-t border-hairline pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={linkingGit}
                  onClick={() => setGitModalOpen(false)}
                >
                  取消
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={linkingGit}>
                  录入并关联至 {detail?.key}
                </Button>
              </div>
            </form>
          )}
        </div>
      </Modal>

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
