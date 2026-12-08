"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Flag,
  FolderPlus,
  GitCommitHorizontal,
  GitFork,
  ListFilter,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { projectsApi, tasksApi } from "@/client/api";
import { BlockerBadge, PriorityBadge, RoleTagBadge, StatusPill } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FadeIn,
  Field,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  Select,
  Text,
  registerOverlay,
} from "@/design-system";
import type {
  Priority,
  ProjectWorkspaceData,
  TaskItem,
  UserSummary,
} from "@/shared/types/orbit";
import { canRoleEditTask, cn } from "@/shared/utils";

type CompletionBucket = "not_started" | "in_progress" | "done";

const ALL_COMPLETION_BUCKETS: CompletionBucket[] = ["not_started", "in_progress", "done"];

const COMPLETION_BUCKET_OPTIONS: {
  value: CompletionBucket;
  label: string;
  dotClass: string;
}[] = [
  { value: "not_started", label: "未开始", dotClass: "border border-strong bg-subtle" },
  { value: "in_progress", label: "进行中", dotClass: "bg-accent" },
  { value: "done", label: "已完成", dotClass: "bg-success-solid" },
];

const PRIORITY_FILTER_OPTIONS: { value: "" | Priority; label: string }[] = [
  { value: "", label: "全部" },
  { value: "URGENT", label: "紧急" },
  { value: "HIGH", label: "高" },
  { value: "MEDIUM", label: "中" },
  { value: "LOW", label: "低" },
];

function getTaskCompletionBucket(task: TaskItem): CompletionBucket {
  if (task.status.category === "DONE") return "done";
  if (task.status.category === "IN_PROGRESS" || task.status.category === "REVIEW") {
    return "in_progress";
  }
  return "not_started";
}

