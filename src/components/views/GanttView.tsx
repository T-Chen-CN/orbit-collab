"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  HelpCircle,
  Layers,
  ListTree,
  Users,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { addDays, cn, diffDays, formatIsoDate, startOfUtcDay } from "@/lib/utils";
import {
  ProjectWorkspaceData,
  TaskItem,
  ToastItem,
  UserSummary,
  WorkloadResponse,
} from "@/types/orbit";

type ZoomMode = "day" | "week" | "month";
export type GanttGroupMode = "module" | "assignee";

export interface GanttNavTarget {
  groupBy: GanttGroupMode;
  focusAssigneeId?: string;
  focusTaskId?: string;
  nonce: number;
}

const ZOOM_ORDER: ZoomMode[] = ["month", "week", "day"];
const ZOOM_PX: Record<ZoomMode, number> = {
  day: 36,
  week: 20,
  month: 12,
};

const LEFT_COL_W = 284;
const ROW_HEIGHT = 40;
const HEADER_HEIGHT = 48;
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
  clientX: number;
  clientY: number;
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
  const canWrite = currentUser.role !== "VIEWER";

  const [groupBy, setGroupBy] = useState<GanttGroupMode>(() => navTarget?.groupBy ?? "module");
  const [zoom, setZoom] = useState<ZoomMode>("day");
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pendingPatch, setPendingPatch] = useState<
    Record<string, { start: string; due: string; assigneeId?: string | null }>
  >({});

  // Independent collapse states for modules, parent tasks (WBS), and assignees (By-Person)
  const [collapsedModules, setCollapsedModules] = useState<Set<string>>(() => new Set());
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(() => new Set());
  const [collapsedAssignees, setCollapsedAssignees] = useState<Set<string>>(() => new Set());

  // Cross-view highlight & scroll target
  const [highlightedRowKey, setHighlightedRowKey] = useState<string | null>(null);
  const pendingScrollRowKeyRef = useRef<{ rowKey: string; focusDate?: string | null } | null>(null);

  // Live cross-project overload counts (loaded silently when viewing By-Assignee mode)
  const [overloadByUserId, setOverloadByUserId] = useState<Record<string, number>>({});

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasAutoScrolledProject = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Fetch true cross-project overload summary when in By-Assignee mode so badges stay consistent with WorkloadView
  useEffect(() => {
    if (groupBy !== "assignee") return;
    let cancelled = false;
    const qs = new URLSearchParams({
      startDate: formatIsoDate(addDays(new Date(), -2)),
      days: "21",
    });
    apiFetch<WorkloadResponse>(`/api/workload?${qs.toString()}`)
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, number> = {};
        for (const r of res.rows) {
          map[r.user.id] = r.overloadedDays;
        }
        setOverloadByUserId(map);
      })
      .catch(() => {
        // Non-blocking enrichment; ignore transient failures
      });
    return () => {
      cancelled = true;
    };
  }, [groupBy, tasks]);

  const flashRowHighlight = useCallback((rowKey: string) => {
    setHighlightedRowKey(rowKey);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedRowKey((prev) => (prev === rowKey ? null : prev));
    }, 2600);
  }, []);

  const dayWidth = ZOOM_PX[zoom];

  const taskById = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of tasks) map.set(t.id, t);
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
    if (!navTarget) return;
    setGroupBy(navTarget.groupBy);
    if (navTarget.groupBy === "assignee" && navTarget.focusAssigneeId) {
      const targetKey = navTarget.focusAssigneeId;
      setCollapsedAssignees((prev) => {
        if (!prev.has(targetKey)) return prev;
        const next = new Set(prev);
        next.delete(targetKey);
        return next;
      });
      const rk = `a:${targetKey}`;
      pendingScrollRowKeyRef.current = { rowKey: rk };
      flashRowHighlight(rk);
    } else if (navTarget.groupBy === "module" && navTarget.focusTaskId) {
      const t = taskById.get(navTarget.focusTaskId);
      if (t) {
        const modKey = t.moduleId ?? "unassigned";
        setCollapsedModules((prev) => {
          if (!prev.has(modKey)) return prev;
          const next = new Set(prev);
          next.delete(modKey);
          return next;
        });
        if (t.parentId) {
          setCollapsedParents((prev) => {
            if (!prev.has(t.parentId!)) return prev;
            const next = new Set(prev);
            next.delete(t.parentId!);
            return next;
          });
        }
        const rk = `t:${t.id}`;
        pendingScrollRowKeyRef.current = { rowKey: rk, focusDate: t.startDate ?? t.dueDate };
        flashRowHighlight(rk);
      }
    }
  }, [navTarget, taskById, flashRowHighlight]);

  // Compute ordered flat rows for either By-Module (WBS) or By-Assignee (Leaf execution tasks)
  const { rows, allCollapsibleKeys, isAllCollapsed } = useMemo(() => {
    const out: FlatRow[] = [];
    const collapsible: string[] = [];

    const effectiveAssigneeId = (t: TaskItem): string | null => {
      const p = pendingPatch[t.id];
      if (p && p.assigneeId !== undefined) return p.assigneeId;
      return t.assigneeId ?? null;
    };

    if (groupBy === "module") {
      const seenTaskIds = new Set<string>();

      const appendModuleGroup = (
        modId: string,
        modName: string,
        modColor: string,
        modPercent: number,
        topTasks: TaskItem[]
      ) => {
        // Gather all tasks under this module to calculate summary bounds
        const groupAllTasks: TaskItem[] = [];
        for (const t of topTasks) {
          groupAllTasks.push(t);
          for (const s of tasks) {
            if (s.parentId === t.id) groupAllTasks.push(s);
          }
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

        const isModCollapsed = collapsedModules.has(modId);
        collapsible.push(`m:${modId}`);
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

        for (const t of topTasks) {
          seenTaskIds.add(t.id);
          const subs = tasks.filter((s) => s.parentId === t.id);
          for (const s of subs) seenTaskIds.add(s.id);

          if (isModCollapsed) continue;

          const hasSubs = subs.length > 0;
          const isParentCollapsed = hasSubs && collapsedParents.has(t.id);
          if (hasSubs) collapsible.push(`p:${t.id}`);

          out.push({
            kind: "task",
            rowKey: `t:${t.id}`,
            task: t,
            assigneeKey: effectiveAssigneeId(t) ?? UNASSIGNED_KEY,
            isSubtask: false,
            hasSubtasks: hasSubs,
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
        const topTasks = tasks.filter((t) => t.moduleId === mod.id && !t.parentId);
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
        collapsible.length > 0 &&
        collapsible.every((k) =>
          k.startsWith("m:")
            ? collapsedModules.has(k.slice(2))
            : collapsedParents.has(k.slice(2))
        );

      return { rows: out, allCollapsibleKeys: collapsible, isAllCollapsed: allCol };
    }

    // By-Assignee mode: ONLY actual executable leaf tasks (no parent containers!), with parent breadcrumbs
    const leafTasks = tasks.filter((t) => t.subtaskCount === 0);
    const tasksByAssignee = new Map<string, TaskItem[]>();
    const memberInfoMap = new Map<
      string,
      { userId: string | null; name: string; title: string; avatarColor: string; capacity: number | null }
    >();

    for (const u of users) {
      memberInfoMap.set(u.id, {
        userId: u.id,
        name: u.name,
        title: u.title,
        avatarColor: u.avatarColor,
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
    if (unassignedList.length > 0 || dragState !== null) {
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

      const isCollapsed = collapsedAssignees.has(key);
      collapsible.push(`a:${key}`);
      out.push({
        kind: "assignee",
        rowKey: `a:${key}`,
        assigneeKey: key,
        userId: info.userId,
        name: info.name,
        title: info.title,
        avatarColor: info.avatarColor,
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
      collapsible.length > 0 && collapsible.every((k) => collapsedAssignees.has(k.slice(2)));

    return { rows: out, allCollapsibleKeys: collapsible, isAllCollapsed: allCol };
  }, [
    groupBy,
    modules,
    tasks,
    users,
    taskById,
    moduleById,
    collapsedModules,
    collapsedParents,
    collapsedAssignees,
    overloadByUserId,
    pendingPatch,
    dragState,
  ]);

  // Compute timeline date bounds + clean merged month spans
  const { timelineStart, days, monthSpans, todayIndex } = useMemo(() => {
    const today = startOfUtcDay(new Date());
    let minD = addDays(today, -14);
    let maxD = addDays(today, 48);

    for (const t of tasks) {
      if (t.startDate) {
        const s = startOfUtcDay(t.startDate);
        if (s < minD) minD = s;
      }
      if (t.dueDate) {
        const e = startOfUtcDay(t.dueDate);
        if (e > maxD) maxD = e;
      }
    }
    const paddedStart = addDays(minD, -4);
    const paddedEnd = addDays(maxD, 12);
    const count = Math.max(30, diffDays(paddedStart, paddedEnd) + 1);
    const list: { iso: string; date: Date; isWeekend: boolean }[] = [];
    const spans: { key: string; label: string; dayCount: number }[] = [];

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
  }, [tasks]);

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
    setCollapsedModules((prev) => {
      if (!prev.has(modKey)) return prev;
      const next = new Set(prev);
      next.delete(modKey);
      return next;
    });
    setCollapsedParents((prev) => {
      if (!prev.has(parentTask.id)) return prev;
      const next = new Set(prev);
      next.delete(parentTask.id);
      return next;
    });
    const rk = `t:${parentTask.id}`;
    pendingScrollRowKeyRef.current = {
      rowKey: rk,
      focusDate: parentTask.startDate ?? parentTask.dueDate,
    };
    setGroupBy("module");
    flashRowHighlight(rk);
  }

  function toggleModuleCollapse(modId: string) {
    setCollapsedModules((prev) => {
      const next = new Set(prev);
      if (next.has(modId)) next.delete(modId);
      else next.add(modId);
      return next;
    });
  }

  function toggleParentCollapse(parentId: string) {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }

  function toggleAssigneeCollapse(assigneeKey: string) {
    setCollapsedAssignees((prev) => {
      const next = new Set(prev);
      if (next.has(assigneeKey)) next.delete(assigneeKey);
      else next.add(assigneeKey);
      return next;
    });
  }

  function toggleAllCollapse() {
    if (groupBy === "module") {
      if (isAllCollapsed) {
        setCollapsedModules(new Set());
        setCollapsedParents(new Set());
      } else {
        const modIds = allCollapsibleKeys
          .filter((k) => k.startsWith("m:"))
          .map((k) => k.slice(2));
        setCollapsedModules(new Set(modIds));
      }
    } else {
      if (isAllCollapsed) {
        setCollapsedAssignees(new Set());
      } else {
        const aKeys = allCollapsibleKeys
          .filter((k) => k.startsWith("a:"))
          .map((k) => k.slice(2));
        setCollapsedAssignees(new Set(aKeys));
      }
    }
  }

  function getVisibleStartDateForWorkload(): string {
    if (!scrollRef.current) return formatIsoDate(addDays(new Date(), -2));
    const leftDays = Math.floor(scrollRef.current.scrollLeft / dayWidth);
    return formatIsoDate(addDays(timelineStart, Math.max(0, leftDays)));
  }

  // Map visible taskId -> bar pixel geometry for SVG dependency arrows
  const taskGeometry = useMemo(() => {
    const map = new Map<
      string,
      { rowIdx: number; left: number; width: number; centerY: number; start: string; due: string }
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
      map.set(t.id, {
        rowIdx: idx,
        left: startOffset * dayWidth,
        width: Math.max(Math.max(24, dayWidth), span * dayWidth),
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
    const origStart = task.startDate ?? task.dueDate;
    const origDue = task.dueDate ?? task.startDate;
    if (!origStart || !origDue) return;

    e.stopPropagation();

    if (!canWrite) {
      onSelectTask(task.id);
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const allowReassign = groupBy === "assignee" && mode === "move";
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
      clientX: e.clientX,
      clientY: e.clientY,
    });

    function onMove(ev: PointerEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      maxMovedPx = Math.max(maxMovedPx, Math.hypot(dx, dy));
      const { hitKey, hitHeader } = resolveAssigneeHit(ev.clientX, ev.clientY);
      const dDays = hitHeader ? 0 : Math.round(dx / dayWidth);

      latestDelta = dDays;
      latestTargetAssignee = hitKey;
      latestOverHeader = hitHeader;

      setDragState((prev) =>
        prev
          ? {
              ...prev,
              deltaDays: dDays,
              targetAssigneeKey: hitKey,
              overAssigneeHeader: hitHeader,
              clientX: ev.clientX,
              clientY: ev.clientY,
            }
          : null
      );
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

      // Single click without drag -> open detail drawer cleanly!
      if (maxMovedPx < 5 && mode === "move") {
        onSelectTask(task.id);
        return;
      }

      const { hitKey, hitHeader } = resolveAssigneeHit(ev.clientX, ev.clientY);
      const finalTargetAssignee = hitKey || latestTargetAssignee;
      const finalDelta = hitHeader || latestOverHeader ? 0 : latestDelta;
      const reassigned = allowReassign && finalTargetAssignee !== fromAssigneeKey;

      if (finalDelta === 0 && !reassigned) return;

      const origS = startOfUtcDay(origStart!);
      const origE = startOfUtcDay(origDue!);
      let nextStart = origStart!;
      let nextDue = origDue!;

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
      setPendingPatch((prev) => ({
        ...prev,
        [task.id]: {
          start: nextStart,
          due: nextDue,
          ...(reassigned ? { assigneeId: nextAssigneeId } : {}),
        },
      }));

      try {
        const res = await apiFetch<{
          cascaded: { key: string; newDueDate: string }[];
          undoSnapshot: { taskId: string; startDate: string | null; dueDate: string | null }[];
        }>(`/api/tasks/${task.id}`, {
          method: "PATCH",
          body: JSON.stringify(patchBody),
        });

        await onRefresh();

        if (res.cascaded && res.cascaded.length > 0) {
          const snapshot = res.undoSnapshot;
          onToast({
            title: `${task.key} 排期顺延已级联更新 ${res.cascaded.length} 条下游任务`,
            description: res.cascaded.map((c) => `${c.key} → ${c.newDueDate}`).join("，"),
            variant: "warning",
            actionLabel: "撤销本次顺延",
            onAction: async () => {
              await apiFetch("/api/tasks/restore-schedule", {
                method: "POST",
                body: JSON.stringify({ projectId: project.id, items: snapshot }),
              });
              await onRefresh();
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

  function stepZoom(dir: -1 | 1) {
    const idx = ZOOM_ORDER.indexOf(zoom);
    const next = Math.max(0, Math.min(ZOOM_ORDER.length - 1, idx + dir));
    setZoom(ZOOM_ORDER[next]);
  }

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
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Group Mode Switcher: By Module/WBS vs By Assignee */}
          <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setGroupBy("module")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all",
                groupBy === "module"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              按模块 / WBS
            </button>
            <button
              type="button"
              onClick={() => setGroupBy("assignee")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all",
                groupBy === "assignee"
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              <Users className="h-3.5 w-3.5" />
              按人员
            </button>
          </div>

          {/* Crisp Inline Color Legend */}
          <div className="hidden items-center gap-3 text-[11px] text-[var(--text-muted)] xl:flex">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-[var(--accent)]" />
              进行中
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs border border-[var(--border-strong)] bg-[var(--bg-subtle)]" />
              待办
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-emerald-500/70" />
              已完成
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-rose-500" />
              阻塞
            </span>
          </div>

          <span
            title={
              groupBy === "assignee"
                ? "按人员展示实际执行叶子任务：上下拖拽可跨人改派，左右拖拽调排期并自动级联顺延下游任务（支持一键撤销），单击打开详情"
                : "拖拽任务条或边缘调整排期将自动顺延下游 FS 依赖任务（支持一键撤销），单击打开任务详情"
            }
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleAllCollapse}
            title={isAllCollapsed ? "展开全部分组" : "折叠全部分组"}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {isAllCollapsed ? (
              <>
                <ChevronsUpDown className="h-3.5 w-3.5" />
                展开
              </>
            ) : (
              <>
                <ChevronsDownUp className="h-3.5 w-3.5" />
                折叠
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => scrollToToday("smooth")}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Calendar className="h-3.5 w-3.5" />
            今日
          </button>

          <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => stepZoom(-1)}
              disabled={zoom === "month"}
              title="缩小时间粒度"
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            {(["day", "week", "month"] as ZoomMode[]).map((m) => (
              <button
                type="button"
                key={m}
                onClick={() => setZoom(m)}
                className={cn(
                  "rounded-md px-2 py-0.5 transition-all",
                  zoom === m
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                )}
              >
                {m === "day" ? "日" : m === "week" ? "周" : "月"}
              </button>
            ))}
            <button
              type="button"
              onClick={() => stepZoom(1)}
              disabled={zoom === "day"}
              title="放大时间粒度"
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="hidden font-mono-code text-[11px] tabular-nums text-[var(--text-muted)] lg:inline">
            {visibleDependencyCount}/{dependencies.length} 依赖
          </span>
        </div>
      </div>

      {/* SINGLE UNIFIED SCROLL CONTAINER */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)]">
        <div style={{ width: LEFT_COL_W + totalWidth }} className="relative">
          {/* Sticky Top Header Row (z-30) */}
          <div
            style={{ height: HEADER_HEIGHT, width: LEFT_COL_W + totalWidth }}
            className="sticky top-0 z-30 flex border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)]"
          >
            {/* Top-left frozen corner (z-40) */}
            <div
              style={{ width: LEFT_COL_W }}
              className="sticky left-0 z-40 flex shrink-0 items-center justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3.5 text-[11px] font-semibold text-[var(--text-secondary)]"
            >
              <span>{groupBy === "module" ? "模块 / 任务层级" : "成员 / 执行任务"}</span>
              <span className="text-[var(--text-muted)]">
                {groupBy === "module" ? "负责人" : "工时"}
              </span>
            </div>

            {/* 2-Row Calendar Strip */}
            <div style={{ width: totalWidth }} className="flex shrink-0 flex-col">
              <div className="flex h-6 border-b border-[var(--border-hairline)]">
                {monthSpans.map((span) => (
                  <div
                    key={span.key}
                    style={{ width: span.dayCount * dayWidth }}
                    className="flex shrink-0 items-center overflow-hidden border-r border-[var(--border-hairline)] px-2 text-[11px] font-semibold text-[var(--text-primary)]"
                  >
                    <span className="truncate">{span.label}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-1">
                {days.map((d, i) => {
                  const dom = d.date.getUTCDate();
                  const dow = d.date.getUTCDay();
                  let label = "";
                  if (zoom === "day") {
                    label = String(dom);
                  } else if (zoom === "week") {
                    if (dow === 1) label = `${dom}日`;
                  } else {
                    if (dom === 1 || dom === 15) label = `${dom}日`;
                  }

                  return (
                    <div
                      key={d.iso}
                      style={{ width: dayWidth }}
                      className={cn(
                        "relative flex shrink-0 items-center justify-center border-r border-[var(--border-hairline)]/60 font-mono-code text-[10px] tabular-nums",
                        d.isWeekend && "bg-[var(--weekend-bg)]",
                        i === todayIndex
                          ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                          : "text-[var(--text-muted)]"
                      )}
                    >
                      {label && <span className="whitespace-nowrap">{label}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Unified Body Row */}
          <div className="flex" style={{ height: totalBodyHeight }}>
            {/* Sticky Left Column (z-20 > bars z-10) */}
            <div
              style={{ width: LEFT_COL_W }}
              className="sticky left-0 z-20 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]"
            >
              {rows.map((row) => {
                const isRowHighlighted = highlightedRowKey === row.rowKey;

                if (row.kind === "module") {
                  return (
                    <div
                      key={row.rowKey}
                      style={{ height: ROW_HEIGHT }}
                      onClick={() => toggleModuleCollapse(row.id)}
                      className={cn(
                        "flex cursor-pointer select-none items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 px-3 transition-colors hover:bg-[var(--bg-hover)]",
                        isRowHighlighted && "ring-2 ring-inset ring-[var(--accent)]"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        {row.collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        )}
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="truncate">{row.name}</span>
                        <span className="shrink-0 font-mono-code text-[10px] font-normal text-[var(--text-muted)]">
                          {row.completedCount}/{row.taskCount}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono-code text-[11px] tabular-nums text-[var(--text-muted)]">
                        {row.percent}%
                      </span>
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
                      onClick={() => toggleAssigneeCollapse(row.assigneeKey)}
                      className={cn(
                        "flex cursor-pointer select-none items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3 transition-colors",
                        isDropTarget
                          ? "bg-[var(--accent-soft)] ring-2 ring-inset ring-[var(--accent)]"
                          : "bg-[var(--bg-subtle)]/75 hover:bg-[var(--bg-hover)]",
                        isRowHighlighted && "bg-[var(--accent-soft)] ring-2 ring-inset ring-[var(--accent)]"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {row.collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        )}
                        <Avatar name={row.name} color={row.avatarColor} size="xs" />
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {row.name}
                          </span>
                          <span className="shrink-0 font-mono-code text-[10px] text-[var(--text-muted)]">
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
                            className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {row.overloadedDays}天
                          </button>
                        )}
                        <span className="font-mono-code text-[10.5px] tabular-nums text-[var(--text-muted)]">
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
                            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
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
                      "flex cursor-pointer items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3 transition-colors",
                      groupBy === "module" && row.isSubtask && "pl-7",
                      groupBy === "assignee" && "pl-6",
                      isDropAssignee
                        ? "bg-[var(--accent-soft)]"
                        : hoveredTaskId === t.id
                          ? "bg-[var(--bg-hover)]"
                          : "bg-[var(--bg-sidebar)] hover:bg-[var(--bg-hover)]",
                      isRowHighlighted && "bg-[var(--accent-soft)] ring-2 ring-inset ring-[var(--accent)]"
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {groupBy === "module" && row.hasSubtasks && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleParentCollapse(t.id);
                            }}
                            title={row.parentCollapsed ? "展开子任务" : "折叠子任务"}
                            className="-ml-1 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            {row.parentCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        {t.isBlocked && (
                          <AlertOctagon className="h-3 w-3 shrink-0 text-rose-500" />
                        )}
                        <span className="shrink-0 font-mono-code text-[10px] text-[var(--text-muted)]">
                          {t.key}
                        </span>
                        <span
                          className={cn(
                            "truncate text-xs text-[var(--text-primary)]",
                            row.hasSubtasks && "font-medium"
                          )}
                        >
                          {t.title}
                        </span>
                        {groupBy === "module" && row.hasSubtasks && (
                          <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1 py-0.5 font-mono-code text-[9.5px] text-[var(--text-muted)]">
                            {t.progress.completed}/{t.progress.total}
                          </span>
                        )}
                      </div>

                      {groupBy === "assignee" && row.parentTask ? (
                        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                          <CornerDownRight className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectTask(row.parentTask!.id);
                            }}
                            title={`打开父任务详情：${row.parentTask.key} ${row.parentTask.title}`}
                            className="truncate text-left hover:text-[var(--text-primary)] hover:underline"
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
                            className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          >
                            <ListTree className="h-3 w-3" />
                          </button>
                        </div>
                      ) : groupBy === "assignee" && row.moduleName ? (
                        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: row.moduleColor ?? "#71717a" }}
                          />
                          <span className="truncate">{row.moduleName}</span>
                        </div>
                      ) : null}
                    </div>

                    {groupBy === "module" ? (
                      t.assignee ? (
                        <Avatar name={t.assignee.name} color={t.assignee.avatarColor} size="xs" />
                      ) : (
                        <span className="shrink-0 text-[10px] text-[var(--text-muted)]">—</span>
                      )
                    ) : (
                      <span className="shrink-0 font-mono-code text-[10.5px] tabular-nums text-[var(--text-muted)]">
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
                {days.map((d, i) => (
                  <div
                    key={d.iso}
                    style={{ width: dayWidth }}
                    className={cn(
                      "h-full shrink-0 border-r border-[var(--border-hairline)]/50",
                      d.isWeekend && "bg-[var(--weekend-bg)]",
                      i === todayIndex && "bg-[var(--accent-soft)]/50"
                    )}
                  />
                ))}
              </div>

              {/* Today Vertical Accent Line (behind opaque bars) */}
              {todayIndex >= 0 && todayIndex < days.length && (
                <div
                  style={{ left: todayIndex * dayWidth + dayWidth / 2 }}
                  className="pointer-events-none absolute bottom-0 top-0 z-[2] w-[1.5px] bg-[var(--accent)]/60"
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
                      "absolute left-0 right-0 border-b border-[var(--border-hairline)]/60 transition-colors",
                      !assigneeAttr && "pointer-events-none",
                      isGroupRow && "bg-[var(--bg-subtle)]/40",
                      isDropRow && "bg-[var(--accent-soft)]",
                      isRowHighlighted && "bg-[var(--accent-soft)]"
                    )}
                  />
                );
              })}

              {/* Collapsed Group Summary Bars (z-[8]) */}
              {rows.map((row, idx) => {
                if (row.kind === "module" && row.collapsed && row.summaryStart && row.summaryDue) {
                  const startOffset = diffDays(timelineStart, row.summaryStart);
                  const span = Math.max(1, diffDays(row.summaryStart, row.summaryDue) + 1);
                  return (
                    <div
                      key={`msum:${row.id}`}
                      onClick={() => toggleModuleCollapse(row.id)}
                      style={{
                        left: startOffset * dayWidth,
                        top: idx * ROW_HEIGHT + 10,
                        width: Math.max(40, span * dayWidth),
                        height: ROW_HEIGHT - 20,
                      }}
                      title={`${row.name}（${row.summaryStart} ~ ${row.summaryDue} · ${row.percent}%）· 点击展开`}
                      className={cn(
                        "orbit-card absolute z-[8] flex cursor-pointer items-center rounded-md px-2 text-[10.5px] font-medium text-[var(--text-primary)]",
                        dragState && "pointer-events-none"
                      )}
                    >
                      <span
                        className="mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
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
                            onClick={() => toggleAssigneeCollapse(row.assigneeKey)}
                            style={{
                              left: startOffset * dayWidth,
                              top: idx * ROW_HEIGHT + 11,
                              width: Math.max(14, span * dayWidth),
                              height: ROW_HEIGHT - 22,
                            }}
                            title={`${row.name} · ${sp.key}（${sp.start} ~ ${sp.due}）· 点击展开成员排期`}
                            className={cn(
                              "absolute z-[8] flex cursor-pointer items-center rounded border bg-[var(--bg-surface)] px-1.5 font-mono-code text-[9.5px] font-medium hover:border-[var(--border-strong)]",
                              dragState && "pointer-events-none",
                              sp.isBlocked
                                ? "border-rose-500/60 text-rose-600 dark:text-rose-400"
                                : sp.isDone
                                  ? "border-emerald-500/50 text-emerald-700 dark:text-emerald-400"
                                  : "border-[var(--accent-border)] text-[var(--text-primary)]"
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

              {/* SVG Dependency Arrows Layer (z-[5]) */}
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

                  const x1 = from.left + from.width;
                  const y1 = from.centerY;
                  const x2 = to.left;
                  const y2 = to.centerY;
                  const highlighted =
                    hoveredTaskId === dep.predecessorId || hoveredTaskId === dep.successorId;

                  const elbow = 12;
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

              {/* Draggable Opaque Task Bars (z-10, cleanly masks Today line behind text) */}
              {rows.map((row, idx) => {
                if (row.kind !== "task") return null;
                const t = row.task;
                const geo = taskGeometry.get(t.id);
                if (!geo) return null;

                const isDone = t.status.category === "DONE";
                const isTodo = t.status.category === "BACKLOG" || t.status.category === "TODO";
                const isDragging = dragState?.taskId === t.id;

                const barSurface = t.isBlocked
                  ? "bg-[var(--bg-surface)] border-rose-500/50 text-[var(--text-primary)]"
                  : isDone
                    ? "bg-[var(--bg-surface)] border-emerald-500/40 text-[var(--text-secondary)]"
                    : t.isOverdue
                      ? "bg-[var(--bg-surface)] border-amber-500/50 text-[var(--text-primary)]"
                      : t.subtaskCount > 0
                        ? "bg-[var(--bg-subtle)] border-[var(--border-strong)] text-[var(--text-primary)]"
                        : isTodo
                          ? "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-primary)]"
                          : "bg-[var(--accent)] border-[var(--accent)] text-white";

                const leftCapColor = t.isBlocked
                  ? "bg-rose-500"
                  : isDone
                    ? "bg-emerald-500"
                    : t.isOverdue
                      ? "bg-amber-500"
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
                      groupBy === "assignee"
                        ? "单击看详情 / 左右拖调期 / 上下拖改派负责人"
                        : "单击看详情 / 拖动调期"
                    }`}
                    className={cn(
                      "group absolute z-10 flex select-none items-center overflow-hidden rounded-md border px-2 text-[11px] font-medium shadow-xs transition-shadow",
                      canWrite ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                      barSurface,
                      leftCapColor && "pl-2.5",
                      isDragging && "z-[15] shadow-lg ring-2 ring-[var(--accent)]"
                    )}
                  >
                    {leftCapColor && (
                      <span className={cn("absolute inset-y-0 left-0 w-[3px]", leftCapColor)} />
                    )}

                    {canWrite && (
                      <div
                        onPointerDown={(e) => beginDrag(e, t, "resize-start", row.assigneeKey)}
                        className="absolute bottom-0 left-0 top-0 w-2 cursor-ew-resize hover:bg-black/10 dark:hover:bg-white/20"
                      />
                    )}

                    <span className="truncate">
                      <span className="font-mono-code text-[10px] opacity-80">{t.key}</span>{" "}
                      {t.title}
                    </span>

                    {canWrite && (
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

      {/* Floating Drag Preview Pill */}
      {dragState &&
        groupBy === "assignee" &&
        dragState.mode === "move" &&
        (dragState.targetAssigneeKey !== dragState.fromAssigneeKey ||
          dragState.deltaDays !== 0) && (
          <div
            style={{
              left: dragState.clientX + 14,
              top: dragState.clientY + 12,
            }}
            className="orbit-popover pointer-events-none fixed z-50 flex items-center gap-2 rounded-lg border border-[var(--accent-border)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
          >
            <span className="font-mono-code text-[11px] text-[var(--accent)]">{dragState.key}</span>
            <span className="max-w-[160px] truncate">{dragState.title}</span>
            {dragState.targetAssigneeKey !== dragState.fromAssigneeKey && (
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                → {userNameByKey.get(dragState.targetAssigneeKey) ?? "新成员"}
              </span>
            )}
            {dragState.deltaDays !== 0 && !dragState.overAssigneeHeader && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                {dragState.deltaDays > 0 ? `+${dragState.deltaDays}` : dragState.deltaDays} 天
              </span>
            )}
          </div>
        )}
    </div>
  );
}
