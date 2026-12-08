"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  HelpCircle,
  Layers,
  ListFilter,
  ListTree,
  Maximize2,
  RotateCcw,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  IconButton,
  SegmentedControl,
  Text,
  registerOverlay,
} from "@/design-system";
import { reportsApi, tasksApi } from "@/client/api";
import {
  addDays,
  canRoleEditTask,
  cn,
  diffDays,
  formatIsoDate,
  startOfUtcDay,
  todayLocalAsUtcDate,
} from "@/shared/utils";
import {
  ProjectWorkspaceData,
  TaskItem,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";

type ZoomMode = "day" | "week" | "month";
export type GanttGroupMode = "module" | "assignee";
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

function getTaskCompletionBucket(task: TaskItem): CompletionBucket {
  if (task.status.category === "DONE") return "done";
  if (task.status.category === "IN_PROGRESS" || task.status.category === "REVIEW") {
    return "in_progress";
  }
  return "not_started";
}

export interface GanttNavTarget {
  groupBy: GanttGroupMode;
  focusAssigneeId?: string;
  focusTaskId?: string;
  nonce: number;
}

const MIN_DAY_WIDTH = 4;
const MAX_DAY_WIDTH = 160;
const ZOOM_STOPS = [4, 6, 8, 10, 14, 20, 28, 36, 48, 64, 88, 120, 160] as const;
const ZOOM_PRESETS: Record<ZoomMode, number> = {
  day: 36,
  week: 20,
  month: 10,
};
const WEEKDAY_ZH = ["日", "一", "二", "三", "四", "五", "六"] as const;

function clampDayWidth(value: number): number {
  const clamped = Math.max(MIN_DAY_WIDTH, Math.min(MAX_DAY_WIDTH, value));
  return Math.round(clamped * 100) / 100;
}

const LEFT_COL_W = 312;
const ROW_HEIGHT = 44;
const HEADER_HEIGHT = 52;
const UNASSIGNED_KEY = "__unassigned__";

interface DragState {
  taskId: string;
  key: string;
  title: string;
  mode: "move" | "resize-end" | "resize-start";
  startX: number;
  startY: number;
  origStart: string;
  origDue: string;
  fromAssigneeKey: string;
  targetAssigneeKey: string;
  overAssigneeHeader: boolean;
  deltaDays: number;
}

type FlatRow =
  | {
      kind: "module";
      rowKey: string;
      id: string;
      name: string;
      color: string;
      percent: number;
      taskCount: number;
      completedCount: number;
      collapsed: boolean;
      summaryStart: string | null;
      summaryDue: string | null;
    }
  | {
      kind: "assignee";
      rowKey: string;
      assigneeKey: string;
      userId: string | null;
      name: string;
      title: string;
      avatarColor: string;
      avatarUrl?: string | null;
      dailyCapacityHours: number | null;
      taskCount: number;
      activeCount: number;
      totalEstimatedHours: number;
      overloadedDays: number;
      collapsed: boolean;
      miniSpans: { taskId: string; key: string; start: string; due: string; isBlocked: boolean; isDone: boolean }[];
    }
  | {
      kind: "task";
      rowKey: string;
      task: TaskItem;
      assigneeKey: string;
      isSubtask: boolean;
      hasSubtasks: boolean;
      parentCollapsed: boolean;
      parentTask: TaskItem | null;
      moduleName: string | null;
      moduleColor: string | null;
    };

export function GanttView({
  workspace,
  currentUser,
  users,
  navTarget,
  onSelectTask,
  onOpenWorkloadForMember,
  onRefresh,
  onToast,
}: {
  workspace: ProjectWorkspaceData;
  currentUser: UserSummary;
  users: UserSummary[];
  navTarget?: GanttNavTarget | null;
  onSelectTask: (id: string) => void;
  onOpenWorkloadForMember?: (userId: string, startDate?: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const { project, modules, tasks, dependencies } = workspace;
  const isAdmin = currentUser.role === "ADMIN";

  const [groupBy, setGroupBy] = useState<GanttGroupMode>(() => navTarget?.groupBy ?? "module");
  const [dayWidth, setDayWidth] = useState<number>(ZOOM_PRESETS.day);
  const dayWidthRef = useRef<number>(dayWidth);
  dayWidthRef.current = dayWidth;
  const pendingZoomScrollRef = useRef<{ anchorDayOffset: number; anchorX: number } | null>(null);
  const [selectedBuckets, setSelectedBuckets] = useState<CompletionBucket[]>(
    () => ALL_COMPLETION_BUCKETS
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const filterPanelRef = useRef<HTMLDivElement | null>(null);
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pendingPatch, setPendingPatch] = useState<
    Record<string, { start: string; due: string; assigneeId?: string | null; seq: number }>
  >({});

  // User manual expand/collapse overrides; 100%-completed modules, parent tasks, and assignees default to collapsed
  const [moduleCollapseOverrides, setModuleCollapseOverrides] = useState<Record<string, boolean>>(
    {}
  );
  const [parentCollapseOverrides, setParentCollapseOverrides] = useState<Record<string, boolean>>(
    {}
  );
  const [assigneeCollapseOverrides, setAssigneeCollapseOverrides] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setFilterOpen(false);
    setModuleCollapseOverrides({});
    setParentCollapseOverrides({});
    setAssigneeCollapseOverrides({});
  }, [project.id]);

  useEffect(() => {
    if (!filterOpen) return;
    const releaseOverlay = registerOverlay({
      id: "gantt-completion-filter",
      onEscape: () => setFilterOpen(false),
      lockScroll: false,
    });
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (filterTriggerRef.current?.contains(target) || filterPanelRef.current?.contains(target)) {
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

  // Cross-view highlight & scroll target
  const [highlightedRowKey, setHighlightedRowKey] = useState<string | null>(null);
  const pendingScrollRowKeyRef = useRef<{ rowKey: string; focusDate?: string | null } | null>(null);
  const lastHandledNonceRef = useRef<number | null>(null);

  // Live cross-project overload counts (loaded silently when viewing By-Assignee mode)
  const [overloadByUserId, setOverloadByUserId] = useState<Record<string, number>>({});

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasAutoScrolledProject = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floatingPillRef = useRef<HTMLDivElement | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const patchSeqRef = useRef(0);

  const setFloatingPillNode = useCallback((el: HTMLDivElement | null) => {
    floatingPillRef.current = el;
    if (el) {
      const { x, y } = lastPointerPosRef.current;
      el.style.transform = `translate3d(${x + 14}px, ${y - 22}px, 0)`;
    }
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Fetch true cross-project overload summary when in By-Assignee mode so badges stay consistent with WorkloadView
  useEffect(() => {
    if (groupBy !== "assignee") return;
    const controller = new AbortController();
    reportsApi
      .getWorkload(
        {
          startDate: formatIsoDate(addDays(todayLocalAsUtcDate(), -2)),
          days: 21,
        },
        { signal: controller.signal }
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const map: Record<string, number> = {};
        for (const r of res.rows) {
          map[r.user.id] = r.overloadedDays;
        }
        setOverloadByUserId(map);
      })
      .catch(() => {
        // Non-blocking enrichment; ignore abort & transient failures
      });
    return () => {
      controller.abort();
    };
  }, [groupBy, tasks]);

  const flashRowHighlight = useCallback((rowKey: string) => {
    setHighlightedRowKey(rowKey);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedRowKey((prev) => (prev === rowKey ? null : prev));
    }, 2600);
  }, []);

  const applyDayWidth = useCallback((nextWidth: number, anchorClientX?: number) => {
    const target = clampDayWidth(nextWidth);
    const prevWidth = dayWidthRef.current;
    if (Math.abs(target - prevWidth) < 0.05) return;

    const el = scrollRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const timelineViewW = Math.max(120, rect.width - LEFT_COL_W);
      const anchorX =
        anchorClientX !== undefined
          ? Math.max(0, Math.min(timelineViewW, anchorClientX - rect.left - LEFT_COL_W))
          : timelineViewW / 2;
      const anchorDayOffset = (el.scrollLeft + anchorX) / prevWidth;
      pendingZoomScrollRef.current = { anchorDayOffset, anchorX };
    }
    setDayWidth(target);
  }, []);

  // Compensate scrollLeft synchronously before paint so the anchored date never jumps during zoom
  useLayoutEffect(() => {
    const req = pendingZoomScrollRef.current;
    const el = scrollRef.current;
    if (!req || !el) return;
    pendingZoomScrollRef.current = null;
    el.scrollLeft = Math.max(0, req.anchorDayOffset * dayWidth - req.anchorX);
  }, [dayWidth]);

  const taskById = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of tasks) map.set(t.id, t);
    return map;
  }, [tasks]);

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

  const moduleById = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const m of modules) map.set(m.id, { name: m.name, color: m.color });
    return map;
  }, [modules]);

  const userNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    map.set(UNASSIGNED_KEY, "未指派");
    for (const u of users) map.set(u.id, u.name);
    for (const t of tasks) {
      if (t.assignee) map.set(t.assignee.id, t.assignee.name);
    }
    return map;
  }, [users, tasks]);

  // Apply external navigation target (e.g. jump from WorkloadView -> Gantt By-Assignee focused on a member)
  useEffect(() => {
    if (!navTarget || lastHandledNonceRef.current === navTarget.nonce) return;
    lastHandledNonceRef.current = navTarget.nonce;
    setGroupBy(navTarget.groupBy);
    if (navTarget.groupBy === "assignee" && navTarget.focusAssigneeId) {
      const targetKey = navTarget.focusAssigneeId;
      setSelectedBuckets(ALL_COMPLETION_BUCKETS);
      setAssigneeCollapseOverrides((prev) =>
        prev[targetKey] === false ? prev : { ...prev, [targetKey]: false }
      );
      const rk = `a:${targetKey}`;
      pendingScrollRowKeyRef.current = { rowKey: rk };
      flashRowHighlight(rk);
    } else if (navTarget.groupBy === "module" && navTarget.focusTaskId) {
      const t = taskById.get(navTarget.focusTaskId);
      if (t) {
        setSelectedBuckets(ALL_COMPLETION_BUCKETS);
        const modKey = t.moduleId ?? "unassigned";
        setModuleCollapseOverrides((prev) =>
          prev[modKey] === false ? prev : { ...prev, [modKey]: false }
        );
        if (t.parentId) {
          const parentId = t.parentId;
          setParentCollapseOverrides((prev) =>
            prev[parentId] === false ? prev : { ...prev, [parentId]: false }
          );
        }
        const rk = `t:${t.id}`;
        pendingScrollRowKeyRef.current = { rowKey: rk, focusDate: t.startDate ?? t.dueDate };
        flashRowHighlight(rk);
      }
    }
  }, [navTarget, taskById, flashRowHighlight]);

  const isDragging = dragState !== null;

  const selectedBucketSet = useMemo(() => new Set(selectedBuckets), [selectedBuckets]);
  const isCompletionFiltered = selectedBucketSet.size < ALL_COMPLETION_BUCKETS.length;
  const isDoneOnlyFilter = selectedBucketSet.size === 1 && selectedBucketSet.has("done");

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

  function applySelectedBuckets(next: CompletionBucket[]) {
    setSelectedBuckets(next);
    setModuleCollapseOverrides({});
    setParentCollapseOverrides({});
    setAssigneeCollapseOverrides({});
  }

  function toggleCompletionBucket(bucket: CompletionBucket) {
    const next = selectedBucketSet.has(bucket)
      ? selectedBuckets.filter((b) => b !== bucket)
      : ALL_COMPLETION_BUCKETS.filter((b) => b === bucket || selectedBucketSet.has(b));
    applySelectedBuckets(next);
  }

  // Compute ordered flat rows for either By-Module (WBS) or By-Assignee (Leaf execution tasks)
  const { rows, allCollapsibleKeys, isAllCollapsed } = useMemo(() => {
    const out: FlatRow[] = [];
    const collapsible: { key: string; collapsed: boolean }[] = [];
    const autoCollapseDone = !isDoneOnlyFilter;
    const matchesBucket = (t: TaskItem) => selectedBucketSet.has(getTaskCompletionBucket(t));

    const effectiveAssigneeId = (t: TaskItem): string | null => {
      const p = pendingPatch[t.id];
      if (p && p.assigneeId !== undefined) return p.assigneeId;
      return t.assigneeId ?? null;
    };

    if (groupBy === "module") {
      const seenTaskIds = new Set<string>();
      const topTasksByModuleId = new Map<string, TaskItem[]>();
      for (const t of tasks) {
        if (t.moduleId && !t.parentId) {
          const list = topTasksByModuleId.get(t.moduleId);
          if (list) list.push(t);
          else topTasksByModuleId.set(t.moduleId, [t]);
        }
      }

      const appendModuleGroup = (
        modId: string,
        modName: string,
        modColor: string,
        modPercent: number,
        topTasks: TaskItem[]
      ) => {
        // Mark all module tasks as seen first so filtered-out items don't leak into leftovers
        const groupAllTasks: TaskItem[] = [];
        const visibleTopEntries: { task: TaskItem; subs: TaskItem[]; hasAnySubs: boolean }[] = [];
        for (const t of topTasks) {
          seenTaskIds.add(t.id);
          groupAllTasks.push(t);
          const allSubs = subtasksByParentId.get(t.id) ?? [];
          for (const s of allSubs) {
            seenTaskIds.add(s.id);
            groupAllTasks.push(s);
          }
          if (allSubs.length > 0) {
            const matchedSubs = allSubs.filter(matchesBucket);
            if (matchedSubs.length > 0) {
              visibleTopEntries.push({ task: t, subs: matchedSubs, hasAnySubs: true });
            }
          } else if (matchesBucket(t)) {
            visibleTopEntries.push({ task: t, subs: [], hasAnySubs: false });
          }
        }

        if (isCompletionFiltered && visibleTopEntries.length === 0) {
          return;
        }

        let minS: string | null = null;
        let maxD: string | null = null;
        let leafTotal = 0;
        let leafDone = 0;
        for (const gt of groupAllTasks) {
          if (gt.subtaskCount === 0) {
            leafTotal += 1;
            if (gt.status.category === "DONE") leafDone += 1;
          }
          const s = pendingPatch[gt.id]?.start ?? gt.startDate ?? gt.dueDate;
          const d = pendingPatch[gt.id]?.due ?? gt.dueDate ?? gt.startDate;
          if (s && (!minS || s < minS)) minS = s;
          if (d && (!maxD || d > maxD)) maxD = d;
        }

        const isModDone = leafTotal > 0 && modPercent >= 100;
        const isModCollapsed = moduleCollapseOverrides[modId] ?? (autoCollapseDone && isModDone);
        collapsible.push({ key: `m:${modId}`, collapsed: isModCollapsed });
        out.push({
          kind: "module",
          rowKey: `m:${modId}`,
          id: modId,
          name: modName,
          color: modColor,
          percent: modPercent,
          taskCount: leafTotal,
          completedCount: leafDone,
          collapsed: isModCollapsed,
          summaryStart: minS,
          summaryDue: maxD,
        });

        if (isModCollapsed) return;

        for (const { task: t, subs, hasAnySubs } of visibleTopEntries) {
          const isParentDone = t.progress.total > 0 && t.progress.percent >= 100;
          const isParentCollapsed =
            hasAnySubs && (parentCollapseOverrides[t.id] ?? (autoCollapseDone && isParentDone));
          if (hasAnySubs) {
            collapsible.push({ key: `p:${t.id}`, collapsed: isParentCollapsed });
          }

          out.push({
            kind: "task",
            rowKey: `t:${t.id}`,
            task: t,
            assigneeKey: effectiveAssigneeId(t) ?? UNASSIGNED_KEY,
            isSubtask: false,
            hasSubtasks: hasAnySubs,
            parentCollapsed: isParentCollapsed,
            parentTask: null,
            moduleName: modName,
            moduleColor: modColor,
          });

          if (!isParentCollapsed) {
            for (const s of subs) {
              out.push({
                kind: "task",
                rowKey: `t:${s.id}`,
                task: s,
                assigneeKey: effectiveAssigneeId(s) ?? UNASSIGNED_KEY,
                isSubtask: true,
                hasSubtasks: false,
                parentCollapsed: false,
                parentTask: t,
                moduleName: modName,
                moduleColor: modColor,
              });
            }
          }
        }
      };

      for (const mod of modules) {
        const topTasks = topTasksByModuleId.get(mod.id) ?? [];
        appendModuleGroup(mod.id, mod.name, mod.color, mod.progress.percent, topTasks);
      }

      const leftovers = tasks.filter((t) => !seenTaskIds.has(t.id));
      if (leftovers.length > 0) {
        const topLeftovers = leftovers.filter((t) => !t.parentId || !taskById.has(t.parentId));
        const leafLeftovers = leftovers.filter((t) => t.subtaskCount === 0);
        const doneLeftovers = leafLeftovers.filter((t) => t.status.category === "DONE").length;
        const pct =
          leafLeftovers.length > 0 ? Math.round((doneLeftovers / leafLeftovers.length) * 100) : 0;
        appendModuleGroup("unassigned", "未归属模块", "#64748b", pct, topLeftovers);
      }

      const allCol =
        collapsible.length > 0 && collapsible.every((item) => item.collapsed);

      return {
        rows: out,
        allCollapsibleKeys: collapsible.map((item) => item.key),
        isAllCollapsed: allCol,
      };
    }

    // By-Assignee mode: ONLY actual executable leaf tasks (no parent containers!), with parent breadcrumbs
    const leafTasks = tasks.filter((t) => t.subtaskCount === 0 && matchesBucket(t));
    const tasksByAssignee = new Map<string, TaskItem[]>();
    const memberInfoMap = new Map<
      string,
      { userId: string | null; name: string; title: string; avatarColor: string; avatarUrl?: string | null; capacity: number | null }
    >();

    for (const u of users) {
      memberInfoMap.set(u.id, {
        userId: u.id,
        name: u.name,
        title: u.title,
        avatarColor: u.avatarColor,
        avatarUrl: u.avatarUrl ?? null,
        capacity: u.dailyCapacityHours,
      });
    }

    for (const t of leafTasks) {
      const aId = effectiveAssigneeId(t);
      const key = aId ?? UNASSIGNED_KEY;
      const list = tasksByAssignee.get(key) ?? [];
      list.push(t);
      tasksByAssignee.set(key, list);

      if (aId && !memberInfoMap.has(aId) && t.assignee) {
        memberInfoMap.set(aId, {
          userId: aId,
          name: t.assignee.name,
          title: t.assignee.title ?? "团队成员",
          avatarColor: t.assignee.avatarColor,
          avatarUrl: t.assignee.avatarUrl ?? null,
          capacity: null,
        });
      }
    }

    // Sort members: members with tasks in this project first, then active team members as reassignment drop targets
    const memberKeys = Array.from(memberInfoMap.keys()).sort((a, b) => {
      const countA = tasksByAssignee.get(a)?.length ?? 0;
      const countB = tasksByAssignee.get(b)?.length ?? 0;
      if ((countA > 0) !== (countB > 0)) return countA > 0 ? -1 : 1;
      return 0;
    });

    const unassignedList = tasksByAssignee.get(UNASSIGNED_KEY) ?? [];
    if (unassignedList.length > 0 || (isDragging && isAdmin)) {
      memberInfoMap.set(UNASSIGNED_KEY, {
        userId: null,
        name: "未指派",
        title: "待分配任务池",
        avatarColor: "#64748b",
        capacity: null,
      });
      memberKeys.push(UNASSIGNED_KEY);
    }

    for (const key of memberKeys) {
      const info = memberInfoMap.get(key)!;
      const memberTasks = (tasksByAssignee.get(key) ?? []).slice().sort((a, b) => {
        const aDone = a.status.category === "DONE" ? 1 : 0;
        const bDone = b.status.category === "DONE" ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const aStart = a.startDate ?? a.dueDate ?? "9999-12-31";
        const bStart = b.startDate ?? b.dueDate ?? "9999-12-31";
        return aStart.localeCompare(bStart);
      });

      if (isCompletionFiltered && memberTasks.length === 0 && !(isDragging && isAdmin)) {
        continue;
      }

      const activeTasks = memberTasks.filter((t) => t.status.category !== "DONE");
      const totalHours = Math.round(
        activeTasks.reduce((acc, t) => acc + t.estimatedHours, 0) * 10
      ) / 10;

      const miniSpans: {
        taskId: string;
        key: string;
        start: string;
        due: string;
        isBlocked: boolean;
        isDone: boolean;
      }[] = [];
      for (const mt of memberTasks) {
        const s = pendingPatch[mt.id]?.start ?? mt.startDate ?? mt.dueDate;
        const d = pendingPatch[mt.id]?.due ?? mt.dueDate ?? mt.startDate;
        if (s && d) {
          miniSpans.push({
            taskId: mt.id,
            key: mt.key,
            start: s,
            due: d,
            isBlocked: mt.isBlocked,
            isDone: mt.status.category === "DONE",
          });
        }
      }

      const isAssigneeDone = memberTasks.length > 0 && activeTasks.length === 0;
      const isCollapsed = assigneeCollapseOverrides[key] ?? (autoCollapseDone && isAssigneeDone);
      collapsible.push({ key: `a:${key}`, collapsed: isCollapsed });
      out.push({
        kind: "assignee",
        rowKey: `a:${key}`,
        assigneeKey: key,
        userId: info.userId,
        name: info.name,
        title: info.title,
        avatarColor: info.avatarColor,
        avatarUrl: info.avatarUrl ?? null,
        dailyCapacityHours: info.capacity,
        taskCount: memberTasks.length,
        activeCount: activeTasks.length,
        totalEstimatedHours: totalHours,
        overloadedDays: info.userId ? (overloadByUserId[info.userId] ?? 0) : 0,
        collapsed: isCollapsed,
        miniSpans,
      });

      if (!isCollapsed) {
        for (const t of memberTasks) {
          const parentTask = t.parentId ? (taskById.get(t.parentId) ?? null) : null;
          const mod = t.moduleId ? (moduleById.get(t.moduleId) ?? null) : null;
          out.push({
            kind: "task",
            rowKey: `t:${t.id}`,
            task: t,
            assigneeKey: key,
            isSubtask: Boolean(parentTask),
            hasSubtasks: false,
            parentCollapsed: false,
            parentTask,
            moduleName: mod?.name ?? null,
            moduleColor: mod?.color ?? null,
          });
        }
      }
    }

    const allCol =
      collapsible.length > 0 && collapsible.every((item) => item.collapsed);

    return {
      rows: out,
      allCollapsibleKeys: collapsible.map((item) => item.key),
      isAllCollapsed: allCol,
    };
  }, [
    groupBy,
    selectedBucketSet,
    isCompletionFiltered,
    isDoneOnlyFilter,
    modules,
    tasks,
    users,
    taskById,
    subtasksByParentId,
    moduleById,
    moduleCollapseOverrides,
    parentCollapseOverrides,
    assigneeCollapseOverrides,
    overloadByUserId,
    pendingPatch,
    isDragging,
    isAdmin,
  ]);

  // Compute timeline date bounds + clean merged month spans
  const { timelineStart, days, monthSpans, todayIndex } = useMemo(() => {
    const today = todayLocalAsUtcDate();
    let minD = addDays(today, -14);
    let maxD = addDays(today, 48);

    for (const t of tasks) {
      const pending = pendingPatch[t.id];
      const effStart = pending?.start ?? t.startDate;
      const effDue = pending?.due ?? t.dueDate;
      if (effStart) {
        const s = startOfUtcDay(effStart);
        if (s < minD) minD = s;
      }
      if (effDue) {
        const e = startOfUtcDay(effDue);
        if (e > maxD) maxD = e;
      }
    }
    const paddedStart = addDays(minD, -4);
    const paddedEnd = addDays(maxD, 12);
    const count = Math.max(30, diffDays(paddedStart, paddedEnd) + 1);
    const list: { iso: string; date: Date; isWeekend: boolean }[] = [];
    const spans: {
      key: string;
      label: string;
      shortLabel: string;
      compactLabel: string;
      dayCount: number;
    }[] = [];

    for (let i = 0; i < count; i++) {
      const d = addDays(paddedStart, i);
      const dow = d.getUTCDay();
      list.push({
        iso: formatIsoDate(d),
        date: d,
        isWeekend: dow === 0 || dow === 6,
      });

      const mKey = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
      const lastSpan = spans[spans.length - 1];
      if (lastSpan && lastSpan.key === mKey) {
        lastSpan.dayCount += 1;
      } else {
        spans.push({
          key: mKey,
          label: `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月`,
          shortLabel: `${d.getUTCMonth() + 1}月`,
          compactLabel: String(d.getUTCMonth() + 1),
          dayCount: 1,
        });
      }
    }

    return {
      timelineStart: paddedStart,
      days: list,
      monthSpans: spans,
      todayIndex: diffDays(paddedStart, today),
    };
  }, [tasks, pendingPatch]);

  const totalWidth = days.length * dayWidth;
  const totalBodyHeight = Math.max(ROW_HEIGHT, rows.length * ROW_HEIGHT);

  const scrollToToday = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      if (!scrollRef.current) return;
      scrollRef.current.scrollTo({
        left: Math.max(0, todayIndex * dayWidth - 220),
        behavior,
      });
    },
    [todayIndex, dayWidth]
  );

  // Auto-center Today on first render and when switching projects
  useEffect(() => {
    if (hasAutoScrolledProject.current !== project.id && scrollRef.current) {
      hasAutoScrolledProject.current = project.id;
      scrollToToday("auto");
    }
  }, [project.id, scrollToToday]);

  // Execute deferred scroll when switching views to focus a parent task or member group
  useEffect(() => {
    const req = pendingScrollRowKeyRef.current;
    if (!req || !scrollRef.current) return;
    const idx = rows.findIndex((r) => r.rowKey === req.rowKey);
    if (idx === -1) return;

    pendingScrollRowKeyRef.current = null;
    const targetTop = Math.max(0, idx * ROW_HEIGHT - 88);
    const nextScroll: ScrollToOptions = { top: targetTop, behavior: "smooth" };
    if (req.focusDate) {
      const offsetDays = diffDays(timelineStart, req.focusDate);
      nextScroll.left = Math.max(0, offsetDays * dayWidth - 180);
    }
    scrollRef.current.scrollTo(nextScroll);
  }, [rows, timelineStart, dayWidth]);

  // Jump from a leaf subtask in By-Assignee mode back to its parent in By-Module (WBS) view
  function jumpToParentInWbs(parentTask: TaskItem) {
    const modKey = parentTask.moduleId ?? "unassigned";
    setModuleCollapseOverrides((prev) =>
      prev[modKey] === false ? prev : { ...prev, [modKey]: false }
    );
    setParentCollapseOverrides((prev) =>
      prev[parentTask.id] === false ? prev : { ...prev, [parentTask.id]: false }
    );
    const rk = `t:${parentTask.id}`;
    pendingScrollRowKeyRef.current = {
      rowKey: rk,
      focusDate: parentTask.startDate ?? parentTask.dueDate,
    };
    setGroupBy("module");
    flashRowHighlight(rk);
  }

  function toggleModuleCollapse(modId: string, currentCollapsed: boolean) {
    setModuleCollapseOverrides((prev) => ({ ...prev, [modId]: !currentCollapsed }));
  }

  function toggleParentCollapse(parentId: string, currentCollapsed: boolean) {
    setParentCollapseOverrides((prev) => ({ ...prev, [parentId]: !currentCollapsed }));
  }

  function toggleAssigneeCollapse(assigneeKey: string, currentCollapsed: boolean) {
    setAssigneeCollapseOverrides((prev) => ({ ...prev, [assigneeKey]: !currentCollapsed }));
  }

  function toggleAllCollapse() {
    if (groupBy === "module") {
      const modIds = allCollapsibleKeys
        .filter((k) => k.startsWith("m:"))
        .map((k) => k.slice(2));
      if (isAllCollapsed) {
        const nextMods: Record<string, boolean> = {};
        for (const id of modIds) nextMods[id] = false;
        const nextParents: Record<string, boolean> = {};
        for (const t of tasks) {
          if (t.subtaskCount > 0) nextParents[t.id] = false;
        }
        setModuleCollapseOverrides(nextMods);
        setParentCollapseOverrides(nextParents);
      } else {
        const nextMods: Record<string, boolean> = {};
        for (const id of modIds) nextMods[id] = true;
        setModuleCollapseOverrides(nextMods);
      }
    } else {
      const aKeys = allCollapsibleKeys
        .filter((k) => k.startsWith("a:"))
        .map((k) => k.slice(2));
      const nextAssignees: Record<string, boolean> = {};
      for (const key of aKeys) nextAssignees[key] = !isAllCollapsed;
      setAssigneeCollapseOverrides(nextAssignees);
    }
  }

  function getVisibleStartDateForWorkload(): string {
    if (!scrollRef.current) return formatIsoDate(addDays(todayLocalAsUtcDate(), -2));
    const leftDays = Math.floor(scrollRef.current.scrollLeft / dayWidth);
    return formatIsoDate(addDays(timelineStart, Math.max(0, leftDays)));
  }

  // Map visible taskId -> bar pixel geometry for SVG dependency arrows
  const taskGeometry = useMemo(() => {
    const map = new Map<
      string,
      {
        rowIdx: number;
        left: number;
        width: number;
        dateWidth: number;
        centerY: number;
        start: string;
        due: string;
      }
    >();

    rows.forEach((row, idx) => {
      if (row.kind !== "task") return;
      const t = row.task;
      let startStr = t.startDate ?? t.dueDate;
      let dueStr = t.dueDate ?? t.startDate;
      if (!startStr || !dueStr) return;

      const pending = pendingPatch[t.id];
      if (pending) {
        startStr = pending.start;
        dueStr = pending.due;
      }

      if (dragState && dragState.taskId === t.id) {
        const origS = startOfUtcDay(dragState.origStart);
        const origE = startOfUtcDay(dragState.origDue);
        if (dragState.mode === "move") {
          const effDelta = dragState.overAssigneeHeader ? 0 : dragState.deltaDays;
          startStr = formatIsoDate(addDays(origS, effDelta));
          dueStr = formatIsoDate(addDays(origE, effDelta));
        } else if (dragState.mode === "resize-end") {
          const nextE = addDays(origE, dragState.deltaDays);
          dueStr = formatIsoDate(nextE < origS ? origS : nextE);
        } else if (dragState.mode === "resize-start") {
          const nextS = addDays(origS, dragState.deltaDays);
          startStr = formatIsoDate(nextS > origE ? origE : nextS);
        }
      }

      const startOffset = diffDays(timelineStart, startStr);
      const span = Math.max(1, diffDays(startStr, dueStr) + 1);
      const dateWidth = Math.max(dayWidth, span * dayWidth);
      const minVisualBarW = dayWidth >= 14 ? 24 : 10;
      map.set(t.id, {
        rowIdx: idx,
        left: startOffset * dayWidth,
        width: Math.max(Math.max(minVisualBarW, dayWidth), span * dayWidth),
        dateWidth,
        centerY: idx * ROW_HEIGHT + ROW_HEIGHT / 2,
        start: startStr,
        due: dueStr,
      });
    });

    return map;
  }, [rows, timelineStart, dayWidth, dragState, pendingPatch]);

  function beginDrag(
    e: React.PointerEvent,
    task: TaskItem,
    mode: "move" | "resize-end" | "resize-start",
    fromAssigneeKey: string
  ) {
    if (e.button !== 0) return;
    const pending = pendingPatch[task.id];
    const origStart = pending?.start ?? task.startDate ?? task.dueDate;
    const origDue = pending?.due ?? task.dueDate ?? task.startDate;
    if (!origStart || !origDue) return;

    e.stopPropagation();

    if (!canRoleEditTask(currentUser.role, currentUser.id, task.assigneeId)) {
      onSelectTask(task.id);
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const startScrollLeft = scrollRef.current?.scrollLeft ?? 0;
    const allowReassign = isAdmin && groupBy === "assignee" && mode === "move";
    let maxMovedPx = 0;
    let latestDelta = 0;
    let latestTargetAssignee = fromAssigneeKey;
    let latestOverHeader = false;

    function resolveAssigneeHit(clientX: number, clientY: number) {
      if (!allowReassign) {
        return { hitKey: fromAssigneeKey, hitHeader: false };
      }
      const els = document.elementsFromPoint(clientX, clientY);
      let hitKey = fromAssigneeKey;
      let hitHeader = false;
      for (const el of els) {
        const htmlEl = el as HTMLElement;
        if (htmlEl.dataset?.ganttAssigneeHeader === "true") {
          hitHeader = true;
        }
        if (htmlEl.dataset?.ganttAssigneeKey) {
          hitKey = htmlEl.dataset.ganttAssigneeKey;
          break;
        }
      }
      return { hitKey, hitHeader };
    }

    e.preventDefault();
    lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
    setDragState({
      taskId: task.id,
      key: task.key,
      title: task.title,
      mode,
      startX,
      startY,
      origStart,
      origDue,
      fromAssigneeKey,
      targetAssigneeKey: fromAssigneeKey,
      overAssigneeHeader: false,
      deltaDays: 0,
    });

    function onMove(ev: PointerEvent) {
      const currentScrollLeft = scrollRef.current?.scrollLeft ?? startScrollLeft;
      const dx = (ev.clientX - startX) + (currentScrollLeft - startScrollLeft);
      const dy = ev.clientY - startY;
      maxMovedPx = Math.max(maxMovedPx, Math.hypot(dx, dy));

      lastPointerPosRef.current = { x: ev.clientX, y: ev.clientY };
      if (floatingPillRef.current) {
        floatingPillRef.current.style.transform = `translate3d(${ev.clientX + 14}px, ${ev.clientY - 22}px, 0)`;
      }

      const { hitKey, hitHeader } = resolveAssigneeHit(ev.clientX, ev.clientY);
      const dDays = hitHeader ? 0 : Math.round(dx / dayWidth);

      const changed =
        dDays !== latestDelta ||
        hitKey !== latestTargetAssignee ||
        hitHeader !== latestOverHeader;

      latestDelta = dDays;
      latestTargetAssignee = hitKey;
      latestOverHeader = hitHeader;

      if (changed) {
        setDragState((prev) =>
          prev
            ? {
                ...prev,
                deltaDays: dDays,
                targetAssigneeKey: hitKey,
                overAssigneeHeader: hitHeader,
              }
            : null
        );
      }
    }

    const cleanupListeners = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      dragCleanupRef.current = null;
    };

    function onCancel() {
      cleanupListeners();
      setDragState(null);
    }

    async function onUp(ev: PointerEvent) {
      cleanupListeners();
      setDragState(null);

      const currentScrollLeft = scrollRef.current?.scrollLeft ?? startScrollLeft;
      const finalDx = (ev.clientX - startX) + (currentScrollLeft - startScrollLeft);
      const finalDy = ev.clientY - startY;
      maxMovedPx = Math.max(maxMovedPx, Math.hypot(finalDx, finalDy));

      // Single click without drag -> open detail drawer cleanly!
      if (maxMovedPx < 5 && mode === "move") {
        onSelectTask(task.id);
        return;
      }

      const { hitKey, hitHeader } = resolveAssigneeHit(ev.clientX, ev.clientY);
      const finalTargetAssignee = hitKey || latestTargetAssignee;
      const finalDelta = hitHeader ? 0 : Math.round(finalDx / dayWidth);
      const reassigned = allowReassign && finalTargetAssignee !== fromAssigneeKey;

      if (finalDelta === 0 && !reassigned) return;

      const origS = startOfUtcDay(origStart);
      const origE = startOfUtcDay(origDue);
      let nextStart = origStart;
      let nextDue = origDue;

      if (mode === "move") {
        nextStart = formatIsoDate(addDays(origS, finalDelta));
        nextDue = formatIsoDate(addDays(origE, finalDelta));
      } else if (mode === "resize-end") {
        const candidate = addDays(origE, finalDelta);
        nextDue = formatIsoDate(candidate < origS ? origS : candidate);
      } else {
        const candidate = addDays(origS, finalDelta);
        nextStart = formatIsoDate(candidate > origE ? origE : candidate);
      }

      const nextAssigneeId = reassigned
        ? finalTargetAssignee === UNASSIGNED_KEY
          ? null
          : finalTargetAssignee
        : undefined;

      const patchBody: Record<string, unknown> = {};
      if (finalDelta !== 0) {
        patchBody.startDate = nextStart;
        patchBody.dueDate = nextDue;
      }
      if (reassigned) {
        patchBody.assigneeId = nextAssigneeId;
      }

      // Hold bar at its dropped position while PATCH + refresh completes (no snap-back flicker)
      const seq = ++patchSeqRef.current;
      setPendingPatch((prev) => ({
        ...prev,
        [task.id]: {
          start: nextStart,
          due: nextDue,
          assigneeId: reassigned ? nextAssigneeId : prev[task.id]?.assigneeId,
          seq,
        },
      }));

      try {
        const res = await tasksApi.update(task.id, patchBody);

        await onRefresh();

        if (res.cascaded && res.cascaded.length > 0) {
          const snapshot = res.undoSnapshot;
          onToast({
            title: `${task.key} 排期顺延已级联更新 ${res.cascaded.length} 条下游任务`,
            description: res.cascaded.map((c) => `${c.key} → ${c.newDueDate}`).join("，"),
            variant: "warning",
            actionLabel: "撤销本次顺延",
            onAction: async () => {
              try {
                await tasksApi.restoreSchedule({ projectId: project.id, items: snapshot });
                await onRefresh();
              } catch (undoErr) {
                onToast({
                  title: undoErr instanceof Error ? undoErr.message : "撤销排期顺延失败",
                  variant: "error",
                });
              }
            },
          });
        } else if (reassigned) {
          const targetName = userNameByKey.get(finalTargetAssignee) ?? "新成员";
          onToast({
            title: `已将 ${task.key} 改派给「${targetName}」${
              finalDelta !== 0 ? `（排期 ${nextStart} ~ ${nextDue}）` : "（原排期不变）"
            }`,
            variant: "success",
          });
        } else {
          onToast({
            title: `已更新 ${task.key} 排期（${nextStart} ~ ${nextDue}）`,
            variant: "success",
          });
        }
      } catch (err) {
        onToast({
          title: err instanceof Error ? err.message : "排期或负责人更新失败",
          variant: "error",
        });
      } finally {
        setPendingPatch((prev) => {
          const current = prev[task.id];
          if (!current || current.seq !== seq) return prev;
          const next = { ...prev };
          delete next[task.id];
          return next;
        });
      }
    }

    dragCleanupRef.current = cleanupListeners;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  // Ctrl/Cmd + Wheel & trackpad pinch-to-zoom anchored at pointer position
  const showEmptyFiltered = rows.length === 0 && isCompletionFiltered;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0028);
      applyDayWidth(dayWidthRef.current * factor, e.clientX);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [applyDayWidth, showEmptyFiltered]);

  function stepZoom(dir: -1 | 1) {
    const cur = dayWidthRef.current;
    if (dir > 0) {
      const next = ZOOM_STOPS.find((s) => s > cur + 0.4) ?? MAX_DAY_WIDTH;
      applyDayWidth(next);
    } else {
      const prev = [...ZOOM_STOPS].reverse().find((s) => s < cur - 0.4) ?? MIN_DAY_WIDTH;
      applyDayWidth(prev);
    }
  }

  function fitTimelineToViewport() {
    const el = scrollRef.current;
    if (!el) return;
    let minIso: string | null = null;
    let maxIso: string | null = null;
    const considerTask = (t: TaskItem) => {
      const p = pendingPatch[t.id];
      const s = p?.start ?? t.startDate ?? t.dueDate;
      const d = p?.due ?? t.dueDate ?? t.startDate;
      if (s && (!minIso || s < minIso)) minIso = s;
      if (d && (!maxIso || d > maxIso)) maxIso = d;
    };

    for (const r of rows) {
      if (r.kind === "task") considerTask(r.task);
      else if (r.kind === "module" && r.summaryStart && r.summaryDue) {
        if (!minIso || r.summaryStart < minIso) minIso = r.summaryStart;
        if (!maxIso || r.summaryDue > maxIso) maxIso = r.summaryDue;
      } else if (r.kind === "assignee") {
        for (const sp of r.miniSpans) {
          if (!minIso || sp.start < minIso) minIso = sp.start;
          if (!maxIso || sp.due > maxIso) maxIso = sp.due;
        }
      }
    }
    if (!minIso || !maxIso) {
      for (const t of tasks) considerTask(t);
    }

    const availableW = Math.max(240, el.clientWidth - LEFT_COL_W - 28);
    if (!minIso || !maxIso) {
      const fitW = clampDayWidth(availableW / Math.max(1, days.length));
      pendingZoomScrollRef.current = { anchorDayOffset: 0, anchorX: 0 };
      setDayWidth(fitW);
      return;
    }

    const spanDays = Math.max(5, diffDays(minIso, maxIso) + 5);
    const fitW = clampDayWidth(availableW / spanDays);
    const startOffset = Math.max(0, diffDays(timelineStart, minIso) - 2);
    pendingZoomScrollRef.current = { anchorDayOffset: startOffset, anchorX: 12 };
    setDayWidth(fitW);
    if (Math.abs(fitW - dayWidthRef.current) < 0.05) {
      pendingZoomScrollRef.current = null;
      el.scrollTo({ left: Math.max(0, startOffset * fitW - 12), behavior: "smooth" });
    }
  }

  const activePreset: ZoomMode | null =
    Math.abs(dayWidth - ZOOM_PRESETS.day) < 0.6
      ? "day"
      : Math.abs(dayWidth - ZOOM_PRESETS.week) < 0.6
        ? "week"
        : Math.abs(dayWidth - ZOOM_PRESETS.month) < 0.6
          ? "month"
          : null;

  const visibleDependencyCount = useMemo(() => {
    let count = 0;
    for (const dep of dependencies) {
      if (taskGeometry.has(dep.predecessorId) && taskGeometry.has(dep.successorId)) {
        count += 1;
      }
    }
    return count;
  }, [dependencies, taskGeometry]);

  return (
    <div className="flex h-full flex-col">
      {/* Slim Single-Row Toolbar */}
      <div className="relative z-dropdown flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-hairline bg-canvas px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Group Mode Switcher: By Module/WBS vs By Assignee */}
          <SegmentedControl
            size="xs"
            value={groupBy}
            onChange={setGroupBy}
            options={[
              { value: "module", label: "按模块 / WBS", icon: <Layers className="h-3.5 w-3.5" /> },
              { value: "assignee", label: "按人员", icon: <Users className="h-3.5 w-3.5" /> },
            ]}
          />

          {/* Completion Multi-Select Filter Popover (aligned with KanbanView pattern) */}
          <div className="relative flex items-center gap-1.5">
            <Button
              ref={filterTriggerRef}
              variant={isCompletionFiltered || filterOpen ? "subtle" : "secondary"}
              size="xs"
              aria-expanded={filterOpen}
              aria-haspopup="dialog"
              onClick={() => setFilterOpen((v) => !v)}
              className={cn(
                isCompletionFiltered
                  ? "border-accent-border bg-accent-soft text-accent hover:bg-accent-soft"
                  : filterOpen
                    ? "border-strong text-fg"
                    : "border-hairline text-fg-secondary"
              )}
            >
              <ListFilter className="h-3.5 w-3.5" />
              <span>筛选</span>
              {isCompletionFiltered && (
                <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-pill bg-accent px-1 font-mono-code text-micro font-semibold text-fg-inverse">
                  {selectedBucketSet.size}
                </span>
              )}
            </Button>

            {isCompletionFiltered && (
              <button
                type="button"
                aria-label="清除完成情况筛选"
                title="重置筛选"
                onClick={() => applySelectedBuckets(ALL_COMPLETION_BUCKETS)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-hover hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {filterOpen && (
              <div
                ref={filterPanelRef}
                role="dialog"
                aria-label="按完成情况筛选"
                className="z-dropdown absolute left-0 top-full mt-2 w-[264px] rounded-card border border-hairline bg-elevated shadow-ds-popover"
              >
                <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5">
                  <Text as="span" variant="label" className="font-semibold">
                    完成情况
                  </Text>
                  {isCompletionFiltered && (
                    <button
                      type="button"
                      onClick={() => applySelectedBuckets(ALL_COMPLETION_BUCKETS)}
                      className="inline-flex items-center gap-1 text-caption text-fg-muted transition-colors hover:text-fg"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>重置</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2 px-3.5 py-3">
                  <div className="flex items-center justify-between px-0.5">
                    <Text variant="caption" tone="secondary">
                      状态 ({selectedBucketSet.size}/{ALL_COMPLETION_BUCKETS.length})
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
              </div>
            )}
          </div>

          {/* Crisp Inline Color Legend */}
          <div className="hidden items-center gap-3 text-caption text-fg-muted xl:flex">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-accent" />
              进行中
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs border border-strong bg-subtle" />
              待办
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-success-solid/75" />
              已完成
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-danger-solid" />
              阻塞
            </span>
          </div>

          <span
            title={
              groupBy === "assignee"
                ? "按人员展示实际执行叶子任务：上下拖拽可跨人改派，左右拖拽调排期并自动级联顺延下游任务（支持一键撤销），Ctrl/⌘ + 滚轮缩放时间轴，单击打开详情"
                : "拖拽任务条或边缘调整排期将自动顺延下游 FS 依赖任务（支持一键撤销），Ctrl/⌘ + 滚轮缩放时间轴，单击打开任务详情"
            }
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted transition-colors duration-[var(--duration-fast)] hover:bg-hover hover:text-fg"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="xs"
            onClick={toggleAllCollapse}
            title={isAllCollapsed ? "展开全部分组" : "折叠全部分组"}
            className="border-hairline text-fg-secondary"
          >
            {isAllCollapsed ? (
              <>
                <ChevronsUpDown className="h-3.5 w-3.5" />
                <span>展开</span>
              </>
            ) : (
              <>
                <ChevronsDownUp className="h-3.5 w-3.5" />
                <span>折叠</span>
              </>
            )}
          </Button>

          <Button
            variant="secondary"
            size="xs"
            onClick={() => scrollToToday("smooth")}
            className="border-hairline text-fg-secondary"
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>今日</span>
          </Button>

          <div className="inline-flex items-center gap-0.5 rounded-control border border-hairline bg-subtle p-0.5">
            <IconButton
              size="xs"
              onClick={() => stepZoom(-1)}
              disabled={dayWidth <= MIN_DAY_WIDTH + 0.05}
              title="缩小时间轴 (Ctrl + 滚轮)"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </IconButton>
            {(["day", "week", "month"] as ZoomMode[]).map((m) => (
              <button
                type="button"
                key={m}
                onClick={() => applyDayWidth(ZOOM_PRESETS[m])}
                className={cn(
                  "rounded-md px-2 py-0.5 text-caption transition-colors duration-[var(--duration-fast)]",
                  activePreset === m
                    ? "bg-surface font-medium text-fg shadow-ds-xs"
                    : "text-fg-muted hover:text-fg"
                )}
              >
                {m === "day" ? "日" : m === "week" ? "周" : "月"}
              </button>
            ))}
            <IconButton
              size="xs"
              onClick={() => stepZoom(1)}
              disabled={dayWidth >= MAX_DAY_WIDTH - 0.05}
              title="放大时间轴 (Ctrl + 滚轮)"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </IconButton>
            <span className="mx-0.5 h-3.5 w-px bg-hairline" aria-hidden="true" />
            <button
              type="button"
              onClick={fitTimelineToViewport}
              title="一键缩放至全览项目排期"
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-caption text-fg-muted transition-colors duration-[var(--duration-fast)] hover:bg-surface hover:text-fg"
            >
              <Maximize2 className="h-3 w-3" />
              <span>全览</span>
            </button>
          </div>

          <Text as="span" variant="mono" tone="muted" className="hidden lg:inline">
            {visibleDependencyCount}/{dependencies.length} 依赖
          </Text>
        </div>
      </div>

      {/* SINGLE UNIFIED SCROLL CONTAINER */}
      {rows.length === 0 && isCompletionFiltered ? (
        <div className="flex flex-1 items-center justify-center bg-canvas p-8">
          <EmptyState
            title={
              selectedBucketSet.size === 0
                ? "当前未勾选任何完成状态"
                : "当前筛选条件下暂无任务"
            }
            description="可在左上角「筛选」中勾选需要查看的状态，或一键恢复全部排期。"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => applySelectedBuckets(ALL_COMPLETION_BUCKETS)}
              >
                查看全部任务
              </Button>
            }
          />
        </div>
      ) : (
      <div ref={scrollRef} className="relative isolate min-h-0 flex-1 overflow-auto bg-canvas">
        <div style={{ width: LEFT_COL_W + totalWidth }} className="relative">
          {/* Sticky Top Header Row */}
          <div
            style={{ height: HEADER_HEIGHT, width: LEFT_COL_W + totalWidth }}
            className="sticky top-0 z-30 flex border-b border-hairline bg-sidebar"
          >
            {/* Top-left frozen corner */}
            <div
              style={{ width: LEFT_COL_W }}
              className="sticky left-0 z-40 flex shrink-0 items-center justify-between border-r border-hairline bg-sidebar px-3.5 text-caption font-semibold text-fg-secondary"
            >
              <span>{groupBy === "module" ? "模块 / 任务层级" : "成员 / 执行任务"}</span>
              <span className="text-fg-muted">{groupBy === "module" ? "负责人" : "工时"}</span>
            </div>

            {/* 2-Row Calendar Strip */}
            <div style={{ width: totalWidth }} className="flex shrink-0 flex-col">
              <div className="flex h-6 border-b border-hairline">
                {monthSpans.map((span) => {
                  const spanPx = span.dayCount * dayWidth;
                  const text =
                    spanPx >= 74 ? span.label : spanPx >= 34 ? span.shortLabel : span.compactLabel;
                  return (
                    <div
                      key={span.key}
                      style={{ width: spanPx }}
                      className="flex shrink-0 items-center overflow-hidden border-r border-hairline px-2 text-caption font-semibold text-fg"
                    >
                      <span className="truncate">{text}</span>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-1">
                {days.map((d, i) => {
                  const dom = d.date.getUTCDate();
                  const dow = d.date.getUTCDay();
                  const nextDay = days[i + 1];
                  const isMonthEnd = !nextDay || nextDay.date.getUTCDate() === 1;
                  const showDailyGrid = dayWidth >= 14;
                  const showBorder = showDailyGrid
                    ? true
                    : dayWidth >= 6
                      ? dow === 0
                      : isMonthEnd;

                  let label = "";
                  let floatingTick = false;
                  if (dayWidth >= 88) {
                    label = `${dom}日 周${WEEKDAY_ZH[dow]}`;
                  } else if (dayWidth >= 46) {
                    label = `${dom} ${WEEKDAY_ZH[dow]}`;
                  } else if (dayWidth >= 26) {
                    label = String(dom);
                  } else if (dayWidth >= 14) {
                    if (dow === 1) {
                      label = `${dom}日`;
                      floatingTick = true;
                    }
                  } else if (dayWidth >= 7) {
                    if (dom === 1 || dom === 15) {
                      label = `${dom}日`;
                      floatingTick = true;
                    }
                  } else if (dom === 1) {
                    label = "1日";
                    floatingTick = true;
                  }

                  return (
                    <div
                      key={d.iso}
                      style={{ width: dayWidth }}
                      className={cn(
                        "relative flex shrink-0 items-center justify-center font-mono-code text-micro tabular-nums",
                        showBorder && "border-r border-hairline/60",
                        dayWidth >= 10 && d.isWeekend && "bg-weekend",
                        i === todayIndex
                          ? "bg-accent-soft font-semibold text-accent"
                          : "text-fg-muted"
                      )}
                    >
                      {label &&
                        (floatingTick ? (
                          <span className="pointer-events-none absolute left-1 whitespace-nowrap">
                            {label}
                          </span>
                        ) : (
                          <span className="whitespace-nowrap">{label}</span>
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Unified Body Row */}
          <div className="flex" style={{ height: totalBodyHeight }}>
            {/* Sticky Left Column */}
            <div
              style={{ width: LEFT_COL_W }}
              className="sticky left-0 z-20 shrink-0 border-r border-hairline bg-sidebar"
            >
              {rows.map((row) => {
                const isRowHighlighted = highlightedRowKey === row.rowKey;

                if (row.kind === "module") {
                  return (
                    <div
                      key={row.rowKey}
                      style={{ height: ROW_HEIGHT }}
                      onClick={() => toggleModuleCollapse(row.id, row.collapsed)}
                      className={cn(
                        "flex cursor-pointer select-none items-center justify-between gap-2 border-b border-hairline px-3 transition-colors duration-[var(--duration-fast)] hover:bg-hover",
                        row.taskCount > 0 && row.percent >= 100
                          ? "bg-success-soft/50"
                          : "bg-subtle/75",
                        isRowHighlighted && "ring-2 ring-inset ring-accent"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-label font-semibold text-fg">
                        {row.collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        )}
                        <span
                          className="h-2 w-2 shrink-0 rounded-pill"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="truncate">{row.name}</span>
                        <span className="shrink-0 font-mono-code text-micro font-normal text-fg-muted">
                          {row.completedCount}/{row.taskCount}
                        </span>
                      </span>
                      <Text
                        as="span"
                        variant="mono"
                        tone={row.taskCount > 0 && row.percent >= 100 ? "success" : "muted"}
                        className="shrink-0"
                      >
                        {row.percent}%
                      </Text>
                    </div>
                  );
                }

                if (row.kind === "assignee") {
                  const isDropTarget =
                    dragState !== null &&
                    groupBy === "assignee" &&
                    dragState.mode === "move" &&
                    dragState.targetAssigneeKey === row.assigneeKey &&
                    dragState.fromAssigneeKey !== row.assigneeKey;

                  return (
                    <div
                      key={row.rowKey}
                      data-gantt-assignee-key={row.assigneeKey}
                      data-gantt-assignee-header="true"
                      style={{ height: ROW_HEIGHT }}
                      onClick={() => toggleAssigneeCollapse(row.assigneeKey, row.collapsed)}
                      className={cn(
                        "flex cursor-pointer select-none items-center justify-between gap-2 border-b border-hairline px-3 transition-colors duration-[var(--duration-fast)]",
                        isDropTarget
                          ? "bg-accent-soft ring-2 ring-inset ring-accent"
                          : "bg-subtle/75 hover:bg-hover",
                        isRowHighlighted && "bg-accent-soft ring-2 ring-inset ring-accent"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {row.collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        )}
                        <Avatar name={row.name} color={row.avatarColor} src={row.avatarUrl} size="xs" />
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Text as="span" variant="label" className="truncate font-semibold">
                            {row.name}
                          </Text>
                          <span className="shrink-0 font-mono-code text-micro text-fg-muted">
                            {row.activeCount}/{row.taskCount}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {row.overloadedDays > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (row.userId && onOpenWorkloadForMember) {
                                onOpenWorkloadForMember(
                                  row.userId,
                                  getVisibleStartDateForWorkload()
                                );
                              }
                            }}
                            title={`全项目存在 ${row.overloadedDays} 天超载，点击直达人员负载矩阵`}
                            className="inline-flex items-center gap-0.5 rounded-md bg-danger-soft px-1.5 py-0.5 text-micro font-medium text-danger transition-opacity hover:opacity-85"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {row.overloadedDays}天
                          </button>
                        )}
                        <span className="font-mono-code text-micro tabular-nums text-fg-muted">
                          {row.totalEstimatedHours}h
                        </span>
                        {row.userId && onOpenWorkloadForMember && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenWorkloadForMember(
                                row.userId!,
                                getVisibleStartDateForWorkload()
                              );
                            }}
                            title="前往「人员负载矩阵」查看每日工时热力"
                            className="rounded-md border border-hairline bg-surface px-1.5 py-0.5 text-micro text-fg-secondary transition-colors hover:border-strong hover:text-fg"
                          >
                            热力
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                // Task Row
                const t = row.task;
                const isDropAssignee =
                  dragState !== null &&
                  groupBy === "assignee" &&
                  dragState.mode === "move" &&
                  dragState.targetAssigneeKey === row.assigneeKey &&
                  dragState.fromAssigneeKey !== row.assigneeKey;

                return (
                  <div
                    key={row.rowKey}
                    data-gantt-assignee-key={groupBy === "assignee" ? row.assigneeKey : undefined}
                    style={{ height: ROW_HEIGHT }}
                    onMouseEnter={() => setHoveredTaskId(t.id)}
                    onMouseLeave={() => setHoveredTaskId(null)}
                    onClick={() => onSelectTask(t.id)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 border-b border-hairline px-3 transition-colors duration-[var(--duration-fast)]",
                      groupBy === "module" && row.isSubtask && "pl-7",
                      groupBy === "assignee" && "pl-6",
                      isDropAssignee
                        ? "bg-accent-soft"
                        : hoveredTaskId === t.id
                          ? "bg-hover"
                          : "bg-sidebar hover:bg-hover",
                      isRowHighlighted && "bg-accent-soft ring-2 ring-inset ring-accent"
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {groupBy === "module" && row.hasSubtasks && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleParentCollapse(t.id, row.parentCollapsed);
                            }}
                            title={row.parentCollapsed ? "展开子任务" : "折叠子任务"}
                            className="-ml-1 rounded p-0.5 text-fg-muted hover:bg-surface hover:text-fg"
                          >
                            {row.parentCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        {t.isBlocked && (
                          <AlertOctagon className="h-3 w-3 shrink-0 text-danger" />
                        )}
                        <span className="shrink-0 font-mono-code text-micro text-fg-muted">
                          {t.key}
                        </span>
                        <span
                          className={cn(
                            "truncate text-caption text-fg",
                            row.hasSubtasks && "font-medium"
                          )}
                        >
                          {t.title}
                        </span>
                        {groupBy === "module" && row.hasSubtasks && (
                          <Badge tone="neutral" size="xs" className="font-mono-code">
                            {t.progress.completed}/{t.progress.total}
                          </Badge>
                        )}
                      </div>

                      {groupBy === "assignee" && row.parentTask ? (
                        <div className="mt-0.5 flex items-center gap-1 text-micro text-fg-muted">
                          <CornerDownRight className="h-2.5 w-2.5 shrink-0 text-fg-muted" />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectTask(row.parentTask!.id);
                            }}
                            title={`打开父任务详情：${row.parentTask.key} ${row.parentTask.title}`}
                            className="truncate text-left hover:text-fg hover:underline"
                          >
                            {row.parentTask.key} · {row.parentTask.title}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              jumpToParentInWbs(row.parentTask!);
                            }}
                            title="切回「按模块/WBS」定位该父任务"
                            className="shrink-0 rounded p-0.5 text-fg-muted hover:bg-surface hover:text-fg"
                          >
                            <ListTree className="h-3 w-3" />
                          </button>
                        </div>
                      ) : groupBy === "assignee" && row.moduleName ? (
                        <div className="mt-0.5 flex items-center gap-1 text-micro text-fg-muted">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-pill"
                            style={{ backgroundColor: row.moduleColor ?? "#71717a" }}
                          />
                          <span className="truncate">{row.moduleName}</span>
                        </div>
                      ) : null}
                    </div>

                    {groupBy === "module" ? (
                      t.assignee ? (
                        <Avatar name={t.assignee.name} color={t.assignee.avatarColor} src={t.assignee.avatarUrl} size="xs" />
                      ) : (
                        <span className="shrink-0 text-micro text-fg-muted">—</span>
                      )
                    ) : (
                      <span className="shrink-0 font-mono-code text-micro tabular-nums text-fg-muted">
                        {t.estimatedHours}h
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Right Timeline Canvas */}
            <div style={{ width: totalWidth, height: totalBodyHeight }} className="relative shrink-0">
              {/* Vertical Day Columns */}
              <div className="pointer-events-none absolute inset-0 flex">
                {days.map((d, i) => {
                  const dow = d.date.getUTCDay();
                  const nextDay = days[i + 1];
                  const isMonthEnd = !nextDay || nextDay.date.getUTCDate() === 1;
                  const showBorder =
                    dayWidth >= 14 ? true : dayWidth >= 6 ? dow === 0 : isMonthEnd;
                  return (
                    <div
                      key={d.iso}
                      style={{ width: dayWidth }}
                      className={cn(
                        "h-full shrink-0",
                        showBorder && "border-r border-hairline/50",
                        dayWidth >= 10 && d.isWeekend && "bg-weekend",
                        i === todayIndex && "bg-accent-soft/50"
                      )}
                    />
                  );
                })}
              </div>

              {/* Today Vertical Accent Line */}
              {todayIndex >= 0 && todayIndex < days.length && (
                <div
                  style={{ left: todayIndex * dayWidth + dayWidth / 2 }}
                  className="pointer-events-none absolute bottom-0 top-0 z-[2] w-[1.5px] bg-accent/60"
                />
              )}

              {/* Horizontal Row Stripes */}
              {rows.map((row, idx) => {
                const isGroupRow = row.kind === "module" || row.kind === "assignee";
                const assigneeAttr =
                  row.kind === "assignee"
                    ? row.assigneeKey
                    : row.kind === "task" && groupBy === "assignee"
                      ? row.assigneeKey
                      : undefined;
                const isDropRow =
                  dragState !== null &&
                  groupBy === "assignee" &&
                  dragState.mode === "move" &&
                  assigneeAttr !== undefined &&
                  dragState.targetAssigneeKey === assigneeAttr &&
                  dragState.fromAssigneeKey !== assigneeAttr;
                const isRowHighlighted = highlightedRowKey === row.rowKey;

                return (
                  <div
                    key={`stripe:${row.rowKey}`}
                    data-gantt-assignee-key={assigneeAttr}
                    style={{ top: idx * ROW_HEIGHT, height: ROW_HEIGHT }}
                    className={cn(
                      "absolute left-0 right-0 border-b border-hairline/60 transition-colors duration-[var(--duration-fast)]",
                      !assigneeAttr && "pointer-events-none",
                      isGroupRow && "bg-subtle/40",
                      isDropRow && "bg-accent-soft",
                      isRowHighlighted && "bg-accent-soft"
                    )}
                  />
                );
              })}

              {/* Collapsed Group Summary Bars */}
              {rows.map((row, idx) => {
                if (row.kind === "module" && row.collapsed && row.summaryStart && row.summaryDue) {
                  const startOffset = diffDays(timelineStart, row.summaryStart);
                  const span = Math.max(1, diffDays(row.summaryStart, row.summaryDue) + 1);
                  return (
                    <div
                      key={`msum:${row.id}`}
                      onClick={() => toggleModuleCollapse(row.id, row.collapsed)}
                      style={{
                        left: startOffset * dayWidth,
                        top: idx * ROW_HEIGHT + 10,
                        width: Math.max(40, span * dayWidth),
                        height: ROW_HEIGHT - 20,
                      }}
                      title={`${row.name}（${row.summaryStart} ~ ${row.summaryDue} · ${row.percent}%）· 点击展开`}
                      className={cn(
                        "absolute z-[8] flex cursor-pointer items-center rounded-md border px-2 text-micro font-medium shadow-ds-xs",
                        row.taskCount > 0 && row.percent >= 100
                          ? "border-success-border bg-success-soft text-success"
                          : "border-hairline bg-surface text-fg",
                        dragState && "pointer-events-none"
                      )}
                    >
                      <span
                        className="mr-1.5 h-1.5 w-1.5 shrink-0 rounded-pill"
                        style={{ backgroundColor: row.color }}
                      />
                      <span className="truncate">
                        {row.name} · {row.percent}% ({row.completedCount}/{row.taskCount})
                      </span>
                    </div>
                  );
                }

                if (row.kind === "assignee" && row.collapsed && row.miniSpans.length > 0) {
                  return (
                    <React.Fragment key={`asum:${row.assigneeKey}`}>
                      {row.miniSpans.map((sp) => {
                        const startOffset = diffDays(timelineStart, sp.start);
                        const span = Math.max(1, diffDays(sp.start, sp.due) + 1);
                        return (
                          <div
                            key={`amini:${sp.taskId}`}
                            onClick={() => toggleAssigneeCollapse(row.assigneeKey, row.collapsed)}
                            style={{
                              left: startOffset * dayWidth,
                              top: idx * ROW_HEIGHT + 11,
                              width: Math.max(14, span * dayWidth),
                              height: ROW_HEIGHT - 22,
                            }}
                            title={`${row.name} · ${sp.key}（${sp.start} ~ ${sp.due}）· 点击展开成员排期`}
                            className={cn(
                              "absolute z-[8] flex cursor-pointer items-center rounded border bg-surface px-1.5 font-mono-code text-micro font-medium hover:border-strong",
                              dragState && "pointer-events-none",
                              sp.isBlocked
                                ? "border-danger-border text-danger"
                                : sp.isDone
                                  ? "border-success-border text-success"
                                  : "border-accent-border text-fg"
                            )}
                          >
                            <span className="truncate">{sp.key}</span>
                          </div>
                        );
                      })}
                    </React.Fragment>
                  );
                }
                return null;
              })}

              {/* SVG Dependency Arrows Layer */}
              <svg
                width={totalWidth}
                height={totalBodyHeight}
                className="pointer-events-none absolute inset-0 z-[5]"
              >
                <defs>
                  <marker
                    id="gantt-arrow"
                    markerWidth="6"
                    markerHeight="6"
                    refX="5"
                    refY="3"
                    orient="auto"
                  >
                    <path d="M0,0 L6,3 L0,6 Z" fill="#71717a" />
                  </marker>
                  <marker
                    id="gantt-arrow-active"
                    markerWidth="7"
                    markerHeight="7"
                    refX="5.5"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M0,0 L7,3.5 L0,7 Z" fill="#3b82f6" />
                  </marker>
                </defs>
                {dependencies.map((dep) => {
                  const from = taskGeometry.get(dep.predecessorId);
                  const to = taskGeometry.get(dep.successorId);
                  if (!from || !to) return null;

                  const x1 = from.left + from.dateWidth;
                  const y1 = from.centerY;
                  const x2 = to.left;
                  const y2 = to.centerY;
                  const highlighted =
                    hoveredTaskId === dep.predecessorId || hoveredTaskId === dep.successorId;

                  const elbow = Math.min(12, Math.max(6, Math.floor(dayWidth / 2)));
                  let pathD: string;
                  if (x2 >= x1 + elbow) {
                    const midX = x1 + (x2 - x1) / 2;
                    pathD = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2 - 2} ${y2}`;
                  } else {
                    const midY = y1 + (y2 > y1 ? ROW_HEIGHT / 2 : -ROW_HEIGHT / 2);
                    pathD = `M ${x1} ${y1} L ${x1 + elbow} ${y1} L ${x1 + elbow} ${midY} L ${x2 - elbow} ${midY} L ${x2 - elbow} ${y2} L ${x2 - 2} ${y2}`;
                  }

                  return (
                    <path
                      key={dep.id}
                      d={pathD}
                      fill="none"
                      stroke={highlighted ? "#3b82f6" : "#71717a"}
                      strokeOpacity={highlighted ? 0.95 : 0.4}
                      strokeWidth={highlighted ? 1.8 : 1.15}
                      markerEnd={highlighted ? "url(#gantt-arrow-active)" : "url(#gantt-arrow)"}
                    />
                  );
                })}
              </svg>

              {/* Draggable Opaque Task Bars */}
              {rows.map((row, idx) => {
                if (row.kind !== "task") return null;
                const t = row.task;
                const geo = taskGeometry.get(t.id);
                if (!geo) return null;

                const isDone = t.status.category === "DONE";
                const isTodo = t.status.category === "BACKLOG" || t.status.category === "TODO";
                const isBarDragging = dragState?.taskId === t.id;
                const canEdit = canRoleEditTask(currentUser.role, currentUser.id, t.assigneeId);

                const barSurface = t.isBlocked
                  ? "bg-surface border-danger-border text-fg"
                  : isDone
                    ? "bg-surface border-success-border text-fg-secondary"
                    : t.isOverdue
                      ? "bg-surface border-warning-border text-fg"
                      : t.subtaskCount > 0
                        ? "bg-subtle border-strong text-fg"
                        : isTodo
                          ? "bg-surface border-strong text-fg"
                          : "bg-accent border-accent text-white";

                const leftCapColor = t.isBlocked
                  ? "bg-danger-solid"
                  : isDone
                    ? "bg-success-solid"
                    : t.isOverdue
                      ? "bg-warning-solid"
                      : null;

                return (
                  <div
                    key={`bar:${t.id}`}
                    style={{
                      left: geo.left,
                      top: idx * ROW_HEIGHT + 8,
                      width: geo.width,
                      height: ROW_HEIGHT - 16,
                    }}
                    onMouseEnter={() => setHoveredTaskId(t.id)}
                    onMouseLeave={() => setHoveredTaskId(null)}
                    onPointerDown={(e) => beginDrag(e, t, "move", row.assigneeKey)}
                    title={`${t.key} ${t.title}（${t.status.name} · ${geo.start} ~ ${geo.due}）· ${
                      !canEdit
                        ? "单击看详情（只读）"
                        : groupBy === "assignee" && isAdmin
                          ? "单击看详情 / 左右拖调期 / 上下拖改派负责人"
                          : "单击看详情 / 拖动调期"
                    }`}
                    className={cn(
                      "group absolute z-10 flex select-none items-center overflow-hidden rounded-md border px-2 text-caption font-medium shadow-ds-xs transition-shadow duration-[var(--duration-fast)]",
                      canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                      barSurface,
                      leftCapColor && "pl-2.5",
                      isBarDragging && "z-[15] shadow-ds-popover ring-2 ring-accent"
                    )}
                  >
                    {leftCapColor && (
                      <span className={cn("absolute inset-y-0 left-0 w-[3px]", leftCapColor)} />
                    )}

                    {canEdit && (
                      <div
                        onPointerDown={(e) => beginDrag(e, t, "resize-start", row.assigneeKey)}
                        className="absolute bottom-0 left-0 top-0 w-2 cursor-ew-resize hover:bg-black/10 dark:hover:bg-white/20"
                      />
                    )}

                    <span className="truncate">
                      <span className="font-mono-code text-micro opacity-80">{t.key}</span>{" "}
                      {t.title}
                    </span>

                    {canEdit && (
                      <div
                        onPointerDown={(e) => beginDrag(e, t, "resize-end", row.assigneeKey)}
                        className="absolute bottom-0 right-0 top-0 w-2 cursor-ew-resize hover:bg-black/10 dark:hover:bg-white/20"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Floating Drag Preview Pill */}
      {dragState &&
        groupBy === "assignee" &&
        dragState.mode === "move" &&
        (dragState.targetAssigneeKey !== dragState.fromAssigneeKey ||
          dragState.deltaDays !== 0) && (
          <div
            ref={setFloatingPillNode}
            className="pointer-events-none fixed left-0 top-0 z-modal flex items-center gap-2 rounded-control border border-accent-border bg-elevated px-3 py-1.5 text-caption font-medium text-fg shadow-ds-popover"
          >
            <Text as="span" variant="mono" tone="accent">
              {dragState.key}
            </Text>
            <span className="max-w-[160px] truncate">{dragState.title}</span>
            {dragState.targetAssigneeKey !== dragState.fromAssigneeKey && (
              <Badge tone="accent" size="xs">
                → {userNameByKey.get(dragState.targetAssigneeKey) ?? "新成员"}
              </Badge>
            )}
            {dragState.deltaDays !== 0 && !dragState.overAssigneeHeader && (
              <Badge tone="warning" size="xs" className="font-mono-code">
                {dragState.deltaDays > 0 ? `+${dragState.deltaDays}` : dragState.deltaDays} 天
              </Badge>
            )}
          </div>
        )}
    </div>
  );
}