function ToggleSwitch({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-pill transition-colors duration-[var(--duration-fast)]",
        checked ? "bg-accent" : "bg-active"
      )}
    >
      <span
        className={cn(
          "inline-block h-3.5 w-3.5 rounded-pill bg-surface shadow-ds-xs transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
          checked ? "translate-x-[18px]" : "translate-x-[3px]"
        )}
      />
    </span>
  );
}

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
  const isMember = currentUser.role === "MEMBER";
  const hasCurrentUserInList = users.some((u) => u.id === currentUser.id);

  // User manual expand/collapse overrides; unset 100%-completed milestones, modules, and parent tasks default to collapsed
  const [collapsedOverrides, setCollapsedOverrides] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [selectedBuckets, setSelectedBuckets] = useState<CompletionBucket[]>(
    () => ALL_COMPLETION_BUCKETS
  );
  const [filterAssignee, setFilterAssignee] = useState("");
  const [filterPriority, setFilterPriority] = useState<"" | Priority>("");
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const filterPanelRef = useRef<HTMLDivElement | null>(null);

  const [newMilestoneOpen, setNewMilestoneOpen] = useState(false);
  const [newModuleOpen, setNewModuleOpen] = useState(false);
  const [quickTaskTarget, setQuickTaskTarget] = useState<{
    moduleId: string | null;
    parentId: string | null;
    label: string;
  } | null>(null);
  const [splitTarget, setSplitTarget] = useState<TaskItem | null>(null);

  // Double-submit locks for all 4 modals
  const [creatingMilestone, setCreatingMilestone] = useState(false);
  const [creatingModule, setCreatingModule] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [splittingSubtasks, setSplittingSubtasks] = useState(false);

  // Forms
  const [msName, setMsName] = useState("");
  const [msStart, setMsStart] = useState("");
  const [msDue, setMsDue] = useState("");

  const [modName, setModName] = useState("");
  const [modMilestoneId, setModMilestoneId] = useState(milestones[0]?.id ?? "");
  const [modColor, setModColor] = useState("#6366f1");

  const [taskTitle, setTaskTitle] = useState("");
  const [taskAssigneeId, setTaskAssigneeId] = useState(() => (isMember ? currentUser.id : ""));
  const [taskRoleTag, setTaskRoleTag] = useState("");
  const [taskHours, setTaskHours] = useState("16");

  // Quick role-split state (estimatedHours stored as string for smooth editing)
  const [splitRows, setSplitRows] = useState<
    { title: string; roleTag: string; assigneeId: string; estimatedHours: string }[]
  >(() => {
    const defaultAssignee = isMember ? currentUser.id : "";
    return [
      { title: "后端接口设计与实现", roleTag: "后端", assigneeId: defaultAssignee, estimatedHours: "24" },
      { title: "前端页面与交互开发", roleTag: "前端", assigneeId: defaultAssignee, estimatedHours: "24" },
      { title: "前后端端到端联调", roleTag: "联调", assigneeId: defaultAssignee, estimatedHours: "12" },
      { title: "功能验收与边界测试", roleTag: "测试", assigneeId: defaultAssignee, estimatedHours: "12" },
    ];
  });

  useEffect(() => {
    setCollapsedOverrides({});
    setSearch("");
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setFilterAssignee("");
    setFilterPriority("");
    setOnlyBlocked(false);
    setFilterOpen(false);
  }, [project.id]);

  useEffect(() => {
    if (!filterOpen) return;
    const releaseOverlay = registerOverlay({
      id: "wbs-filter-popover",
      onEscape: () => setFilterOpen(false),
      lockScroll: false,
    });
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (filterTriggerRef.current?.contains(target) || filterPanelRef.current?.contains(target)) {
        return;
      }
      if (target instanceof Element && target.closest('[role="listbox"]')) {
        return;
      }
      setFilterOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      releaseOverlay();
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [filterOpen]);

  const toggle = (key: string, currentCollapsed: boolean) =>
    setCollapsedOverrides((prev) => ({ ...prev, [key]: !currentCollapsed }));

  const selectedBucketSet = useMemo(() => new Set(selectedBuckets), [selectedBuckets]);
  const isCompletionFiltered = selectedBucketSet.size < ALL_COMPLETION_BUCKETS.length;
  const isDoneOnlyFilter = selectedBucketSet.size === 1 && selectedBucketSet.has("done");
  const normalizedSearch = search.trim().toLowerCase();

  const activeFilterCount =
    (isCompletionFiltered ? 1 : 0) +
    (filterAssignee ? 1 : 0) +
    (filterPriority ? 1 : 0) +
    (onlyBlocked ? 1 : 0);
  const hasAnyFilter = activeFilterCount > 0 || normalizedSearch.length > 0;
  // Auto-collapse 100%-completed groups unless explicitly viewing Done-only or actively searching
  const autoCollapseDone = !isDoneOnlyFilter && normalizedSearch.length === 0;

  const subtasksByParentId = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    for (const t of tasks) {
      if (!t.parentId) continue;
      const list = map.get(t.parentId);
      if (list) list.push(t);
      else map.set(t.parentId, [t]);
    }
    return map;
  }, [tasks]);

  const completionCounts = useMemo(() => {
    const counts: Record<CompletionBucket, number> = {
      not_started: 0,
      in_progress: 0,
      done: 0,
    };
    for (const t of tasks) {
      if (t.subtaskCount > 0) continue;
      counts[getTaskCompletionBucket(t)] += 1;
    }
    return counts;
  }, [tasks]);

  const matchesLeafTask = useMemo(() => {
    return (t: TaskItem, skipSearch = false): boolean => {
      if (isCompletionFiltered && !selectedBucketSet.has(getTaskCompletionBucket(t))) {
        return false;
      }
      if (filterAssignee && t.assigneeId !== filterAssignee) return false;
      if (filterPriority && t.priority !== filterPriority) return false;
      if (onlyBlocked && !t.isBlocked) return false;
      if (!skipSearch && normalizedSearch) {
        if (
          !t.title.toLowerCase().includes(normalizedSearch) &&
          !t.key.toLowerCase().includes(normalizedSearch)
        ) {
          return false;
        }
      }
      return true;
    };
  }, [
    filterAssignee,
    filterPriority,
    isCompletionFiltered,
    normalizedSearch,
    onlyBlocked,
    selectedBucketSet,
  ]);

  const visibleSubtasksMap = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    for (const [parentId, subs] of subtasksByParentId.entries()) {
      if (!hasAnyFilter) {
        map.set(parentId, subs);
        continue;
      }
      const parent = tasks.find((t) => t.id === parentId);
      const parentMatchesSearch =
        Boolean(normalizedSearch) &&
        Boolean(
          parent &&
            (parent.title.toLowerCase().includes(normalizedSearch) ||
              parent.key.toLowerCase().includes(normalizedSearch))
        );
      map.set(
        parentId,
        subs.filter((s) => matchesLeafTask(s, parentMatchesSearch))
      );
    }
    return map;
  }, [hasAnyFilter, matchesLeafTask, normalizedSearch, subtasksByParentId, tasks]);

  const isTopTaskVisible = useMemo(() => {
    return (t: TaskItem): boolean => {
      const allSubs = subtasksByParentId.get(t.id);
      if (allSubs && allSubs.length > 0) {
        const matchedSubs = visibleSubtasksMap.get(t.id) ?? [];
        return hasAnyFilter ? matchedSubs.length > 0 : true;
      }
      return hasAnyFilter ? matchesLeafTask(t) : true;
    };
  }, [hasAnyFilter, matchesLeafTask, subtasksByParentId, visibleSubtasksMap]);

  function applySelectedBuckets(next: CompletionBucket[]) {
    setSelectedBuckets(next);
    setCollapsedOverrides({});
  }

  function toggleCompletionBucket(bucket: CompletionBucket) {
    const next = selectedBucketSet.has(bucket)
      ? selectedBuckets.filter((b) => b !== bucket)
      : ALL_COMPLETION_BUCKETS.filter((b) => b === bucket || selectedBucketSet.has(b));
    applySelectedBuckets(next);
  }

  function resetAllFilters() {
    setSearch("");
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setFilterAssignee("");
    setFilterPriority("");
    setOnlyBlocked(false);
    setCollapsedOverrides({});
  }

  const activeAssigneeName = filterAssignee
    ? users.find((u) => u.id === filterAssignee)?.name
    : undefined;
  const activePriorityLabel = filterPriority
    ? PRIORITY_FILTER_OPTIONS.find((p) => p.value === filterPriority)?.label
    : undefined;

  function openQuickTaskModal(target: {
    moduleId: string | null;
    parentId: string | null;
    label: string;
  }) {
    setTaskAssigneeId(isMember ? currentUser.id : "");
    setQuickTaskTarget(target);
  }

  async function handleCreateMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (creatingMilestone) return;
    setCreatingMilestone(true);
    try {
      await projectsApi.createMilestone(project.id, {
        name: msName,
        startDate: msStart || null,
        dueDate: msDue || null,
      });
      setMsName("");
      setMsStart("");
      setMsDue("");
      setNewMilestoneOpen(false);
      onToast({ title: "里程碑已创建", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingMilestone(false);
    }
  }

  async function handleCreateModule(e: React.FormEvent) {
    e.preventDefault();
    if (creatingModule) return;
    setCreatingModule(true);
    try {
      await projectsApi.createModule(project.id, {
        name: modName,
        milestoneId: modMilestoneId || null,
        color: modColor,
      });
      setModName("");
      setNewModuleOpen(false);
      onToast({ title: "功能模块已创建", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingModule(false);
    }
  }

  async function handleQuickCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!quickTaskTarget || creatingTask) return;
    const hoursNum = Number(taskHours);
    if (!taskHours.trim() || !Number.isFinite(hoursNum) || hoursNum <= 0) {
      onToast({ title: "预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    setCreatingTask(true);
    try {
      await tasksApi.create({
        projectId: project.id,
        moduleId: quickTaskTarget.moduleId,
        parentId: quickTaskTarget.parentId,
        title: taskTitle,
        assigneeId: isMember ? currentUser.id : taskAssigneeId || null,
        roleTag: taskRoleTag || null,
        estimatedHours: hoursNum,
      });
      setTaskTitle("");
      setTaskRoleTag("");
      setTaskHours("16");
      setQuickTaskTarget(null);
      onToast({ title: "任务创建成功", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingTask(false);
    }
  }

  async function handleSplitSubtasks(e: React.FormEvent) {
    e.preventDefault();
    if (!splitTarget || splittingSubtasks) return;
    const validRows = splitRows.filter((r) => r.title.trim());
    if (validRows.length === 0) {
      onToast({ title: "请至少填写 1 条子任务", variant: "error" });
      return;
    }
    const parsedRows = validRows.map((r) => ({
      ...r,
      hoursNum: Number(r.estimatedHours),
    }));
    if (
      parsedRows.some(
        (r) => !r.estimatedHours.trim() || !Number.isFinite(r.hoursNum) || r.hoursNum <= 0
      )
    ) {
      onToast({ title: "每条子任务的预估工时都必须大于 0", variant: "error" });
      return;
    }
    setSplittingSubtasks(true);
    try {
      await tasksApi.split(splitTarget.id, {
        chainDependencies: true,
        subtasks: parsedRows.map((r) => ({
          title: `${splitTarget.title} · ${r.title.trim()}`,
          roleTag: r.roleTag,
          assigneeId: isMember ? currentUser.id : r.assigneeId || null,
          estimatedHours: r.hoursNum,
        })),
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
    } finally {
      setSplittingSubtasks(false);
    }
  }

  function isNodeCollapsed(key: string, isDone100: boolean): boolean {
    return collapsedOverrides[key] ?? (autoCollapseDone && isDone100);
  }

  function renderTaskRow(task: TaskItem, depth: number) {
    const allSubs = subtasksByParentId.get(task.id) ?? [];
    const subtasks = visibleSubtasksMap.get(task.id) ?? [];
    const hasSubs = allSubs.length > 0;
    const isParentDone = hasSubs && task.progress.total > 0 && task.progress.percent >= 100;
    const isCollapsed = hasSubs ? isNodeCollapsed(`task:${task.id}`, isParentDone) : false;
    const canEditParent = canRoleEditTask(currentUser.role, currentUser.id, task.assigneeId);

    return (
      <React.Fragment key={task.id}>
        <div
          className="group flex items-center gap-2 border-b border-hairline px-4 py-2 transition-colors duration-[var(--duration-fast)] hover:bg-hover"
          style={{ paddingLeft: `${depth * 24 + 16}px` }}
        >
          {hasSubs ? (
            <button
              type="button"
              onClick={() => toggle(`task:${task.id}`, isCollapsed)}
              className="rounded p-0.5 text-fg-muted hover:text-fg"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <span className="inline-block w-4 shrink-0 text-center text-fg-muted">
              {depth > 0 ? "└" : "•"}
            </span>
          )}

          <button
            type="button"
            onClick={() => onSelectTask(task.id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <Text as="span" variant="mono" tone="muted" className="shrink-0">
              {task.key}
            </Text>
            <Text as="span" variant="label" className="truncate">
              {task.title}
            </Text>
            <RoleTagBadge tag={task.roleTag} />
            {task.gitEventCount > 0 && (
              <Badge
                tone="neutral"
                size="xs"
                className="shrink-0 gap-1 font-mono-code text-fg-secondary"
              >
                <GitCommitHorizontal className="h-3 w-3 text-accent" />
                {task.gitEventCount}
              </Badge>
            )}
            {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
            {task.isOverdue && (
              <Badge tone="warning" size="xs">
                超期
              </Badge>
            )}
          </button>

          {/* Actions on hover or focus for parent tasks */}
          {canEditParent && !task.parentId && (
            <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100">
              <Button
                variant="secondary"
                size="xs"
                className="h-6 px-1.5 text-caption"
                onClick={() =>
                  openQuickTaskModal({
                    moduleId: task.moduleId,
                    parentId: task.id,
                    label: `${task.key} 子任务`,
                  })
                }
              >
                <Plus className="h-3 w-3" />
                <span>子任务</span>
              </Button>
              {!hasSubs && (
                <Button
                  variant="secondary"
                  size="xs"
                  className="h-6 border-hairline px-1.5 text-caption text-fg-secondary"
                  onClick={() => {
                    const defaultAssignee = isMember ? currentUser.id : "";
                    setSplitRows([
                      {
                        title: "后端接口实现",
                        roleTag: "后端",
                        assigneeId: defaultAssignee,
                        estimatedHours: "24",
                      },
                      {
                        title: "前端界面开发",
                        roleTag: "前端",
                        assigneeId: defaultAssignee,
                        estimatedHours: "24",
                      },
                      {
                        title: "端到端联调",
                        roleTag: "联调",
                        assigneeId: defaultAssignee,
                        estimatedHours: "12",
                      },
                      {
                        title: "回归与验收测试",
                        roleTag: "测试",
                        assigneeId: defaultAssignee,
                        estimatedHours: "12",
                      },
                    ]);
                    setSplitTarget(task);
                  }}
                >
                  <Sparkles className="h-3 w-3 text-accent" />
                  <span>一键拆角色</span>
                </Button>
              )}
            </div>
          )}

          {/* Progress pill for parent tasks */}
          {hasSubs && (
            <div className="flex w-24 shrink-0 items-center gap-1.5 tabular-nums">
              <ProgressBar percent={task.progress.percent} height="h-1" className="w-12" />
              <Text as="span" variant="mono" tone="secondary">
                {task.progress.completed}/{task.progress.total}
              </Text>
            </div>
          )}

          <div className="w-24 shrink-0">
            <StatusPill name={task.status.name} color={task.status.color} />
          </div>

          <div className="w-10 shrink-0 text-center">
            <PriorityBadge priority={task.priority} compact />
          </div>

          <Text as="div" variant="mono" tone="muted" className="hidden w-36 shrink-0 xl:block">
            {task.startDate && task.dueDate
              ? `${task.startDate.slice(5)} → ${task.dueDate.slice(5)}`
              : "未排期"}
          </Text>

          <div className="w-24 shrink-0">
            {task.assignee ? (
              <span className="flex items-center gap-1.5 text-caption text-fg-secondary">
                <Avatar name={task.assignee.name} color={task.assignee.avatarColor} src={task.assignee.avatarUrl} size="xs" />
                <span className="truncate">{task.assignee.name}</span>
              </span>
            ) : (
              <Text as="span" variant="caption" tone="muted">
                未指派
              </Text>
            )}
          </div>
        </div>

        {hasSubs && !isCollapsed && subtasks.map((sub) => renderTaskRow(sub, depth + 1))}
      </React.Fragment>
    );
  }

  const visibleMilestones = milestones
    .map((ms) => {
      const msMods = modules
        .filter((m) => m.milestoneId === ms.id)
        .map((mod) => {
          const modTasks = tasks.filter(
            (t) => t.moduleId === mod.id && !t.parentId && isTopTaskVisible(t)
          );
          return { mod, modTasks };
        })
        .filter(({ modTasks }) => !hasAnyFilter || modTasks.length > 0);
      return { ms, msMods };
    })
    .filter(({ msMods }) => !hasAnyFilter || msMods.length > 0);

  const visibleUnassignedModules = modules
    .filter((m) => !m.milestoneId)
    .map((mod) => {
      const modTasks = tasks.filter(
        (t) => t.moduleId === mod.id && !t.parentId && isTopTaskVisible(t)
      );
      return { mod, modTasks };
    })
    .filter(({ modTasks }) => !hasAnyFilter || modTasks.length > 0);

  const visibleUnassignedModuleTasks = tasks.filter(
    (t) => !t.moduleId && !t.parentId && isTopTaskVisible(t)
  );

  const matchedLeafCount = useMemo(() => {
    let total = 0;
    const countTop = (t: TaskItem) => {
      const allSubs = subtasksByParentId.get(t.id);
      if (allSubs && allSubs.length > 0) {
        total += (visibleSubtasksMap.get(t.id) ?? []).length;
      } else {
        total += 1;
      }
    };
    for (const { msMods } of visibleMilestones) {
      for (const { modTasks } of msMods) {
        for (const t of modTasks) countTop(t);
      }
    }
    for (const { modTasks } of visibleUnassignedModules) {
      for (const t of modTasks) countTop(t);
    }
    for (const t of visibleUnassignedModuleTasks) countTop(t);
    return total;
  }, [
    subtasksByParentId,
    visibleMilestones,
    visibleSubtasksMap,
    visibleUnassignedModuleTasks,
    visibleUnassignedModules,
  ]);

  const collapsibleTopKeys = useMemo(() => {
    const keys: { key: string; collapsed: boolean }[] = [];
    for (const { ms } of visibleMilestones) {
      const isDone = ms.progress.total > 0 && ms.progress.percent >= 100;
      keys.push({
        key: `ms:${ms.id}`,
        collapsed: collapsedOverrides[`ms:${ms.id}`] ?? (autoCollapseDone && isDone),
      });
    }
    for (const { mod } of visibleUnassignedModules) {
      const isDone = mod.progress.total > 0 && mod.progress.percent >= 100;
      keys.push({
        key: `mod:${mod.id}`,
        collapsed: collapsedOverrides[`mod:${mod.id}`] ?? (autoCollapseDone && isDone),
      });
    }
    return keys;
  }, [autoCollapseDone, collapsedOverrides, visibleMilestones, visibleUnassignedModules]);

  const isAllCollapsed =
    collapsibleTopKeys.length > 0 && collapsibleTopKeys.every((item) => item.collapsed);

  function handleToggleAllTree() {
    const next: Record<string, boolean> = {};
    if (isAllCollapsed) {
      for (const { ms, msMods } of visibleMilestones) {
        next[`ms:${ms.id}`] = false;
        for (const { mod, modTasks } of msMods) {
          next[`mod:${mod.id}`] = false;
          for (const t of modTasks) {
            if ((subtasksByParentId.get(t.id)?.length ?? 0) > 0) {
              next[`task:${t.id}`] = false;
            }
          }
        }
      }
      for (const { mod, modTasks } of visibleUnassignedModules) {
        next[`mod:${mod.id}`] = false;
        for (const t of modTasks) {
          if ((subtasksByParentId.get(t.id)?.length ?? 0) > 0) {
            next[`task:${t.id}`] = false;
          }
        }
      }
    } else {
      for (const { key } of collapsibleTopKeys) {
        next[key] = true;
      }
    }
    setCollapsedOverrides(next);
  }

  const isEmptyProject = milestones.length === 0 && modules.length === 0 && tasks.length === 0;
  const hasVisibleContent =
    visibleMilestones.length > 0 ||
    visibleUnassignedModules.length > 0 ||
    visibleUnassignedModuleTasks.length > 0;

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-6 px-6 py-8 md:px-8">
      <PageHeader
        title="WBS 层级拆解与进度汇总"
        description="里程碑 → 功能模块 → 父任务 / 子任务，所有进度自动按已完成叶子任务占比向上汇总。"
        actions={
          isAdmin && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setNewMilestoneOpen(true)}>
                <Flag className="h-3.5 w-3.5" />
                <span>新建里程碑</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setModMilestoneId(milestones[0]?.id ?? "");
                  setNewModuleOpen(true);
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>新建模块</span>
              </Button>
            </>
          )
        }
      />

      {/* Unified Filter & Expand/Collapse Bar */}
      {!isEmptyProject && (
        <div className="relative z-dropdown flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fg-muted" />
              <Input
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索任务标题或编号..."
                className="w-48 pl-8 pr-7"
              />
              {search && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-2 text-fg-muted transition-colors hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="relative flex items-center gap-1.5">
              <Button
                ref={filterTriggerRef}
                variant={activeFilterCount > 0 || filterOpen ? "subtle" : "secondary"}
                size="sm"
                aria-expanded={filterOpen}
                aria-haspopup="dialog"
                onClick={() => setFilterOpen((v) => !v)}
                className={cn(
                  activeFilterCount > 0
                    ? "border-accent-border bg-accent-soft text-accent hover:bg-accent-soft"
                    : filterOpen
                      ? "border-strong text-fg"
                      : "border-hairline text-fg-secondary"
                )}
              >
                <ListFilter className="h-3.5 w-3.5" />
                <span>筛选</span>
                {activeFilterCount > 0 && (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-pill bg-accent px-1 font-mono-code text-micro font-semibold text-fg-inverse">
                    {activeFilterCount}
                  </span>
                )}
              </Button>

              {filterOpen && (
                <div
                  ref={filterPanelRef}
                  role="dialog"
                  aria-label="WBS 筛选条件"
                  className="z-dropdown absolute left-0 top-full mt-2 w-[328px] max-w-[calc(100vw-3rem)] rounded-card border border-hairline bg-elevated shadow-ds-popover"
                >
                  <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5">
                    <Text as="span" variant="label" className="font-semibold">
                      筛选条件
                    </Text>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="inline-flex items-center gap-1 text-caption text-fg-muted transition-colors hover:text-fg"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>重置</span>
                      </button>
                    )}
                  </div>

                  {/* Section 1: Multi-select Completion State */}
                  <div className="space-y-2 px-4 py-3">
                    <div className="flex items-center justify-between">
                      <Text variant="caption" tone="secondary">
                        完成情况 ({selectedBucketSet.size}/{ALL_COMPLETION_BUCKETS.length})
                      </Text>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => applySelectedBuckets(["not_started", "in_progress"])}
                          className="text-caption text-fg-muted transition-colors hover:text-accent"
                        >
                          仅未完成
                        </button>
                        {isCompletionFiltered && (
                          <button
                            type="button"
                            onClick={() => applySelectedBuckets(ALL_COMPLETION_BUCKETS)}
                            className="text-caption text-accent transition-colors hover:text-accent-hover"
                          >
                            全选
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      {COMPLETION_BUCKET_OPTIONS.map((opt) => {
                        const checked = selectedBucketSet.has(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => toggleCompletionBucket(opt.value)}
                            className={cn(
                              "flex w-full items-center justify-between rounded-control px-2 py-1.5 text-left transition-colors duration-[var(--duration-fast)] hover:bg-hover/70",
                              checked ? "text-fg" : "text-fg-muted"
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  "h-2 w-2 shrink-0 rounded-pill transition-opacity",
                                  opt.dotClass,
                                  !checked && "opacity-35"
                                )}
                              />
                              <span className="truncate text-label">{opt.label}</span>
                              <span className="font-mono-code text-caption text-fg-muted">
                                {completionCounts[opt.value]}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "flex h-4 w-4 shrink-0 items-center justify-center rounded-pill border transition-colors",
                                checked
                                  ? "border-accent bg-accent text-fg-inverse"
                                  : "border-strong bg-transparent"
                              )}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Section 2: Member, Priority & Blocked */}
                  <div className="space-y-3 border-t border-hairline px-4 py-3.5">
                    <div className="space-y-1">
                      <Text variant="caption" tone="secondary">
                        成员
                      </Text>
                      <Select
                        size="sm"
                        aria-label="按成员筛选"
                        value={filterAssignee}
                        onChange={(e) => setFilterAssignee(e.target.value)}
                      >
                        <option value="">全部成员</option>
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Text variant="caption" tone="secondary">
                        优先级
                      </Text>
                      <div className="grid grid-cols-5 gap-1 rounded-control bg-subtle p-1">
                        {PRIORITY_FILTER_OPTIONS.map((opt) => {
                          const selected = filterPriority === opt.value;
                          return (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={() => setFilterPriority(opt.value)}
                              className={cn(
                                "rounded-control py-1 text-caption transition-colors duration-[var(--duration-fast)]",
                                selected
                                  ? "bg-surface font-medium text-fg shadow-ds-xs"
                                  : "text-fg-muted hover:text-fg"
                              )}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={onlyBlocked}
                      onClick={() => setOnlyBlocked((v) => !v)}
                      className="flex w-full items-center justify-between rounded-control px-1 py-1 text-left transition-colors hover:bg-hover/60"
                    >
                      <span className="inline-flex items-center gap-2 text-label text-fg">
                        <AlertOctagon
                          className={cn(
                            "h-3.5 w-3.5",
                            onlyBlocked ? "text-danger" : "text-fg-muted"
                          )}
                        />
                        <span>仅看阻塞任务</span>
                      </span>
                      <ToggleSwitch checked={onlyBlocked} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {activeFilterCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {isCompletionFiltered && (
                  <button
                    type="button"
                    onClick={() => applySelectedBuckets(ALL_COMPLETION_BUCKETS)}
                    className="inline-flex items-center gap-1 rounded-pill border border-hairline bg-subtle px-2.5 py-1 text-caption text-fg-secondary transition-colors hover:border-strong hover:text-fg"
                  >
                    <span>
                      状态:{" "}
                      {selectedBuckets.length === 0
                        ? "未选"
                        : selectedBuckets
                            .map(
                              (b) =>
                                COMPLETION_BUCKET_OPTIONS.find((o) => o.value === b)?.label ?? b
                            )
                            .join(" / ")}
                    </span>
                    <X className="h-3 w-3 text-fg-muted" />
                  </button>
                )}
                {activeAssigneeName && (
                  <button
                    type="button"
                    onClick={() => setFilterAssignee("")}
                    className="inline-flex items-center gap-1 rounded-pill border border-hairline bg-subtle px-2.5 py-1 text-caption text-fg-secondary transition-colors hover:border-strong hover:text-fg"
                  >
                    <span>成员: {activeAssigneeName}</span>
                    <X className="h-3 w-3 text-fg-muted" />
                  </button>
                )}
                {activePriorityLabel && (
                  <button
                    type="button"
                    onClick={() => setFilterPriority("")}
                    className="inline-flex items-center gap-1 rounded-pill border border-hairline bg-subtle px-2.5 py-1 text-caption text-fg-secondary transition-colors hover:border-strong hover:text-fg"
                  >
                    <span>优先级: {activePriorityLabel}</span>
                    <X className="h-3 w-3 text-fg-muted" />
                  </button>
                )}
                {onlyBlocked && (
                  <button
                    type="button"
                    onClick={() => setOnlyBlocked(false)}
                    className="inline-flex items-center gap-1 rounded-pill border border-danger-border bg-danger-soft px-2.5 py-1 text-caption text-danger transition-colors hover:opacity-85"
                  >
                    <span>仅看阻塞</span>
                    <X className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-1 text-caption text-fg-muted transition-colors hover:text-fg"
                >
                  重置
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Text as="span" variant="mono" tone="muted">
              {matchedLeafCount} 项执行任务
            </Text>
            {collapsibleTopKeys.length > 0 && (
              <Button
                variant="secondary"
                size="xs"
                onClick={handleToggleAllTree}
                className="border-hairline text-fg-secondary"
              >
                {isAllCollapsed ? (
                  <>
                    <ChevronsUpDown className="h-3.5 w-3.5" />
                    <span>全部展开</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                    <span>全部收起</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Tree Container */}
      {isEmptyProject ? (
        <EmptyState
          icon={<Flag className="h-4 w-4 text-fg-muted" />}
          title="当前项目尚无 WBS 拆解结构"
          description={
            isAdmin
              ? "先创建阶段里程碑或功能模块，再将需求拆解为可执行的父子任务。"
              : canWrite
                ? "管理员尚未创建里程碑或模块，你可以先直接创建一条未归属任务。"
                : "该项目暂无里程碑、模块或任务。"
          }
          action={
            isAdmin ? (
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setNewMilestoneOpen(true)}>
                  <Flag className="h-3.5 w-3.5" />
                  <span>新建里程碑</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setModMilestoneId("");
                    setNewModuleOpen(true);
                  }}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>新建模块</span>
                </Button>
              </div>
            ) : canWrite ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() =>
                  openQuickTaskModal({
                    moduleId: null,
                    parentId: null,
                    label: project.name,
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建任务</span>
              </Button>
            ) : undefined
          }
        />
      ) : !hasVisibleContent ? (
        <EmptyState
          title="当前筛选条件下暂无任务"
          description="可调整上方「筛选」条件或清空搜索词，恢复查看完整 WBS 结构。"
          action={
            <Button variant="secondary" size="sm" onClick={resetAllFilters}>
              重置筛选
            </Button>
          }
        />
      ) : (
      <Card className="overflow-hidden">
        {visibleMilestones.map(({ ms, msMods }) => {
          const isMsDone = ms.progress.total > 0 && ms.progress.percent >= 100;
          const msCollapsed = isNodeCollapsed(`ms:${ms.id}`, isMsDone);

          return (
            <div key={ms.id} className="border-b border-hairline last:border-b-0">
              {/* Milestone Row */}
              <div
                className={cn(
                  "flex items-center justify-between gap-3 px-4 py-2.5 transition-colors duration-[var(--duration-fast)]",
                  isMsDone
                    ? "bg-gradient-to-b from-success-soft via-success-soft/45 to-success-soft/20"
                    : "bg-sidebar"
                )}
              >
                <button
                  type="button"
                  aria-expanded={!msCollapsed}
                  onClick={() => toggle(`ms:${ms.id}`, msCollapsed)}
                  className="flex items-center gap-2 text-left"
                >
                  {msCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-fg-muted" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-fg-muted" />
                  )}
                  <Flag className={cn("h-3.5 w-3.5", isMsDone ? "text-success" : "text-fg-muted")} />
                  <Text as="span" variant="label" className="font-semibold">
                    {ms.name}
                  </Text>
                  {ms.dueDate && (
                    <Text as="span" variant="mono" tone="muted">
                      截止 {ms.dueDate}
                    </Text>
                  )}
                </button>

                <div className="flex items-center gap-3 tabular-nums">
                  <ProgressBar
                    percent={ms.progress.percent}
                    color={isMsDone ? "var(--status-success-solid)" : "var(--accent)"}
                    className="w-24"
                  />
                  <Text
                    as="span"
                    variant="mono"
                    tone={isMsDone ? "success" : "primary"}
                    className="w-24 text-right font-medium"
                  >
                    {ms.progress.percent}% ({ms.progress.completed}/{ms.progress.total})
                  </Text>
                </div>
              </div>

              {/* Modules inside Milestone */}
              {!msCollapsed &&
                msMods.map(({ mod, modTasks }) => {
                  const isModDone = mod.progress.total > 0 && mod.progress.percent >= 100;
                  const modCollapsed = isNodeCollapsed(`mod:${mod.id}`, isModDone);

                  return (
                    <div key={mod.id}>
                      <div
                        className={cn(
                          "flex items-center justify-between gap-3 border-t border-hairline px-4 py-2 pl-8 transition-colors duration-[var(--duration-fast)]",
                          isModDone ? "bg-success-soft/40" : "bg-subtle/45"
                        )}
                      >
                        <button
                          type="button"
                          aria-expanded={!modCollapsed}
                          onClick={() => toggle(`mod:${mod.id}`, modCollapsed)}
                          className="flex items-center gap-2 text-left"
                        >
                          {modCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                          )}
                          <span
                            className="h-2 w-2 rounded-pill"
                            style={{ backgroundColor: mod.color }}
                          />
                          <Text as="span" variant="label" className="font-semibold">
                            {mod.name}
                          </Text>
                        </button>

                        <div className="flex items-center gap-3">
                          {canWrite && (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-6 px-2"
                              onClick={() =>
                                openQuickTaskModal({
                                  moduleId: mod.id,
                                  parentId: null,
                                  label: `模块「${mod.name}」`,
                                })
                              }
                            >
                              <Plus className="h-3 w-3" />
                              <span>加任务</span>
                            </Button>
                          )}
                          <div className="flex items-center gap-2 tabular-nums">
                            <ProgressBar
                              percent={mod.progress.percent}
                              color={isModDone ? "var(--status-success-solid)" : undefined}
                              height="h-1"
                              className="w-20"
                            />
                            <Text
                              as="span"
                              variant="mono"
                              tone={isModDone ? "success" : "secondary"}
                              className="w-20 text-right"
                            >
                              {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                            </Text>
                          </div>
                        </div>
                      </div>

                      {!modCollapsed &&
                        (modTasks.length > 0 ? (
                          modTasks.map((t) => renderTaskRow(t, 1))
                        ) : (
                          <div className="border-t border-hairline py-3 pl-16 text-caption text-fg-muted">
                            该模块暂无任务
                          </div>
                        ))}
                    </div>
                  );
                })}
            </div>
          );
        })}

        {visibleUnassignedModules.map(({ mod, modTasks }) => {
          const isModDone = mod.progress.total > 0 && mod.progress.percent >= 100;
          const modCollapsed = isNodeCollapsed(`mod:${mod.id}`, isModDone);
          return (
            <div key={mod.id} className="border-t border-hairline">
              <div
                className={cn(
                  "flex items-center justify-between gap-3 px-4 py-2 transition-colors duration-[var(--duration-fast)]",
                  isModDone ? "bg-success-soft/40" : "bg-subtle/45"
                )}
              >
                <button
                  type="button"
                  aria-expanded={!modCollapsed}
                  onClick={() => toggle(`mod:${mod.id}`, modCollapsed)}
                  className="flex items-center gap-2 text-left"
                >
                  {modCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                  )}
                  <span
                    className="h-2 w-2 rounded-pill"
                    style={{ backgroundColor: mod.color }}
                  />
                  <Text as="span" variant="label" className="font-semibold">
                    未归属里程碑 · {mod.name}
                  </Text>
                </button>
                <div className="flex items-center gap-3">
                  {canWrite && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 px-2"
                      onClick={() =>
                        openQuickTaskModal({
                          moduleId: mod.id,
                          parentId: null,
                          label: `模块「${mod.name}」`,
                        })
                      }
                    >
                      <Plus className="h-3 w-3" />
                      <span>加任务</span>
                    </Button>
                  )}
                  <Text
                    as="span"
                    variant="mono"
                    tone={isModDone ? "success" : "secondary"}
                  >
                    {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                  </Text>
                </div>
              </div>
              {!modCollapsed &&
                (modTasks.length > 0 ? (
                  modTasks.map((t) => renderTaskRow(t, 0))
                ) : (
                  <div className="border-t border-hairline py-3 pl-10 text-caption text-fg-muted">
                    该模块暂无任务
                  </div>
                ))}
            </div>
          );
        })}

        {visibleUnassignedModuleTasks.length > 0 && (
          <div className="border-t border-hairline">
            <div className="flex items-center justify-between bg-subtle/45 px-4 py-2">
              <Text variant="label" className="font-semibold">
                未归属模块任务 ({visibleUnassignedModuleTasks.length})
              </Text>
            </div>
            {visibleUnassignedModuleTasks.map((t) => renderTaskRow(t, 0))}
          </div>
        )}
      </Card>
      )}

      {/* Modals */}
      <Modal
        open={newMilestoneOpen}
        onClose={() => {
          if (!creatingMilestone) setNewMilestoneOpen(false);
        }}
        title="新建阶段里程碑"
      >
        <form onSubmit={handleCreateMilestone} className="space-y-3.5">
          <Field label="里程碑名称" required>
            <Input
              required
              value={msName}
              onChange={(e) => setMsName(e.target.value)}
              placeholder="例如：M4 · 国际化与高可用升级"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="开始日期">
              <Input
                type="date"
                value={msStart}
                onChange={(e) => setMsStart(e.target.value)}
                className="font-mono-code"
              />
            </Field>
            <Field label="目标截止日期">
              <Input
                type="date"
                value={msDue}
                onChange={(e) => setMsDue(e.target.value)}
                className="font-mono-code"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingMilestone}
              onClick={() => setNewMilestoneOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingMilestone}>
              创建
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={newModuleOpen}
        onClose={() => {
          if (!creatingModule) setNewModuleOpen(false);
        }}
        title="新建功能模块"
      >
        <form onSubmit={handleCreateModule} className="space-y-3.5">
          <Field label="模块名称" required>
            <Input
              required
              value={modName}
              onChange={(e) => setModName(e.target.value)}
              placeholder="例如：开放 MCP 集成网关"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="所属里程碑">
              <Select
                value={modMilestoneId}
                onChange={(e) => setModMilestoneId(e.target.value)}
              >
                <option value="">暂不归属</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="标识色">
              <input
                type="color"
                value={modColor}
                onChange={(e) => setModColor(e.target.value)}
                className="h-9 w-full cursor-pointer rounded-control border border-strong bg-surface p-1"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingModule}
              onClick={() => setNewModuleOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingModule}>
              创建
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(quickTaskTarget)}
        onClose={() => {
          if (!creatingTask) setQuickTaskTarget(null);
        }}
        title={`新建任务 · ${quickTaskTarget?.label ?? ""}`}
      >
        <form onSubmit={handleQuickCreateTask} className="space-y-3.5">
          <Field label="任务标题" required>
            <Input
              required
              autoFocus
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="输入具体的开发或交付任务..."
            />
          </Field>
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="负责人">
              <Select
                value={isMember ? currentUser.id : taskAssigneeId}
                disabled={isMember}
                onChange={(e) => setTaskAssigneeId(e.target.value)}
              >
                {!isMember && <option value="">未指派</option>}
                {!hasCurrentUserInList && isMember && (
                  <option value={currentUser.id}>{currentUser.name}</option>
                )}
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="角色标签">
              <Input
                value={taskRoleTag}
                onChange={(e) => setTaskRoleTag(e.target.value)}
                placeholder="后端/前端/测试"
              />
            </Field>
            <Field label="预估工时(h)" required>
              <Input
                required
                type="number"
                min="0.5"
                max="10000"
                step="0.5"
                value={taskHours}
                onChange={(e) => setTaskHours(e.target.value)}
                className="font-mono-code"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingTask}
              onClick={() => setQuickTaskTarget(null)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingTask}>
              创建任务
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(splitTarget)}
        onClose={() => {
          if (!splittingSubtasks) setSplitTarget(null);
        }}
        title={`一键按角色拆分子任务 · ${splitTarget?.key ?? ""}`}
        subtitle="将自动生成各角色子任务并按顺序串联前后置依赖（后端 → 前端 → 联调 → 测试）"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSplitSubtasks} className="space-y-3">
          <div className="space-y-2">
            {splitRows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-12 items-center gap-2 rounded-control border border-hairline bg-sidebar p-2"
              >
                <div className="col-span-2">
                  <Input
                    size="sm"
                    value={row.roleTag}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, roleTag: e.target.value } : r))
                      )
                    }
                  />
                </div>
                <div className="col-span-5">
                  <Input
                    size="sm"
                    value={row.title}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                      )
                    }
                  />
                </div>
                <div className="col-span-3">
                  <Select
                    size="sm"
                    value={isMember ? currentUser.id : row.assigneeId}
                    disabled={isMember}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, assigneeId: e.target.value } : r))
                      )
                    }
                  >
                    {!isMember && <option value="">未指派</option>}
                    {!hasCurrentUserInList && isMember && (
                      <option value={currentUser.id}>{currentUser.name}</option>
                    )}
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    size="sm"
                    required
                    type="number"
                    min="0.5"
                    max="10000"
                    step="0.5"
                    value={row.estimatedHours}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, estimatedHours: e.target.value } : r
                        )
                      )
                    }
                    className="font-mono-code"
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-hairline pt-3.5">
            <span className="inline-flex items-center gap-1.5 text-caption text-fg-muted">
              <GitFork className="h-3.5 w-3.5 text-accent" />
              自动按序建立 FS 甘特依赖链
            </span>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                disabled={splittingSubtasks}
                onClick={() => setSplitTarget(null)}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" loading={splittingSubtasks}>
                确认一键拆分
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </FadeIn>
  );
}
