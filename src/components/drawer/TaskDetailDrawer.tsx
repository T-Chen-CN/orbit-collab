"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Check,
  CircleDot,
  Clock,
  Copy,
  CornerDownRight,
  ExternalLink,
  Flag,
  FolderKanban,
  GitBranch,
  GitCommitHorizontal,
  History,
  Layers,
  Link2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Unlink,
  User as UserIcon,
  X,
} from "lucide-react";
import { projectsApi, tasksApi } from "@/client/api";
import {
  AgentBadge,
  BlockerBadge,
  GIT_EVENT_KIND_OPTIONS,
  GitEventKindBadge,
  GitEventKindIcon,
  PriorityBadge,
  RoleTagBadge,
  StatusPill,
  getGitStateBadgeTone,
} from "@/components/domain";
import {
  AutoGrowTextarea,
  PropertySelect,
  TaskDescriptionRenderer,
  type PropertySelectOption,
  type TaskKeyRefInfo,
} from "@/components/drawer/TaskDrawerParts";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Collapse,
  ConfirmDialog,
  Divider,
  Drawer,
  Field,
  IconButton,
  Input,
  Modal,
  ProgressBar,
  Select,
  Spinner,
  Tabs,
  Text,
} from "@/design-system";
import { getTaskChecklistStats, toggleTaskChecklistItem } from "@/shared/task-spec";
import type {
  GitEventItem,
  GitEventKind,
  Priority,
  TaskDetailData,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";
import { canRoleEditTask, cn } from "@/shared/utils";

type DrawerTab = "deps" | "git" | "time" | "activity";

const PRIORITY_OPTIONS: { value: Priority; label: string }[] = [
  { value: "URGENT", label: "紧急" },
  { value: "HIGH", label: "高" },
  { value: "MEDIUM", label: "中" },
  { value: "LOW", label: "低" },
];

function formatCompactDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isDatePastToday(dateStr: string | null | undefined): boolean {
  if (!dateStr) return false;
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, "0");
  const d = String(today.getDate()).padStart(2, "0");
  return dateStr < `${y}-${m}-${d}`;
}

/**
 * Compact Notion/Apple-style property row: fixed quiet icon + label on left, borderless inline control on right.
 */
function PropertyRow({
  icon,
  label,
  hint,
  children,
  className,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-[34px] items-center gap-2", className)}>
      <div
        title={hint}
        className="flex w-[84px] shrink-0 items-center gap-1.5 text-caption text-fg-muted select-none"
      >
        <span className="shrink-0 opacity-80">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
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

  // Interactive UX states
  const [activeTab, setActiveTab] = useState<DrawerTab>("deps");
  const [editingDescription, setEditingDescription] = useState(false);
  const [showSubtaskForm, setShowSubtaskForm] = useState(false);
  const [editingRoleTag, setEditingRoleTag] = useState(false);
  const [editingEstHours, setEditingEstHours] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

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
  const descTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const tabsAnchorRef = useRef<HTMLDivElement | null>(null);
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
    setEditingDescription(false);
    setShowSubtaskForm(false);
    setEditingRoleTag(false);
    setEditingEstHours(false);
    setCopiedKey(false);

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

  useEffect(() => {
    if (editingDescription) {
      const el = descTextareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [editingDescription]);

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

  function handleSaveDescription() {
    focusedFieldRef.current = null;
    setEditingDescription(false);
    if (detail && description !== detail.description) {
      void patchField({ description });
    }
  }

  function handleCancelDescription() {
    focusedFieldRef.current = null;
    if (detail) setDescription(detail.description);
    setEditingDescription(false);
  }

  function handleToggleChecklist(checklistIndex: number) {
    if (!detail || !canEdit) return;
    const nextDescription = toggleTaskChecklistItem(detail.description, checklistIndex);
    if (nextDescription === detail.description) return;
    // Optimistically reflect toggle for crisp feedback before server response returns
    setDetail((prev) => (prev && prev.id === detail.id ? { ...prev, description: nextDescription } : prev));
    setDescription(nextDescription);
    void patchField({ description: nextDescription });
  }

  function handleCopyKey() {
    if (!visibleDetail?.key) return;
    void navigator.clipboard?.writeText(visibleDetail.key);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1600);
  }

  function jumpToTab(tab: DrawerTab) {
    setActiveTab(tab);
    requestAnimationFrame(() => {
      tabsAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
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

  const assignableUsers = useMemo(() => users.filter((u) => u.role !== "VIEWER"), [users]);
  const assigneeOptions = useMemo(() => {
    if (detail?.assignee && !assignableUsers.some((u) => u.id === detail.assignee!.id)) {
      return [
        ...assignableUsers,
        {
          id: detail.assignee.id,
          name: `${detail.assignee.name}（当前）`,
          title: detail.assignee.title,
          avatarColor: detail.assignee.avatarColor,
          avatarUrl: detail.assignee.avatarUrl,
        },
      ];
    }
    return assignableUsers;
  }, [assignableUsers, detail?.assignee]);

  const statusSelectOptions = useMemo<PropertySelectOption[]>(
    () =>
      (detail?.projectStatuses ?? []).map((s) => ({
        value: s.id,
        label: s.name,
        renderOption: (
          <span className="inline-flex items-center gap-2">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: s.color }}
              aria-hidden="true"
            />
            <span className="truncate">{s.name}</span>
          </span>
        ),
      })),
    [detail?.projectStatuses]
  );

  const prioritySelectOptions = useMemo<PropertySelectOption[]>(
    () =>
      PRIORITY_OPTIONS.map((p) => ({
        value: p.value,
        label: p.label,
        renderOption: <PriorityBadge priority={p.value} />,
      })),
    []
  );

  const assigneeSelectOptions = useMemo<PropertySelectOption[]>(
    () => [
      {
        value: "",
        label: "未指派",
        renderOption: (
          <span className="inline-flex items-center gap-2 text-fg-muted">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-strong">
              <UserIcon className="h-3 w-3" />
            </span>
            <span>未指派</span>
          </span>
        ),
      },
      ...assigneeOptions.map((u) => ({
        value: u.id,
        label: u.name,
        description: u.title,
        renderOption: (
          <div className="flex min-w-0 items-center gap-2">
            <Avatar name={u.name} color={u.avatarColor} src={u.avatarUrl} size="xs" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-label text-fg">{u.name}</div>
              {u.title && <div className="truncate text-micro text-fg-muted">{u.title}</div>}
            </div>
          </div>
        ),
      })),
    ],
    [assigneeOptions]
  );

  const moduleSelectOptions = useMemo<PropertySelectOption[]>(
    () => [
      {
        value: "",
        label: "未归属模块",
        renderOption: <span className="text-fg-muted">未归属模块</span>,
      },
      ...(detail?.projectModules ?? []).map((m) => ({
        value: m.id,
        label: m.name,
        renderOption: (
          <span className="flex items-start gap-2">
            <span
              className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: m.color }}
              aria-hidden="true"
            />
            <span className="break-words leading-snug">{m.name}</span>
          </span>
        ),
      })),
    ],
    [detail?.projectModules]
  );

  const visibleDetail = taskId ? (detail && detail.id === taskId ? detail : null) : detail;
  const showLoading = Boolean(taskId) && (loading || !visibleDetail);

  const taskKeyMap = useMemo(() => {
    const map = new Map<string, TaskKeyRefInfo>();
    if (!visibleDetail) return map;
    for (const t of visibleDetail.projectTasks) {
      map.set(t.key, { id: t.id, title: t.title });
    }
    if (visibleDetail.parent) {
      map.set(visibleDetail.parent.key, {
        id: visibleDetail.parent.id,
        title: visibleDetail.parent.title,
      });
    }
    for (const s of visibleDetail.subtasks) {
      map.set(s.key, { id: s.id, title: s.title });
    }
    for (const p of visibleDetail.predecessors) {
      map.set(p.key, { id: p.taskId, title: p.title });
    }
    for (const s of visibleDetail.successors) {
      map.set(s.key, { id: s.taskId, title: s.title });
    }
    return map;
  }, [visibleDetail]);

  const checklistStats = useMemo(
    () => getTaskChecklistStats(visibleDetail?.description),
    [visibleDetail?.description]
  );

  const effortPercent =
    visibleDetail && visibleDetail.estimatedHours > 0
      ? Math.round((visibleDetail.loggedHours / visibleDetail.estimatedHours) * 100)
      : 0;
  const isOverBudget =
    Boolean(visibleDetail) &&
    (visibleDetail?.estimatedHours ?? 0) > 0 &&
    (visibleDetail?.loggedHours ?? 0) > (visibleDetail?.estimatedHours ?? 0);
  const isOverdue =
    Boolean(visibleDetail) &&
    visibleDetail?.status.category !== "DONE" &&
    isDatePastToday(visibleDetail?.dueDate);

  const depTotal = (visibleDetail?.predecessors.length ?? 0) + (visibleDetail?.successors.length ?? 0);
  const gitTotal = visibleDetail?.gitLinks?.length ?? 0;
  const timeLogTotal = visibleDetail?.timeLogs.length ?? 0;
  const activityTotal = visibleDetail?.activities.length ?? 0;

  return (
    <>
      <Drawer
        open={Boolean(taskId)}
        onClose={onClose}
        disableEscape={
          deleteConfirmOpen ||
          gitModalOpen ||
          editingDescription ||
          editingRoleTag ||
          editingEstHours ||
          disableEscape
        }
        ariaLabel={visibleDetail ? `任务详情 ${visibleDetail.key}` : "任务详情"}
        widthClass="w-full max-w-[660px]"
        className="bg-surface"
      >
        {/* Minimalist Top Bar */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-hairline px-5 sm:px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            {visibleDetail?.parent && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectTask(visibleDetail.parent!.id)}
                  title={`返回父任务：${visibleDetail.parent.title}`}
                  className="shrink-0 font-mono-code text-caption text-accent transition-colors hover:underline"
                >
                  {visibleDetail.parent.key}
                </button>
                <span className="text-caption text-fg-muted/50">/</span>
              </>
            )}
            <button
              type="button"
              onClick={handleCopyKey}
              title="点击复制任务编号"
              className="group inline-flex shrink-0 items-center gap-1.5 rounded-control px-1.5 py-0.5 font-mono-code text-label font-semibold text-fg transition-colors hover:bg-hover"
            >
              <span>{visibleDetail?.key ?? "..."}</span>
              {visibleDetail &&
                (copiedKey ? (
                  <Check className="h-3 w-3 text-success" />
                ) : (
                  <Copy className="h-3 w-3 text-fg-muted opacity-0 transition-opacity group-hover:opacity-100" />
                ))}
            </button>
            {visibleDetail?.isBlocked && <BlockerBadge reason={visibleDetail.blockReason} />}
            {isOverdue && (
              <Badge tone="warning" size="xs">
                已逾期
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {visibleDetail && !showLoading && !canEdit && (
              <Badge tone="neutral" size="xs" className="mr-1 gap-1">
                <Lock className="h-3 w-3" />
                {currentUser.role === "VIEWER" ? "只读权限" : "仅负责人或管理员可编辑"}
              </Badge>
            )}
            {canEdit && visibleDetail && !showLoading && (
              <Button
                variant={visibleDetail.isBlocked ? "danger" : "ghost"}
                size="xs"
                title={
                  visibleDetail.isBlocked
                    ? "解除独立阻塞标记"
                    : "标记为独立阻塞（不改变工作流阶段）"
                }
                onClick={() =>
                  void patchField({
                    isBlocked: !visibleDetail.isBlocked,
                    blockReason: !visibleDetail.isBlocked
                      ? blockReason || "等待依赖或外部协同"
                      : "",
                  })
                }
                className={cn(!visibleDetail.isBlocked && "text-fg-muted hover:text-danger")}
              >
                <AlertOctagon className="h-3.5 w-3.5" />
                <span>{visibleDetail.isBlocked ? "解除阻塞" : "标记阻塞"}</span>
              </Button>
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

        {/* Single-Column Document Flow */}
        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7">
          {showLoading || !detail || !visibleDetail ? (
            <div className="flex items-center justify-center gap-2 py-16 text-caption text-fg-muted">
              <Spinner size="sm" />
              <span>加载任务详情...</span>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Conditional Blocker Banner — hidden completely when not blocked */}
              <Collapse open={detail.isBlocked}>
                <div className="relative overflow-hidden rounded-card border border-danger-border bg-danger-soft p-3.5 pl-4.5">
                  <span className="absolute inset-y-0 left-0 w-[3px] bg-danger-solid" />
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-label font-semibold text-danger">
                      <AlertOctagon className="h-4 w-4 shrink-0" />
                      当前任务已标记阻塞（不改变工作流阶段）
                    </span>
                    {canEdit && (
                      <Button
                        variant="danger"
                        size="xs"
                        onClick={() => void patchField({ isBlocked: false, blockReason: "" })}
                      >
                        解除阻塞
                      </Button>
                    )}
                  </div>
                  <div className="mt-2.5">
                    {canEdit ? (
                      <Input
                        size="sm"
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
                        placeholder="填写具体卡点或等待外部协同的原因..."
                        className="bg-surface/95"
                      />
                    ) : (
                      <p className="text-label text-fg-secondary">
                        {detail.blockReason || "未填写具体阻塞原因"}
                      </p>
                    )}
                  </div>
                </div>
              </Collapse>

              {/* Parent Task Link (for subtasks) */}
              {detail.parent && (
                <button
                  type="button"
                  onClick={() => onSelectTask(detail.parent!.id)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-control bg-subtle/80 px-2.5 py-1 text-caption text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
                >
                  <CornerDownRight className="h-3 w-3 shrink-0 text-fg-muted" />
                  <span className="shrink-0 font-mono-code font-medium text-accent">
                    {detail.parent.key}
                  </span>
                  <span className="truncate">{detail.parent.title}</span>
                </button>
              )}

              {/* Full Multi-Line Auto-Growing Title */}
              <div>
                <AutoGrowTextarea
                  disabled={!canEdit}
                  aria-label="任务标题"
                  minRows={1}
                  value={title}
                  onFocus={() => {
                    focusedFieldRef.current = "title";
                  }}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setTitle(detail.title);
                      focusedFieldRef.current = null;
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={() => {
                    focusedFieldRef.current = null;
                    const cleaned = title.replace(/\s+/g, " ").trim();
                    if (cleaned && cleaned !== detail.title) {
                      setTitle(cleaned);
                      void patchField({ title: cleaned });
                    } else {
                      setTitle(detail.title);
                    }
                  }}
                  placeholder="输入任务标题..."
                  className={cn(
                    "-mx-2 w-[calc(100%+1rem)] rounded-control bg-transparent px-2 py-1 text-[1.375rem] leading-[1.35] font-semibold tracking-[-0.02em] text-fg outline-none transition-colors duration-[var(--duration-fast)]",
                    canEdit
                      ? "hover:bg-subtle/70 focus:bg-surface focus:ring-2 focus:ring-accent-soft"
                      : "cursor-default"
                  )}
                />
              </div>

              {/* Notion / Apple-Style Borderless Properties Grid */}
              <div className="space-y-1">
                {/* Row 1: Status & Priority */}
                <div className="grid grid-cols-1 gap-x-5 gap-y-1 sm:grid-cols-2">
                  <PropertyRow icon={<CircleDot className="h-3.5 w-3.5" />} label="状态">
                    <PropertySelect
                      ariaLabel="工作流状态"
                      disabled={!canEdit}
                      value={detail.statusId}
                      options={statusSelectOptions}
                      minPopoverWidth={180}
                      onChange={(nextId) => void patchField({ statusId: nextId })}
                      renderValue={() => (
                        <StatusPill name={detail.status.name} color={detail.status.color} />
                      )}
                    />
                  </PropertyRow>

                  <PropertyRow icon={<Flag className="h-3.5 w-3.5" />} label="优先级">
                    <PropertySelect
                      ariaLabel="优先级"
                      disabled={!canEdit}
                      value={detail.priority}
                      options={prioritySelectOptions}
                      minPopoverWidth={150}
                      onChange={(nextPriority) => void patchField({ priority: nextPriority })}
                      renderValue={() => <PriorityBadge priority={detail.priority} />}
                    />
                  </PropertyRow>
                </div>

                {/* Row 2: Assignee & Role Tag */}
                <div className="grid grid-cols-1 gap-x-5 gap-y-1 sm:grid-cols-2">
                  <PropertyRow
                    icon={<UserIcon className="h-3.5 w-3.5" />}
                    label="负责人"
                    hint={!isAdmin ? "仅管理员可改派" : undefined}
                  >
                    <PropertySelect
                      ariaLabel="负责人"
                      disabled={!canReassign}
                      value={detail.assigneeId ?? ""}
                      options={assigneeSelectOptions}
                      minPopoverWidth={240}
                      onChange={(nextId) => void patchField({ assigneeId: nextId || null })}
                      renderValue={() =>
                        detail.assignee ? (
                          <div
                            title={
                              detail.assignee.title
                                ? `${detail.assignee.name} · ${detail.assignee.title}`
                                : detail.assignee.name
                            }
                            className="flex min-w-0 items-center gap-2"
                          >
                            <Avatar
                              name={detail.assignee.name}
                              color={detail.assignee.avatarColor}
                              src={detail.assignee.avatarUrl}
                              size="xs"
                            />
                            <span className="truncate text-label font-medium text-fg">
                              {detail.assignee.name}
                            </span>
                          </div>
                        ) : (
                          <span className="text-label text-fg-muted">未指派</span>
                        )
                      }
                    />
                  </PropertyRow>

                  <PropertyRow icon={<Tag className="h-3.5 w-3.5" />} label="角色标签">
                    {editingRoleTag && canEdit ? (
                      <Input
                        size="xs"
                        autoFocus
                        aria-label="角色标签"
                        value={roleTagInput}
                        onFocus={() => {
                          focusedFieldRef.current = "roleTag";
                        }}
                        onChange={(e) => setRoleTagInput(e.target.value)}
                        placeholder="后端 / 前端 / 联调 / 测试"
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.currentTarget.blur();
                          } else if (e.key === "Escape") {
                            e.stopPropagation();
                            setRoleTagInput(detail.roleTag ?? "");
                            focusedFieldRef.current = null;
                            setEditingRoleTag(false);
                          }
                        }}
                        onBlur={() => {
                          focusedFieldRef.current = null;
                          setEditingRoleTag(false);
                          const nextVal = roleTagInput.trim() || null;
                          if (nextVal !== detail.roleTag) {
                            void patchField({ roleTag: nextVal });
                          }
                        }}
                        className="h-7 bg-surface"
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          if (canEdit) setEditingRoleTag(true);
                        }}
                        className={cn(
                          "flex w-full items-center rounded-control px-2 py-1 text-left transition-colors",
                          canEdit ? "cursor-pointer hover:bg-hover/80" : "cursor-default"
                        )}
                      >
                        {detail.roleTag ? (
                          <RoleTagBadge tag={detail.roleTag} />
                        ) : (
                          <span className="text-label text-fg-muted">
                            {canEdit ? "添加标签..." : "未设置"}
                          </span>
                        )}
                      </button>
                    )}
                  </PropertyRow>
                </div>

                {/* Row 3: Module (Full width — never truncates long module names) */}
                <PropertyRow
                  icon={<Layers className="h-3.5 w-3.5" />}
                  label="所属模块"
                  hint={detail.parentId ? "跟随父任务" : undefined}
                >
                  <PropertySelect
                    ariaLabel="所属模块"
                    disabled={!canEdit || Boolean(detail.parentId)}
                    value={detail.moduleId ?? ""}
                    options={moduleSelectOptions}
                    minPopoverWidth={280}
                    onChange={(nextModId) => void patchField({ moduleId: nextModId || null })}
                    renderValue={() =>
                      detail.module ? (
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: detail.module.color }}
                            aria-hidden="true"
                          />
                          <span className="break-words text-label text-fg">
                            {detail.module.name}
                          </span>
                          {detail.parentId && (
                            <span className="shrink-0 text-micro text-fg-muted">（跟随父任务）</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-label text-fg-muted">未归属模块</span>
                      )
                    }
                  />
                </PropertyRow>

                {/* Row 4: Compact Inline Schedule Range */}
                <PropertyRow icon={<Calendar className="h-3.5 w-3.5" />} label="排期计划">
                  <div className="flex flex-wrap items-center gap-1.5 px-1">
                    <input
                      aria-label="开始日期"
                      disabled={!canEdit}
                      type="date"
                      value={detail.startDate ?? ""}
                      onChange={(e) => void patchField({ startDate: e.target.value || null })}
                      className={cn(
                        "h-7 rounded-control border border-transparent bg-transparent px-1.5 font-mono-code text-caption text-fg outline-none transition-colors",
                        canEdit
                          ? "cursor-pointer hover:bg-hover/80 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent-soft"
                          : "cursor-default opacity-80"
                      )}
                    />
                    <ArrowRight className="h-3 w-3 shrink-0 text-fg-muted/70" />
                    <input
                      aria-label="截止日期（改晚自动顺延）"
                      disabled={!canEdit}
                      type="date"
                      value={detail.dueDate ?? ""}
                      onChange={(e) => void patchField({ dueDate: e.target.value || null })}
                      className={cn(
                        "h-7 rounded-control border border-transparent bg-transparent px-1.5 font-mono-code text-caption outline-none transition-colors",
                        isOverdue ? "font-medium text-warning" : "text-fg",
                        canEdit
                          ? "cursor-pointer hover:bg-hover/80 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent-soft"
                          : "cursor-default opacity-80"
                      )}
                    />
                    <span className="ml-auto hidden text-micro text-fg-muted/75 sm:inline">
                      截止改晚自动顺延下游
                    </span>
                  </div>
                </PropertyRow>

                {/* Row 5: Compact Inline Effort Progress */}
                <PropertyRow icon={<Clock className="h-3.5 w-3.5" />} label="工时进度">
                  <div className="flex flex-wrap items-center gap-2.5 px-2 py-0.5">
                    <div className="inline-flex items-baseline gap-1 font-mono-code text-caption">
                      <span className="font-semibold text-fg">{detail.loggedHours}h</span>
                      <span className="text-fg-muted">/</span>
                      {editingEstHours && canEdit ? (
                        <input
                          autoFocus
                          aria-label="预估工时 (h)"
                          type="number"
                          min="0.5"
                          max="10000"
                          step="0.5"
                          value={estHoursInput}
                          onFocus={() => {
                            focusedFieldRef.current = "estimatedHours";
                          }}
                          onChange={(e) => setEstHoursInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              e.currentTarget.blur();
                            } else if (e.key === "Escape") {
                              e.stopPropagation();
                              setEstHoursInput(String(detail.estimatedHours));
                              focusedFieldRef.current = null;
                              setEditingEstHours(false);
                            }
                          }}
                          onBlur={() => {
                            focusedFieldRef.current = null;
                            setEditingEstHours(false);
                            const nextVal = Number(estHoursInput);
                            if (
                              !estHoursInput.trim() ||
                              !Number.isFinite(nextVal) ||
                              nextVal <= 0
                            ) {
                              onToast({
                                title: "预估工时不能为空且必须大于 0",
                                variant: "error",
                              });
                              setEstHoursInput(String(detail.estimatedHours));
                              return;
                            }
                            if (nextVal !== detail.estimatedHours) {
                              void patchField({ estimatedHours: nextVal });
                            }
                          }}
                          className="w-14 rounded border border-accent bg-surface px-1 py-0.5 font-mono-code text-caption text-fg outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          disabled={!canEdit}
                          title={canEdit ? "点击修改预估工时" : undefined}
                          onClick={() => {
                            if (canEdit) setEditingEstHours(true);
                          }}
                          className={cn(
                            "rounded px-1 py-0.5 text-fg-secondary transition-colors",
                            canEdit && "cursor-pointer hover:bg-hover hover:text-fg"
                          )}
                        >
                          预估 {detail.estimatedHours}h
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <ProgressBar
                        percent={effortPercent}
                        height="h-1.5"
                        color={isOverBudget ? "var(--status-danger-solid)" : undefined}
                        ariaLabel="工时消耗进度"
                        className="w-24 sm:w-28"
                      />
                      <span
                        className={cn(
                          "font-mono-code text-micro",
                          isOverBudget ? "font-semibold text-danger" : "text-fg-muted"
                        )}
                      >
                        {effortPercent}%
                      </span>
                    </div>

                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => jumpToTab("time")}
                        className="ml-auto text-caption font-medium text-accent transition-opacity hover:underline"
                      >
                        + 补录
                      </button>
                    )}
                  </div>
                </PropertyRow>
              </div>

              <Divider />

              {/* Clean Document-Style Description (Pure Reading Surface; Edit via Button Only) */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-caption font-semibold text-fg-muted">任务描述</span>
                    {checklistStats.total > 0 && (
                      <Badge
                        tone={
                          checklistStats.completed === checklistStats.total
                            ? "success"
                            : "neutral"
                        }
                        size="xs"
                        className="font-mono-code"
                      >
                        验收 {checklistStats.completed}/{checklistStats.total}
                      </Badge>
                    )}
                  </div>
                  {canEdit && !editingDescription && (
                    <button
                      type="button"
                      onClick={() => setEditingDescription(true)}
                      className="inline-flex items-center gap-1 rounded-control px-2 py-0.5 text-caption text-fg-muted transition-colors hover:bg-hover hover:text-fg"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>{detail.description.trim() ? "编辑" : "添加描述"}</span>
                    </button>
                  )}
                </div>

                {editingDescription ? (
                  <div className="overflow-hidden rounded-card border border-accent bg-surface ring-[3px] ring-accent-soft">
                    <AutoGrowTextarea
                      ref={descTextareaRef}
                      aria-label="任务描述"
                      minRows={5}
                      value={description}
                      onFocus={() => {
                        focusedFieldRef.current = "description";
                      }}
                      onChange={(e) => setDescription(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          handleSaveDescription();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          handleCancelDescription();
                        }
                      }}
                      placeholder="补充任务需求背景、接口约定、分点清单或验收标准（支持基础 Markdown）..."
                      className="min-h-[140px] w-full bg-transparent px-3.5 py-3 text-body leading-[1.7] text-fg outline-none placeholder:text-fg-muted"
                    />
                    <div className="flex items-center justify-between gap-2 border-t border-hairline bg-subtle/60 px-3 py-2">
                      <span className="text-micro text-fg-muted">
                        支持标题、列表、代码块与链接 · Ctrl+Enter 保存
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="xs"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={handleCancelDescription}
                        >
                          取消
                        </Button>
                        <Button variant="primary" size="xs" onClick={handleSaveDescription}>
                          保存描述
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : detail.description.trim() ? (
                  <div className="py-0.5">
                    <TaskDescriptionRenderer
                      content={detail.description}
                      taskKeyMap={taskKeyMap}
                      currentTaskKey={detail.key}
                      onSelectTask={onSelectTask}
                      onToggleChecklist={canEdit ? handleToggleChecklist : undefined}
                    />
                  </div>
                ) : (
                  <p className="py-1 text-body text-fg-muted">暂无任务描述</p>
                )}
              </section>

              <Divider />

              {/* Subtasks Section (Parent Tasks Only) */}
              {!detail.parentId &&
                (() => {
                  const subTotal = detail.subtasks.length;
                  const subDone = detail.subtasks.filter(
                    (s) => s.status.category === "DONE"
                  ).length;
                  const subPercent = subTotal === 0 ? 0 : Math.round((subDone / subTotal) * 100);
                  return (
                    <section className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex items-center gap-1.5 text-label font-semibold text-fg">
                            <GitBranch className="h-3.5 w-3.5 text-fg-muted" />
                            子任务分工
                          </span>
                          <span className="font-mono-code text-caption text-fg-muted">
                            {subTotal > 0 ? `${subDone}/${subTotal}` : "0"}
                          </span>
                          {subTotal > 0 && (
                            <span className="font-mono-code text-micro text-fg-muted">
                              ({subPercent}%)
                            </span>
                          )}
                        </div>
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setShowSubtaskForm((v) => !v)}
                            className="text-fg-secondary hover:text-fg"
                          >
                            {showSubtaskForm ? (
                              <>
                                <X className="h-3 w-3" />
                                <span>收起</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3 w-3" />
                                <span>添加子任务</span>
                              </>
                            )}
                          </Button>
                        )}
                      </div>

                      {subTotal > 0 && <ProgressBar percent={subPercent} height="h-1" />}

                      {subTotal > 0 ? (
                        <Card
                          elevation="flat"
                          className="divide-y divide-hairline overflow-hidden bg-surface"
                        >
                          {detail.subtasks.map((sub) => (
                            <div
                              key={sub.id}
                              onClick={() => onSelectTask(sub.id)}
                              className="group flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors duration-[var(--duration-fast)] hover:bg-hover/70"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: sub.status.color }}
                                  title={sub.status.name}
                                />
                                <Text as="span" variant="mono" tone="muted" className="shrink-0">
                                  {sub.key}
                                </Text>
                                <RoleTagBadge tag={sub.roleTag} />
                                <span
                                  title={sub.title}
                                  className={cn(
                                    "truncate text-label text-fg transition-colors group-hover:text-accent",
                                    sub.status.category === "DONE" && "text-fg-muted line-through"
                                  )}
                                >
                                  {sub.title}
                                </span>
                                {sub.isBlocked && (
                                  <AlertOctagon
                                    className="h-3.5 w-3.5 shrink-0 text-danger"
                                    aria-label="已阻塞"
                                  />
                                )}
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
                      ) : (
                        !showSubtaskForm && (
                          <div className="flex items-center justify-between rounded-control bg-subtle/45 px-3.5 py-2 text-caption text-fg-muted">
                            <span>暂无子任务拆解</span>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => setShowSubtaskForm(true)}
                                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                              >
                                <Plus className="h-3 w-3" />
                                <span>拆分子任务</span>
                              </button>
                            )}
                          </div>
                        )
                      )}

                      {canEdit && (
                        <Collapse open={showSubtaskForm}>
                          <form
                            onSubmit={handleAddSubtask}
                            className="space-y-2.5 rounded-card border border-hairline bg-subtle/55 p-3.5"
                          >
                            <Input
                              size="sm"
                              aria-label="子任务标题"
                              required
                              value={newSubTitle}
                              onChange={(e) => setNewSubTitle(e.target.value)}
                              placeholder="输入子任务标题，例如：完成读卡器串口驱动封装..."
                              className="bg-surface"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <Input
                                size="sm"
                                aria-label="子任务角色标签"
                                value={newSubRole}
                                onChange={(e) => setNewSubRole(e.target.value)}
                                className="w-24 bg-surface"
                                placeholder="角色标签"
                              />
                              <div className="relative w-24">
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
                                  placeholder="工时"
                                  className="bg-surface pr-6 font-mono-code"
                                />
                                <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono-code text-micro text-fg-muted">
                                  h
                                </span>
                              </div>
                              <Select
                                size="sm"
                                aria-label="子任务负责人"
                                disabled={!isAdmin}
                                value={isAdmin ? newSubAssignee : currentUser.id}
                                onChange={(e) => setNewSubAssignee(e.target.value)}
                                className="min-w-[130px] flex-1 bg-surface"
                              >
                                {isAdmin && <option value="">负责人（可选）</option>}
                                {assignableUsers.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name}
                                  </option>
                                ))}
                              </Select>
                              <div className="ml-auto flex items-center gap-1.5">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setShowSubtaskForm(false)}
                                >
                                  取消
                                </Button>
                                <Button
                                  type="submit"
                                  variant="primary"
                                  size="sm"
                                  loading={addingSubtask}
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  <span>创建</span>
                                </Button>
                              </div>
                            </div>
                          </form>
                        </Collapse>
                      )}
                    </section>
                  );
                })()}

              {/* Bottom Lightweight Tabs: Dependencies / Git / Time Logs / Audit */}
              <section ref={tabsAnchorRef} className="space-y-3.5 pt-1">
                <Tabs<DrawerTab>
                  value={activeTab}
                  onChange={setActiveTab}
                  ariaLabel="任务关联与记录"
                  className="w-full"
                  options={[
                    {
                      value: "deps",
                      label: "前后置依赖",
                      count: depTotal,
                      icon: <Link2 className="h-3.5 w-3.5" />,
                    },
                    {
                      value: "git",
                      label: "Git 关联",
                      count: gitTotal,
                      icon: <GitCommitHorizontal className="h-3.5 w-3.5" />,
                    },
                    {
                      value: "time",
                      label: "工时记录",
                      count: timeLogTotal,
                      icon: <Clock className="h-3.5 w-3.5" />,
                    },
                    {
                      value: "activity",
                      label: "操作审计",
                      count: activityTotal,
                      icon: <History className="h-3.5 w-3.5" />,
                    },
                  ]}
                />

                {/* TAB 1: Dependencies */}
                {activeTab === "deps" && (
                  <div className="space-y-3">
                    {detail.predecessors.length === 0 && detail.successors.length === 0 && (
                      <div className="rounded-control bg-subtle/40 px-4 py-3.5 text-center text-caption text-fg-muted">
                        尚未配置前后置依赖（Finish-to-Start）。
                      </div>
                    )}

                    {detail.predecessors.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-caption font-medium text-fg-muted">
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          <span>前置任务（需先完成）</span>
                        </div>
                        <Card
                          elevation="flat"
                          className="divide-y divide-hairline overflow-hidden bg-surface"
                        >
                          {detail.predecessors.map((p) => (
                            <div
                              key={p.dependencyId}
                              className="flex items-center justify-between gap-2 px-3.5 py-2 text-label"
                            >
                              <button
                                type="button"
                                onClick={() => onSelectTask(p.taskId)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left transition-colors hover:text-accent"
                              >
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: p.status.color }}
                                  title={p.status.name}
                                />
                                <Text as="span" variant="mono" tone="muted" className="shrink-0">
                                  {p.key}
                                </Text>
                                <span className="truncate">{p.title}</span>
                              </button>
                              <div className="flex shrink-0 items-center gap-2">
                                <StatusPill name={p.status.name} color={p.status.color} />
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
                            </div>
                          ))}
                        </Card>
                      </div>
                    )}

                    {detail.successors.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-caption font-medium text-fg-muted">
                          <ArrowDownRight className="h-3.5 w-3.5" />
                          <span>下游任务（本任务延期将自动顺延）</span>
                        </div>
                        <Card
                          elevation="flat"
                          className="divide-y divide-hairline overflow-hidden bg-surface"
                        >
                          {detail.successors.map((s) => (
                            <div
                              key={s.dependencyId}
                              className="flex items-center justify-between gap-2 px-3.5 py-2 text-label"
                            >
                              <button
                                type="button"
                                onClick={() => onSelectTask(s.taskId)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left transition-colors hover:text-accent"
                              >
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: s.status.color }}
                                  title={s.status.name}
                                />
                                <Text as="span" variant="mono" tone="muted" className="shrink-0">
                                  {s.key}
                                </Text>
                                <span className="truncate">{s.title}</span>
                              </button>
                              <div className="flex shrink-0 items-center gap-2">
                                <StatusPill name={s.status.name} color={s.status.color} />
                                <Text as="span" variant="mono" tone="muted">
                                  {s.startDate || "未排"}
                                </Text>
                              </div>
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
                )}

                {/* TAB 2: Git Activities */}
                {activeTab === "git" && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <Text as="span" variant="caption" tone="muted">
                        按功能显式归属 Commit、PR、Branch、Tag 或 Release（不自动流转状态）
                      </Text>
                      {canEdit && (
                        <Button variant="secondary" size="xs" onClick={handleOpenGitLinkModal}>
                          <Plus className="h-3 w-3" />
                          <span>关联 Git 动作</span>
                        </Button>
                      )}
                    </div>

                    {detail.gitLinks && detail.gitLinks.length > 0 ? (
                      <Card
                        elevation="flat"
                        className="divide-y divide-hairline overflow-hidden bg-surface"
                      >
                        {detail.gitLinks.map((g) => {
                          const stateBadgeTone = getGitStateBadgeTone(g.state);
                          const safeUrl = /^https?:\/\//i.test(g.url);
                          const isUnlinking = unlinkingGitEventId === g.gitEventId;
                          return (
                            <div
                              key={g.id}
                              className="flex flex-col gap-1.5 px-3.5 py-2.5 text-caption"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <GitEventKindIcon kind={g.kind} />
                                  <GitEventKindBadge kind={g.kind} />
                                  <Badge tone="neutral" size="xs" className="font-mono-code">
                                    {g.repoFullName ||
                                      (g.provider === "GIT"
                                        ? "本地 Git"
                                        : g.provider === "GITEE"
                                          ? "Gitee"
                                          : "GitHub")}
                                  </Badge>
                                  <Text as="span" variant="mono" className="shrink-0 font-semibold">
                                    {g.ref}
                                  </Text>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <Badge
                                    tone={stateBadgeTone}
                                    size="xs"
                                    className="font-mono-code"
                                  >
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
                                      <ExternalLink className="h-3.5 w-3.5" />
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
                                      <Unlink
                                        className={cn("h-3.5 w-3.5", isUnlinking && "animate-pulse")}
                                      />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-2 pl-5">
                                <Text as="span" variant="label" tone="secondary" className="truncate">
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
                      <div className="rounded-control bg-subtle/40 px-4 py-4 text-center text-caption text-fg-muted">
                        暂无关联的 Git 动作。可点击右上角「关联 Git 动作」挑选归属，或通过 MCP 显式关联。
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: Time Logs */}
                {activeTab === "time" && (
                  <div className="space-y-3">
                    {canEdit && (
                      <form
                        onSubmit={handleLogTime}
                        className="flex flex-wrap items-center gap-2 rounded-card border border-hairline bg-subtle/45 p-2.5"
                      >
                        <div className="relative w-20">
                          <Input
                            size="sm"
                            aria-label="工时（小时）"
                            type="number"
                            step="0.5"
                            min="0.5"
                            max="200"
                            value={logHours}
                            onChange={(e) => setLogHours(e.target.value)}
                            className="bg-surface pr-6 font-mono-code"
                          />
                          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono-code text-micro text-fg-muted">
                            h
                          </span>
                        </div>
                        <Input
                          size="sm"
                          aria-label="工时说明"
                          value={logNote}
                          onChange={(e) => setLogNote(e.target.value)}
                          placeholder="补录实际耗时说明（可选）..."
                          className="min-w-[160px] flex-1 bg-surface"
                        />
                        <Button type="submit" variant="primary" size="sm" loading={loggingTime}>
                          登记工时
                        </Button>
                      </form>
                    )}

                    {detail.timeLogs.length > 0 ? (
                      <Card
                        elevation="flat"
                        className="divide-y divide-hairline overflow-hidden bg-surface"
                      >
                        {detail.timeLogs.map((l) => (
                          <div
                            key={l.id}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-caption"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Avatar
                                name={l.user.name}
                                color={l.user.avatarColor}
                                src={l.user.avatarUrl}
                                size="xs"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-fg">{l.user.name}</span>
                                  <Badge tone="neutral" size="xs" className="font-mono-code">
                                    +{l.hours}h
                                  </Badge>
                                </div>
                                {l.note && (
                                  <p className="mt-0.5 truncate text-caption text-fg-secondary">
                                    {l.note}
                                  </p>
                                )}
                              </div>
                            </div>
                            <Text
                              as="span"
                              variant="micro"
                              tone="muted"
                              className="shrink-0 font-mono-code"
                            >
                              {l.loggedDate}
                            </Text>
                          </div>
                        ))}
                      </Card>
                    ) : (
                      <div className="rounded-control bg-subtle/40 px-4 py-4 text-center text-caption text-fg-muted">
                        暂无实际工时记录（已记 {detail.loggedHours}h / 预估 {detail.estimatedHours}h）
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 4: Activity Audit Log */}
                {activeTab === "activity" && (
                  <Card
                    elevation="flat"
                    className="divide-y divide-hairline overflow-hidden bg-surface"
                  >
                    {detail.activities.map((a) => (
                      <div key={a.id} className="flex items-start gap-2.5 px-3.5 py-2.5 text-caption">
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
                          <Text variant="caption" tone="secondary" className="mt-0.5 leading-relaxed">
                            {a.summary}
                          </Text>
                        </div>
                      </div>
                    ))}
                    {detail.activities.length === 0 && (
                      <div className="p-4 text-center text-caption text-fg-muted">暂无操作记录</div>
                    )}
                  </Card>
                )}
              </section>

              {/* Quiet Meta Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4 pb-2 text-micro text-fg-muted">
                <span className="inline-flex items-center gap-1.5">
                  <FolderKanban className="h-3 w-3" />
                  <span>{detail.projectName}</span>
                </span>
                {detail.creator && (
                  <span className="inline-flex items-center gap-1.5">
                    <span>创建人</span>
                    <Avatar
                      name={detail.creator.name}
                      color={detail.creator.avatarColor}
                      src={detail.creator.avatarUrl}
                      size="xs"
                    />
                    <span className="text-fg-secondary">{detail.creator.name}</span>
                  </span>
                )}
              </div>
            </div>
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
                            <Badge
                              tone={getGitStateBadgeTone(ev.state)}
                              size="xs"
                              className="font-mono-code"
                            >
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
