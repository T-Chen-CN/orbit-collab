"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  ArrowUpRight,
  Calendar,
  Check,
  Keyboard,
  Layers,
  LayoutGrid,
  ListFilter,
  LocateFixed,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import { ApiClientError, tasksApi } from "@/client/api";
import { PriorityBadge } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  SegmentedControl,
  Select,
  Spinner,
  Text,
  hasOpenOverlay,
  registerOverlay,
} from "@/design-system";
import {
  GRAPH_MODULE_HEADER_HEIGHT,
  GRAPH_MODULE_PAD_BOTTOM,
  GRAPH_MODULE_PAD_X,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  GRAPH_UNASSIGNED_MODULE_KEY,
  buildDependencyEdgePath,
  buildRoundedOrthogonalPath,
  computeBlockerImpact,
  computeDependencyGraphLayout,
  extractShortMilestoneTag,
  filterGraphScopeTasks,
  getGraphTaskCompletionBucket,
  traceDependencyChain,
  type DependencyGraphLayout,
  type GraphCompletionBucket,
  type GraphLayoutMode,
  type GraphModuleGroup,
  type GraphModuleInput,
} from "@/shared/graph-layout";
import { computeElkDependencyGraphLayout } from "./elk-graph-layout";
import type {
  DependencyItem,
  Priority,
  ProjectWorkspaceData,
  TaskItem,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";
import { canRoleEditTask, cn } from "@/shared/utils";

type ScopeMode = "linked" | "all";

const ALL_COMPLETION_BUCKETS: GraphCompletionBucket[] = ["not_started", "in_progress", "done"];
const LAYOUT_MODE_STORAGE_KEY = "orbit.graph.layoutMode";
const MAX_UNDO_HISTORY = 30;

const COMPLETION_BUCKET_OPTIONS: {
  value: GraphCompletionBucket;
  label: string;
  dotClass: string;
}[] = [
  { value: "not_started", label: "未开始", dotClass: "border border-strong bg-surface" },
  { value: "in_progress", label: "进行中", dotClass: "bg-accent" },
  { value: "done", label: "已完成", dotClass: "bg-success-solid" },
];

type GraphUndoAction =
  | {
      actionId: string;
      type: "DELETE_TASK";
      restoreToken: string;
      taskId: string;
      taskKey: string;
      taskTitle: string;
    }
  | {
      actionId: string;
      type: "CREATE_TASK";
      taskId: string;
      taskKey: string;
      taskTitle: string;
      previousSelectedId: string | null;
    }
  | {
      actionId: string;
      type: "MOVE_NODES";
      label: string;
      prevOffsets: Record<string, { x: number; y: number }>;
    };

function makeUndoActionId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toUpperCase();
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/**
 * Safely converts a 6-digit hex color (e.g. `#7c3aed`) into an `rgba(r, g, b, alpha)` string
 * so module containers and tinted badges render crisply across light and dark themes.
 */
function hexWithAlpha(hex: string | undefined | null, alpha: number): string {
  const clean = (hex || "").trim();
  const match = /^#([0-9a-fA-F]{6})$/.exec(clean);
  if (!match) {
    return `rgba(100, 116, 139, ${alpha})`;
  }
  const intVal = parseInt(match[1], 16);
  const r = (intVal >> 16) & 255;
  const g = (intVal >> 8) & 255;
  const b = intVal & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

interface ViewportTransform {
  tx: number;
  ty: number;
  scale: number;
}

const MIN_SCALE = 0.15;
const MAX_SCALE = 1.85;
const READABLE_INITIAL_SCALE = 0.85;
const MINIMAP_W = 192;
const MINIMAP_H = 120;
const MINIMAP_PAD = 10;

function clampScale(s: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
}

export function DependencyGraphView({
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
  onToast: (toast: Omit<ToastItem, "id">) => void;
}) {
  const { milestones, modules, statuses, tasks, dependencies } = workspace;
  const canWrite = currentUser.role !== "VIEWER";
  const isAdmin = currentUser.role === "ADMIN";
  const assignableUsers = useMemo(
    () => users.filter((u) => u.role !== "VIEWER" && !u.isDisabled),
    [users]
  );

  const [scopeMode, setScopeMode] = useState<ScopeMode>(() =>
    dependencies.length > 0 ? "linked" : "all"
  );
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>(() => {
    if (modules.length === 0) return "dag";
    if (typeof window !== "undefined") {
      try {
        const saved = window.localStorage.getItem(LAYOUT_MODE_STORAGE_KEY);
        if (saved === "dag" || saved === "module") return saved;
      } catch {
        // Ignore storage read errors
      }
    }
    return "module";
  });

  const handleLayoutModeChange = useCallback((nextMode: GraphLayoutMode) => {
    setLayoutMode(nextMode);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(LAYOUT_MODE_STORAGE_KEY, nextMode);
      } catch {
        // Ignore storage write errors
      }
    }
  }, []);

  const [selectedBuckets, setSelectedBuckets] = useState<GraphCompletionBucket[]>(
    () => ALL_COMPLETION_BUCKETS
  );
  const [selectedModuleIds, setSelectedModuleIds] = useState<string[]>([]);
  const [includeCrossModuleContext, setIncludeCrossModuleContext] = useState(false);
  const [moduleFilterOpen, setModuleFilterOpen] = useState(false);
  const [moduleSearch, setModuleSearch] = useState("");
  const moduleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modulePanelRef = useRef<HTMLDivElement | null>(null);

  const [filterAssignee, setFilterAssignee] = useState("");
  const [onlyBlockerChain, setOnlyBlockerChain] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const filterPanelRef = useRef<HTMLDivElement | null>(null);
  const [search, setSearch] = useState("");

  // Undo history stack (scoped to current project session)
  const [undoStack, setUndoStack] = useState<GraphUndoAction[]>([]);
  const undoStackRef = useRef<GraphUndoAction[]>(undoStack);
  undoStackRef.current = undoStack;
  const [undoing, setUndoing] = useState(false);
  const undoBusyRef = useRef(false);

  // Quick Create Task modal state (shortcut N / C)
  const [createOpen, setCreateOpen] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [ctTitle, setCtTitle] = useState("");
  const [ctModuleId, setCtModuleId] = useState("");
  const [ctStatusId, setCtStatusId] = useState("");
  const [ctAssigneeId, setCtAssigneeId] = useState("");
  const [ctPriority, setCtPriority] = useState<Priority>("MEDIUM");
  const [ctRoleTag, setCtRoleTag] = useState("");
  const [ctHours, setCtHours] = useState("8");
  const [ctPredecessorId, setCtPredecessorId] = useState("");

  // Delete confirmation modal (ONLY shown when selected task has subtasks)
  const [confirmDeleteTask, setConfirmDeleteTask] = useState<{
    task: TaskItem;
    subtaskCount: number;
  } | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const deleteBusyRef = useRef(false);

  useEffect(() => {
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setSelectedModuleIds([]);
    setIncludeCrossModuleContext(false);
    setModuleFilterOpen(false);
    setModuleSearch("");
    setFilterAssignee("");
    setOnlyBlockerChain(false);
    setFilterOpen(false);
    setSearch("");
    setUndoStack([]);
    setConfirmDeleteTask(null);
    setCreateOpen(false);
  }, [workspace.project.id]);

  useEffect(() => {
    if (!moduleFilterOpen) return;
    const releaseOverlay = registerOverlay({
      id: "graph-module-filter-popover",
      onEscape: () => setModuleFilterOpen(false),
      lockScroll: false,
    });
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (moduleTriggerRef.current?.contains(target) || modulePanelRef.current?.contains(target)) {
        return;
      }
      setModuleFilterOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      releaseOverlay();
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [moduleFilterOpen]);

  useEffect(() => {
    if (!filterOpen) return;
    const releaseOverlay = registerOverlay({
      id: "graph-filter-popover",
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

  // Interactive focus & dragging state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [customOffsets, setCustomOffsets] = useState<Record<string, { x: number; y: number }>>({});
  const customOffsetsRef = useRef<Record<string, { x: number; y: number }>>(customOffsets);
  customOffsetsRef.current = customOffsets;
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const [viewport, setViewport] = useState<ViewportTransform>({ tx: 40, ty: 40, scale: 0.85 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 1000, h: 640 });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const viewportStateRef = useRef<ViewportTransform>(viewport);
  viewportStateRef.current = viewport;
  const organizeRafRef = useRef<number | null>(null);

  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    return () => {
      if (organizeRafRef.current !== null) cancelAnimationFrame(organizeRafRef.current);
    };
  }, []);

  const milestonesMap = useMemo(() => {
    const map = new Map<string, { name: string; position: number; shortTag: string | null }>();
    for (const ms of milestones) {
      map.set(ms.id, {
        name: ms.name,
        position: ms.position,
        shortTag: extractShortMilestoneTag(ms.name),
      });
    }
    return map;
  }, [milestones]);

  const modulesMap = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        color: string;
        position: number;
        milestoneId: string | null;
        milestoneName: string | null;
        shortMilestoneTag: string | null;
      }
    >();
    for (const m of modules) {
      const ms = m.milestoneId ? milestonesMap.get(m.milestoneId) : undefined;
      map.set(m.id, {
        id: m.id,
        name: m.name,
        color: m.color,
        position: m.position,
        milestoneId: m.milestoneId,
        milestoneName: ms?.name ?? null,
        shortMilestoneTag: ms?.shortTag ?? null,
      });
    }
    return map;
  }, [milestonesMap, modules]);

  const graphModuleInputs = useMemo<GraphModuleInput[]>(
    () =>
      modules.map((m) => {
        const ms = m.milestoneId ? milestonesMap.get(m.milestoneId) : undefined;
        return {
          id: m.id,
          name: m.name,
          color: m.color,
          position: m.position,
          milestoneId: m.milestoneId,
          milestoneName: ms?.name ?? null,
          milestonePosition: ms?.position ?? null,
        };
      }),
    [milestonesMap, modules]
  );

  const taskById = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of tasks) map.set(t.id, t);
    return map;
  }, [tasks]);

  const directSubtaskCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      if (!t.parentId) continue;
      map.set(t.parentId, (map.get(t.parentId) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  // Global blocker impact across all project tasks
  const blockerImpact = useMemo(
    () => computeBlockerImpact(tasks, dependencies),
    [tasks, dependencies]
  );

  const blockerChainNodeIds = useMemo(() => {
    const set = new Set<string>(blockerImpact.impactedTaskIds);
    for (const t of tasks) {
      if (t.isBlocked && t.status.category !== "DONE") {
        set.add(t.id);
      }
    }
    return set;
  }, [blockerImpact.impactedTaskIds, tasks]);

  const selectedBucketSet = useMemo(() => new Set(selectedBuckets), [selectedBuckets]);
  const isCompletionFiltered = selectedBucketSet.size < ALL_COMPLETION_BUCKETS.length;

  const assigneeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tasks) {
      if (t.assignee) map.set(t.assignee.id, t.assignee.name);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }, [tasks]);

  // Live completion & per-module task counts across all eligible graph nodes
  const { completionCounts, moduleTaskCounts, unassignedTaskCount } = useMemo(() => {
    const counts: Record<GraphCompletionBucket, number> = {
      not_started: 0,
      in_progress: 0,
      done: 0,
    };
    const byModule = new Map<string, number>();
    let unassigned = 0;
    const { visibleTasks: allEligible } = filterGraphScopeTasks(tasks, dependencies);
    for (const t of allEligible) {
      counts[getGraphTaskCompletionBucket(t)] += 1;
      if (t.moduleId && modulesMap.has(t.moduleId)) {
        byModule.set(t.moduleId, (byModule.get(t.moduleId) ?? 0) + 1);
      } else {
        unassigned += 1;
      }
    }
    return {
      completionCounts: counts,
      moduleTaskCounts: byModule,
      unassignedTaskCount: unassigned,
    };
  }, [dependencies, modulesMap, tasks]);

  const selectedModuleSet = useMemo(() => new Set(selectedModuleIds), [selectedModuleIds]);
  const hasModuleFilter = selectedModuleIds.length > 0;

  // Hierarchical WBS Milestone -> Module structure for the dedicated Module Filter Popover
  const wbsModuleFilterGroups = useMemo(() => {
    const sortedMilestones = [...milestones].sort((a, b) => a.position - b.position);
    const sortedModules = [...modules].sort((a, b) => a.position - b.position);
    const groups: {
      key: string;
      title: string;
      shortTag: string | null;
      items: { id: string; name: string; color: string; count: number }[];
    }[] = [];

    for (const ms of sortedMilestones) {
      const msMods = sortedModules.filter((m) => m.milestoneId === ms.id);
      if (msMods.length === 0) continue;
      groups.push({
        key: `ms:${ms.id}`,
        title: ms.name,
        shortTag: extractShortMilestoneTag(ms.name),
        items: msMods.map((m) => ({
          id: m.id,
          name: m.name,
          color: m.color,
          count: moduleTaskCounts.get(m.id) ?? 0,
        })),
      });
    }

    const orphanMods = sortedModules.filter(
      (m) => !m.milestoneId || !milestonesMap.has(m.milestoneId)
    );
    if (orphanMods.length > 0) {
      groups.push({
        key: "ms:__orphan__",
        title: sortedMilestones.length > 0 ? "未绑定里程碑模块" : "功能模块",
        shortTag: null,
        items: orphanMods.map((m) => ({
          id: m.id,
          name: m.name,
          color: m.color,
          count: moduleTaskCounts.get(m.id) ?? 0,
        })),
      });
    }

    if (unassignedTaskCount > 0) {
      groups.push({
        key: "ms:__unassigned__",
        title: "未归属任务",
        shortTag: null,
        items: [
          {
            id: GRAPH_UNASSIGNED_MODULE_KEY,
            name: "未归属模块",
            color: "#64748b",
            count: unassignedTaskCount,
          },
        ],
      });
    }

    return groups;
  }, [milestones, milestonesMap, moduleTaskCounts, modules, unassignedTaskCount]);

  const filteredWbsModuleGroups = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    if (!q) return wbsModuleFilterGroups;
    return wbsModuleFilterGroups
      .map((g) => {
        if (
          g.title.toLowerCase().includes(q) ||
          (g.shortTag?.toLowerCase().includes(q) ?? false)
        ) {
          return g;
        }
        const matchedItems = g.items.filter((item) => item.name.toLowerCase().includes(q));
        return matchedItems.length > 0 ? { ...g, items: matchedItems } : null;
      })
      .filter((g): g is NonNullable<typeof g> => g !== null);
  }, [moduleSearch, wbsModuleFilterGroups]);

  const moduleFilterSummary = useMemo(() => {
    if (selectedModuleIds.length === 0) return null;
    if (selectedModuleIds.length === 1) {
      const id = selectedModuleIds[0];
      if (id === GRAPH_UNASSIGNED_MODULE_KEY) {
        return { label: "未归属模块", color: "#64748b" };
      }
      const mod = modulesMap.get(id);
      if (mod) {
        return {
          label: mod.shortMilestoneTag ? `${mod.shortMilestoneTag} · ${mod.name}` : mod.name,
          color: mod.color,
        };
      }
    }
    // Check if selection matches a single entire Milestone group!
    for (const g of wbsModuleFilterGroups) {
      if (
        g.items.length > 1 &&
        g.items.length === selectedModuleIds.length &&
        g.items.every((item) => selectedModuleSet.has(item.id))
      ) {
        return {
          label: g.shortTag || g.title,
          color: g.items[0]?.color ?? "#2563eb",
        };
      }
    }
    return { label: `已选 ${selectedModuleIds.length} 个模块`, color: null };
  }, [modulesMap, selectedModuleIds, selectedModuleSet, wbsModuleFilterGroups]);

  function toggleModuleId(id: string) {
    setSelectedModuleIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleMilestoneModuleGroup(itemIds: string[]) {
    setSelectedModuleIds((prev) => {
      const set = new Set(prev);
      const allSelected = itemIds.every((id) => set.has(id));
      if (allSelected) {
        return prev.filter((id) => !itemIds.includes(id));
      }
      const next = [...prev];
      for (const id of itemIds) {
        if (!set.has(id)) next.push(id);
      }
      return next;
    });
  }

  const activeOtherFilterCount =
    (isCompletionFiltered ? 1 : 0) +
    (filterAssignee ? 1 : 0) +
    (onlyBlockerChain ? 1 : 0);
  const activeFilterCount = activeOtherFilterCount + (hasModuleFilter ? 1 : 0);

  function toggleCompletionBucket(bucket: GraphCompletionBucket) {
    setSelectedBuckets((prev) =>
      prev.includes(bucket)
        ? prev.filter((b) => b !== bucket)
        : ALL_COMPLETION_BUCKETS.filter((b) => b === bucket || prev.includes(b))
    );
  }

  function resetAllFilters() {
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setSelectedModuleIds([]);
    setFilterAssignee("");
    setOnlyBlockerChain(false);
  }

  const effectiveLayoutMode: GraphLayoutMode =
    modules.length === 0 ? "dag" : layoutMode;

  // Smart filtering: excludes pure parent containers, strictly respects completion buckets,
  // supports multi-select WBS modules, and lets the user toggle 1-hop cross-module context neighbors
  const { visibleTasks, contextOnlyIds } = useMemo(
    () =>
      filterGraphScopeTasks(tasks, dependencies, {
        moduleIds: hasModuleFilter ? selectedModuleSet : undefined,
        includeCrossModuleContext,
        assigneeId: filterAssignee || undefined,
        completionBuckets: isCompletionFiltered ? selectedBucketSet : undefined,
        onlyBlockerChain,
        blockerChainNodeIds,
      }),
    [
      blockerChainNodeIds,
      dependencies,
      filterAssignee,
      hasModuleFilter,
      includeCrossModuleContext,
      isCompletionFiltered,
      onlyBlockerChain,
      selectedBucketSet,
      selectedModuleSet,
      tasks,
    ]
  );

  // ELK Layered async layout (supports both flat global DAG and WBS Module compound partition)
  const [elkLayout, setElkLayout] = useState<DependencyGraphLayout | null>(null);
  const [layoutPending, setLayoutPending] = useState(true);
  const layoutSeqRef = useRef(0);
  const lastFittedKeyRef = useRef<string | null>(null);

  const sortedModuleFilterKey = useMemo(
    () => [...selectedModuleIds].sort().join(","),
    [selectedModuleIds]
  );
  const layoutFilterKey = `${workspace.project.id}|${effectiveLayoutMode}|${scopeMode}|${selectedBuckets.join(",")}|${sortedModuleFilterKey}|${includeCrossModuleContext ? "ctx1" : "ctx0"}|${filterAssignee}|${onlyBlockerChain ? "1" : "0"}`;

  useEffect(() => {
    const seq = ++layoutSeqRef.current;
    let cancelled = false;

    if (visibleTasks.length === 0) {
      const empty = computeDependencyGraphLayout([], [], {
        includeIsolated: scopeMode === "all",
        layoutMode: effectiveLayoutMode,
        modules: graphModuleInputs,
      });
      setElkLayout(empty);
      setLayoutPending(false);
      return;
    }

    setLayoutPending(true);
    void computeElkDependencyGraphLayout(visibleTasks, dependencies, {
      includeIsolated: scopeMode === "all",
      layoutMode: effectiveLayoutMode,
      modules: graphModuleInputs,
    })
      .then((res) => {
        if (cancelled || seq !== layoutSeqRef.current) return;
        setElkLayout(res);
        setLayoutPending(false);
      })
      .catch(() => {
        if (cancelled || seq !== layoutSeqRef.current) return;
        setElkLayout(
          computeDependencyGraphLayout(visibleTasks, dependencies, {
            includeIsolated: scopeMode === "all",
            layoutMode: effectiveLayoutMode,
            modules: graphModuleInputs,
          })
        );
        setLayoutPending(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dependencies, effectiveLayoutMode, graphModuleInputs, scopeMode, visibleTasks]);

  const layout = useMemo<DependencyGraphLayout>(
    () =>
      elkLayout ?? {
        nodes: new Map(),
        orderedNodeIds: [],
        edges: [],
        edgeWaypoints: new Map(),
        edgeRoutes: new Map(),
        moduleGroups: [],
        linkedCount: 0,
        isolatedCount: 0,
        isolatedSectionY: null,
        bounds: { minX: 0, minY: 0, maxX: 800, maxY: 480, width: 800, height: 480 },
      },
    [elkLayout]
  );

  // Accurate linked count for toolbar tab badge even while ELK is computing
  const linkedTasksCount = useMemo(() => {
    const visIds = new Set(visibleTasks.map((t) => t.id));
    const linked = new Set<string>();
    for (const d of dependencies) {
      if (
        d.predecessorId !== d.successorId &&
        visIds.has(d.predecessorId) &&
        visIds.has(d.successorId)
      ) {
        linked.add(d.predecessorId);
        linked.add(d.successorId);
      }
    }
    return linked.size;
  }, [dependencies, visibleTasks]);

  // Merge base layout positions with temporary user-dragged overrides
  const nodePositions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    for (const [id, pos] of layout.nodes.entries()) {
      const custom = customOffsets[id];
      map.set(id, custom ? { x: custom.x, y: custom.y } : { x: pos.x, y: pos.y });
    }
    return map;
  }, [customOffsets, layout.nodes]);

  // Dynamically expand WBS module containers if a user drags a child card outside initial bounds
  const renderedModuleGroups = useMemo<GraphModuleGroup[]>(() => {
    const groups = layout.moduleGroups;
    if (!groups || groups.length === 0) return [];
    if (Object.keys(customOffsets).length === 0) return groups;

    return groups.map((group) => {
      let minX = group.x;
      let minY = group.y;
      let maxX = group.x + group.width;
      let maxY = group.y + group.height;

      for (const id of layout.orderedNodeIds) {
        const t = taskById.get(id);
        if (!t) continue;
        const belongs =
          group.moduleId === null
            ? !t.moduleId || !modulesMap.has(t.moduleId)
            : t.moduleId === group.moduleId;
        if (!belongs) continue;
        const pos = nodePositions.get(id);
        if (!pos) continue;
        if (pos.x - GRAPH_MODULE_PAD_X < minX) minX = pos.x - GRAPH_MODULE_PAD_X;
        if (pos.y - GRAPH_MODULE_HEADER_HEIGHT < minY) {
          minY = pos.y - GRAPH_MODULE_HEADER_HEIGHT;
        }
        if (pos.x + GRAPH_NODE_WIDTH + GRAPH_MODULE_PAD_X > maxX) {
          maxX = pos.x + GRAPH_NODE_WIDTH + GRAPH_MODULE_PAD_X;
        }
        if (pos.y + GRAPH_NODE_HEIGHT + GRAPH_MODULE_PAD_BOTTOM > maxY) {
          maxY = pos.y + GRAPH_NODE_HEIGHT + GRAPH_MODULE_PAD_BOTTOM;
        }
      }

      return {
        ...group,
        x: minX,
        y: minY,
        width: Math.max(group.width, maxX - minX),
        height: Math.max(group.height, maxY - minY),
      };
    });
  }, [customOffsets, layout.moduleGroups, layout.orderedNodeIds, modulesMap, nodePositions, taskById]);

  // Current bounding box including module containers and any dragged nodes
  const currentBounds = useMemo(() => {
    if (nodePositions.size === 0 && renderedModuleGroups.length === 0) return layout.bounds;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const g of renderedModuleGroups) {
      if (g.x < minX) minX = g.x;
      if (g.y < minY) minY = g.y;
      if (g.x + g.width > maxX) maxX = g.x + g.width;
      if (g.y + g.height > maxY) maxY = g.y + g.height;
    }
    for (const pos of nodePositions.values()) {
      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.x + GRAPH_NODE_WIDTH > maxX) maxX = pos.x + GRAPH_NODE_WIDTH;
      if (pos.y + GRAPH_NODE_HEIGHT > maxY) maxY = pos.y + GRAPH_NODE_HEIGHT;
    }
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }, [layout.bounds, nodePositions, renderedModuleGroups]);

  // Click-locked deep chain focus (NEVER triggered by casual hover so canvas never flickers)
  const lockedFocusId =
    selectedNodeId && nodePositions.has(selectedNodeId) ? selectedNodeId : null;
  const selectedTask = lockedFocusId ? taskById.get(lockedFocusId) ?? null : null;

  const selectedChain = useMemo(
    () => (lockedFocusId ? traceDependencyChain(lockedFocusId, layout.edges) : null),
    [layout.edges, lockedFocusId]
  );

  // Gentle 1-hop hover highlight (only boosts directly adjacent edges, never dims the canvas)
  const hoveredEdgeIds = useMemo(() => {
    if (!hoveredNodeId || lockedFocusId) return null;
    const set = new Set<string>();
    for (const e of layout.edges) {
      if (e.predecessorId === hoveredNodeId || e.successorId === hoveredNodeId) {
        set.add(e.id);
      }
    }
    return set.size > 0 ? set : null;
  }, [hoveredNodeId, layout.edges, lockedFocusId]);

  // Search matches (also matches module name and milestone tag!)
  const searchMatchedIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    for (const id of layout.orderedNodeIds) {
      const t = taskById.get(id);
      if (!t) continue;
      const mod = t.moduleId ? modulesMap.get(t.moduleId) : undefined;
      if (
        t.key.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        (t.assignee?.name.toLowerCase().includes(q) ?? false) ||
        (mod?.name.toLowerCase().includes(q) ?? false) ||
        (mod?.milestoneName?.toLowerCase().includes(q) ?? false)
      ) {
        set.add(id);
      }
    }
    return set;
  }, [layout.orderedNodeIds, modulesMap, search, taskById]);

  const hasCustomOffsets = Object.keys(customOffsets).length > 0;

  const pushUndoAction = useCallback((action: GraphUndoAction) => {
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), action]);
  }, []);

  const executeUndoAction = useCallback(async (targetActionId?: string) => {
    if (undoBusyRef.current) return;
    const stack = undoStackRef.current;
    if (stack.length === 0) {
      if (!targetActionId) {
        onToastRef.current({ title: "当前没有可撤回的画布操作" });
      }
      return;
    }

    let index = stack.length - 1;
    if (targetActionId) {
      index = stack.findIndex((item) => item.actionId === targetActionId);
      if (index === -1) return;
    }
    const action = stack[index];

    undoBusyRef.current = true;
    setUndoing(true);

    try {
      if (action.type === "MOVE_NODES") {
        if (organizeRafRef.current !== null) {
          cancelAnimationFrame(organizeRafRef.current);
          organizeRafRef.current = null;
        }
        setCustomOffsets(action.prevOffsets);
        setUndoStack((prev) => prev.filter((item) => item.actionId !== action.actionId));
        onToastRef.current({
          title: `已撤回：${action.label}`,
          variant: "success",
        });
      } else if (action.type === "DELETE_TASK") {
        const restored = await tasksApi.restore(action.restoreToken);
        setUndoStack((prev) => prev.filter((item) => item.actionId !== action.actionId));
        await onRefreshRef.current();
        setSelectedNodeId(restored.taskId);
        onToastRef.current({
          title: `已撤回删除，无损恢复 ${restored.key}`,
          description:
            restored.restoredDependencyCount > 0
              ? `已同步还原「${restored.title}」及 ${restored.restoredDependencyCount} 条前后置依赖连线。`
              : `任务「${restored.title}」已按原编号完整恢复。`,
          variant: "success",
        });
      } else if (action.type === "CREATE_TASK") {
        await tasksApi.delete(action.taskId);
        setUndoStack((prev) => prev.filter((item) => item.actionId !== action.actionId));
        await onRefreshRef.current();
        setSelectedNodeId(action.previousSelectedId);
        onToastRef.current({
          title: `已撤回新建任务 ${action.taskKey}`,
          variant: "success",
        });
      }
    } catch (err) {
      const isTerminalError =
        err instanceof ApiClientError &&
        (err.status === 400 || err.status === 404 || err.status === 409 || err.status === 410);
      if (isTerminalError) {
        setUndoStack((prev) => prev.filter((item) => item.actionId !== action.actionId));
      }
      onToastRef.current({
        title: err instanceof Error ? err.message : "撤回操作失败",
        description: isTerminalError ? undefined : "已保留撤回记录，网络恢复后可再次按 ⌘Z 重试。",
        variant: "error",
      });
    } finally {
      undoBusyRef.current = false;
      setUndoing(false);
    }
  }, []);

  // Open context-aware Quick Create Task Modal (shortcut N / C or toolbar / module header button)
  const openCreateTaskModal = useCallback(
    (preset?: { moduleId?: string | null; predecessorId?: string | null }) => {
      if (!canWrite) {
        onToastRef.current({
          title: "当前账号为只读观察者，无新建任务权限",
          variant: "error",
        });
        return;
      }

      const defaultStatus = statuses.find((s) => s.isDefault) ?? statuses[0];
      const singleSelectedModule =
        selectedModuleIds.length === 1 && selectedModuleIds[0] !== GRAPH_UNASSIGNED_MODULE_KEY
          ? selectedModuleIds[0]
          : "";
      const preferredModuleId =
        preset?.moduleId !== undefined
          ? preset.moduleId || ""
          : selectedTask?.moduleId || singleSelectedModule || modules[0]?.id || "";
      const preferredPredecessorId =
        preset?.predecessorId !== undefined
          ? preset.predecessorId || ""
          : selectedTask?.id || "";

      const candidateAssigneeId = filterAssignee || selectedTask?.assigneeId || "";
      const safeAdminAssigneeId = assignableUsers.some((u) => u.id === candidateAssigneeId)
        ? candidateAssigneeId
        : "";

      setCtTitle("");
      setCtModuleId(preferredModuleId);
      setCtStatusId(defaultStatus?.id ?? "");
      setCtAssigneeId(isAdmin ? safeAdminAssigneeId : currentUser.id);
      setCtPriority("MEDIUM");
      setCtRoleTag("");
      setCtHours("8");
      setCtPredecessorId(preferredPredecessorId);
      setCreateOpen(true);
    },
    [
      assignableUsers,
      canWrite,
      currentUser.id,
      filterAssignee,
      isAdmin,
      modules,
      selectedModuleIds,
      selectedTask,
      statuses,
    ]
  );

  const performDeleteTask = useCallback(
    async (task: TaskItem) => {
      if (deleteBusyRef.current) return;
      deleteBusyRef.current = true;
      setDeletingTask(true);
      try {
        const res = await tasksApi.delete(task.id);
        setConfirmDeleteTask(null);
        setSelectedNodeId((prev) => (prev === task.id ? null : prev));
        await onRefreshRef.current();

        if (res.restoreToken) {
          const actionId = makeUndoActionId();
          pushUndoAction({
            actionId,
            type: "DELETE_TASK",
            restoreToken: res.restoreToken,
            taskId: task.id,
            taskKey: res.key,
            taskTitle: task.title,
          });
          onToastRef.current({
            title: `已删除任务 ${res.key}「${task.title}」`,
            description: "按 ⌘Z / Ctrl+Z 或点击右侧按钮可无损恢复原编号与依赖连线",
            variant: "default",
            actionLabel: "撤回 (⌘Z)",
            onAction: () => {
              void executeUndoAction(actionId);
            },
          });
        } else {
          onToastRef.current({
            title: `已删除任务 ${task.key}`,
            variant: "success",
          });
        }
      } catch (err) {
        onToastRef.current({
          title: err instanceof Error ? err.message : "删除任务失败",
          variant: "error",
        });
      } finally {
        deleteBusyRef.current = false;
        setDeletingTask(false);
      }
    },
    [executeUndoAction, pushUndoAction]
  );

  const requestDeleteSelectedTask = useCallback(
    (targetTask?: TaskItem | null) => {
      const task = targetTask ?? selectedTask;
      if (!task) {
        onToastRef.current({
          title: "请先在画布中点击选中要删除的任务节点",
        });
        return;
      }
      if (!canRoleEditTask(currentUser.role, currentUser.id, task.assigneeId)) {
        onToastRef.current({
          title: "权限不足：仅管理员或该任务负责人可删除此任务",
          variant: "error",
        });
        return;
      }

      const childCount = Math.max(
        task.subtaskCount,
        directSubtaskCounts.get(task.id) ?? 0
      );
      if (childCount > 0) {
        setConfirmDeleteTask({ task, subtaskCount: childCount });
        return;
      }

      void performDeleteTask(task);
    },
    [currentUser.id, currentUser.role, directSubtaskCounts, performDeleteTask, selectedTask]
  );

  async function handleCreateGraphTask(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite || creatingTask) return;
    const trimmedTitle = ctTitle.trim();
    if (!trimmedTitle) {
      onToast({ title: "请填写任务标题", variant: "error" });
      return;
    }
    const parsedHours = Number(ctHours);
    if (!Number.isFinite(parsedHours) || parsedHours < 0.1 || parsedHours > 10000) {
      onToast({ title: "预估工时须在 0.1 ~ 10000 小时之间", variant: "error" });
      return;
    }

    setCreatingTask(true);
    const prevSelected = lockedFocusId;
    try {
      const effectiveAssigneeId = isAdmin ? ctAssigneeId || null : currentUser.id;
      const createdRes = await tasksApi.create({
        projectId: workspace.project.id,
        moduleId: ctModuleId || null,
        statusId: ctStatusId || null,
        assigneeId: effectiveAssigneeId,
        title: trimmedTitle,
        priority: ctPriority,
        roleTag: ctRoleTag.trim() || null,
        estimatedHours: parsedHours,
      });

      const createdTask = createdRes.task;
      let linkedPredKey: string | null = null;

      if (ctPredecessorId) {
        try {
          await tasksApi.addDependency({
            predecessorId: ctPredecessorId,
            successorId: createdTask.id,
          });
          linkedPredKey = taskById.get(ctPredecessorId)?.key ?? null;
        } catch (depErr) {
          onToast({
            title: `任务 ${createdTask.key} 已创建，但建立前置连线失败`,
            description: depErr instanceof Error ? depErr.message : undefined,
            variant: "error",
          });
        }
      }

      if (!ctPredecessorId && scopeMode === "linked") {
        setScopeMode("all");
      }

      setCreateOpen(false);
      await onRefresh();
      setSelectedNodeId(createdTask.id);

      const actionId = makeUndoActionId();
      pushUndoAction({
        actionId,
        type: "CREATE_TASK",
        taskId: createdTask.id,
        taskKey: createdTask.key,
        taskTitle: createdTask.title,
        previousSelectedId: prevSelected,
      });

      onToast({
        title: linkedPredKey
          ? `已创建 ${createdTask.key} 并连线在 ${linkedPredKey} 之后`
          : `已创建任务 ${createdTask.key}「${createdTask.title}」`,
        variant: "success",
        actionLabel: "撤回 (⌘Z)",
        onAction: () => {
          void executeUndoAction(actionId);
        },
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "创建任务失败",
        variant: "error",
      });
    } finally {
      setCreatingTask(false);
    }
  }

  // Measure viewport container size
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ w: rect.width, h: rect.height });
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitToBounds = useCallback(
    (boundsToFit = currentBounds, options?: { readableFloor?: number }) => {
      const el = viewportRef.current;
      const vw = el?.clientWidth || viewportSize.w || 1000;
      const vh = el?.clientHeight || viewportSize.h || 640;
      const pad = 64;
      const scaleX = (vw - pad * 2) / Math.max(1, boundsToFit.width);
      const scaleY = (vh - pad * 2) / Math.max(1, boundsToFit.height);
      const fitScale = Math.min(1, scaleX, scaleY);
      const floor = options?.readableFloor;

      if (floor && fitScale < floor) {
        const nextScale = clampScale(floor);
        const tx = Math.round(pad - boundsToFit.minX * nextScale);
        const ty = Math.round(
          boundsToFit.height * nextScale < vh - pad * 2
            ? (vh - boundsToFit.height * nextScale) / 2 - boundsToFit.minY * nextScale
            : pad - boundsToFit.minY * nextScale
        );
        setViewport({ tx, ty, scale: nextScale });
        return;
      }

      const nextScale = clampScale(fitScale);
      const tx = Math.round(
        (vw - boundsToFit.width * nextScale) / 2 - boundsToFit.minX * nextScale
      );
      const ty = Math.round(
        (vh - boundsToFit.height * nextScale) / 2 - boundsToFit.minY * nextScale
      );
      setViewport({ tx, ty, scale: nextScale });
    },
    [currentBounds, viewportSize.h, viewportSize.w]
  );

  // Clear temporary drag offsets when scope, layoutMode, or filters change
  useEffect(() => {
    if (organizeRafRef.current !== null) {
      cancelAnimationFrame(organizeRafRef.current);
      organizeRafRef.current = null;
    }
    setCustomOffsets({});
  }, [layoutFilterKey]);

  // Auto-frame cleanly once ELK layout resolves for the current filter/scope/layout key
  useEffect(() => {
    if (layoutPending || !elkLayout || elkLayout.nodes.size === 0) return;
    if (lastFittedKeyRef.current === layoutFilterKey) return;
    lastFittedKeyRef.current = layoutFilterKey;
    const raf = requestAnimationFrame(() => {
      fitToBounds(elkLayout.bounds, {
        readableFloor: effectiveLayoutMode === "module" ? 0.55 : READABLE_INITIAL_SCALE,
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [effectiveLayoutMode, elkLayout, fitToBounds, layoutFilterKey, layoutPending]);

  // Smooth 60fps auto-organize (records previous offsets onto undo stack!)
  const handleAutoOrganize = useCallback(() => {
    if (organizeRafRef.current !== null) {
      cancelAnimationFrame(organizeRafRef.current);
      organizeRafRef.current = null;
    }

    const entries = Object.entries(customOffsets).filter(([id]) => layout.nodes.has(id));
    if (entries.length === 0) {
      fitToBounds(layout.bounds, {
        readableFloor: effectiveLayoutMode === "module" ? 0.55 : READABLE_INITIAL_SCALE,
      });
      return;
    }

    const snapshotBeforeOrganize = { ...customOffsets };
    pushUndoAction({
      actionId: makeUndoActionId(),
      type: "MOVE_NODES",
      label: "自动整理归位节点",
      prevOffsets: snapshotBeforeOrganize,
    });

    const startTime = performance.now();
    const duration = 240;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      if (t >= 1) {
        organizeRafRef.current = null;
        setCustomOffsets({});
        return;
      }

      const nextOffsets: Record<string, { x: number; y: number }> = {};
      for (const [id, fromPos] of entries) {
        const target = layout.nodes.get(id);
        if (!target) continue;
        nextOffsets[id] = {
          x: fromPos.x + (target.x - fromPos.x) * ease,
          y: fromPos.y + (target.y - fromPos.y) * ease,
        };
      }
      setCustomOffsets(nextOffsets);
      organizeRafRef.current = requestAnimationFrame(step);
    };

    organizeRafRef.current = requestAnimationFrame(step);
  }, [
    customOffsets,
    effectiveLayoutMode,
    fitToBounds,
    layout.bounds,
    layout.nodes,
    pushUndoAction,
  ]);

  // Canvas keyboard shortcuts:
  // - N / C: Quick create task (context-aware module & predecessor pre-fill)
  // - Delete / Backspace: Delete selected task (instant for leaf tasks, confirm dialog for parent tasks)
  // - Cmd+Z / Ctrl+Z: Multi-step lossless undo (restore deleted task, undo created task, undo node drag)
  // - Escape: Clear node focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (isEditableEventTarget(e.target)) return;
      if (hasOpenOverlay()) return;

      const lowerKey = e.key.toLowerCase();

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && lowerKey === "z") {
        e.preventDefault();
        e.stopPropagation();
        void executeUndoAction();
        return;
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey && (lowerKey === "n" || lowerKey === "c")) {
        e.preventDefault();
        e.stopPropagation();
        openCreateTaskModal();
        return;
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "Delete" || e.key === "Backspace")) {
        if (!selectedTask) return;
        e.preventDefault();
        e.stopPropagation();
        requestDeleteSelectedTask(selectedTask);
        return;
      }

      if (e.key === "Escape" && selectedNodeId) {
        setSelectedNodeId(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    executeUndoAction,
    openCreateTaskModal,
    requestDeleteSelectedTask,
    selectedNodeId,
    selectedTask,
  ]);

  // Cursor-centered smooth wheel zoom
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      setViewport((prev) => {
        const sensitivity = e.ctrlKey ? 0.008 : 0.0014;
        const factor = Math.exp(-e.deltaY * sensitivity);
        const nextScale = clampScale(prev.scale * factor);
        if (Math.abs(nextScale - prev.scale) < 1e-4) return prev;
        const worldX = (cursorX - prev.tx) / prev.scale;
        const worldY = (cursorY - prev.ty) / prev.scale;
        return {
          scale: nextScale,
          tx: cursorX - worldX * nextScale,
          ty: cursorY - worldY * nextScale,
        };
      });
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomToScaleCentered = useCallback(
    (targetScale: number) => {
      const vw = viewportRef.current?.clientWidth || viewportSize.w;
      const vh = viewportRef.current?.clientHeight || viewportSize.h;
      const cx = vw / 2;
      const cy = vh / 2;
      setViewport((prev) => {
        const nextScale = clampScale(targetScale);
        const worldX = (cx - prev.tx) / prev.scale;
        const worldY = (cy - prev.ty) / prev.scale;
        return {
          scale: nextScale,
          tx: cx - worldX * nextScale,
          ty: cy - worldY * nextScale,
        };
      });
    },
    [viewportSize.h, viewportSize.w]
  );

  const zoomByCenter = useCallback(
    (multiplier: number) => {
      zoomToScaleCentered(viewportStateRef.current.scale * multiplier);
    },
    [zoomToScaleCentered]
  );

  const centerOnNode = useCallback(
    (taskId: string) => {
      const pos = nodePositions.get(taskId);
      if (!pos) return;
      const vw = viewportRef.current?.clientWidth || viewportSize.w;
      const vh = viewportRef.current?.clientHeight || viewportSize.h;
      setViewport((prev) => {
        const targetScale = Math.max(prev.scale, 0.9);
        return {
          scale: targetScale,
          tx: Math.round(vw / 2 - (pos.x + GRAPH_NODE_WIDTH / 2) * targetScale),
          ty: Math.round(vh / 2 - (pos.y + GRAPH_NODE_HEIGHT / 2) * targetScale),
        };
      });
      setSelectedNodeId(taskId);
    },
    [nodePositions, viewportSize.h, viewportSize.w]
  );

  // Canvas background panning
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if ((e.target as HTMLElement).closest("[data-graph-node],[data-graph-hud]")) {
      return;
    }
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origTx = viewportStateRef.current.tx;
    const origTy = viewportStateRef.current.ty;
    let moved = false;
    setIsPanning(true);

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      setViewport((prev) => ({
        ...prev,
        tx: origTx + dx,
        ty: origTy + dy,
      }));
    };

    const onUp = () => {
      setIsPanning(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (!moved) {
        setSelectedNodeId(null);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Free local node dragging (click locks focus; drag repositions locally + records onto undo stack)
  const handleNodeMouseDown = (taskId: string, e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.stopPropagation();

    if (organizeRafRef.current !== null) {
      cancelAnimationFrame(organizeRafRef.current);
      organizeRafRef.current = null;
    }

    const pos = nodePositions.get(taskId);
    if (!pos) return;
    const beforeDragOffsets = { ...customOffsetsRef.current };
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = pos.x;
    const origY = pos.y;
    let lastX = origX;
    let lastY = origY;
    let dragged = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!dragged && Math.hypot(dx, dy) > 5) {
        dragged = true;
        setDraggingNodeId(taskId);
      }
      if (dragged) {
        const s = viewportStateRef.current.scale;
        const nextX = Math.round(origX + dx / s);
        const nextY = Math.round(origY + dy / s);
        lastX = nextX;
        lastY = nextY;
        setCustomOffsets((prev) => ({
          ...prev,
          [taskId]: {
            x: nextX,
            y: nextY,
          },
        }));
      }
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDraggingNodeId(null);
      if (!dragged) {
        setSelectedNodeId((prev) => (prev === taskId ? null : taskId));
      } else if (lastX !== origX || lastY !== origY) {
        const t = taskById.get(taskId);
        pushUndoAction({
          actionId: makeUndoActionId(),
          type: "MOVE_NODES",
          label: `移动 ${t?.key ?? "任务"} 节点位置`,
          prevOffsets: beforeDragOffsets,
        });
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Minimap coordinate mapping & click-to-pan
  const minimapMetrics = useMemo(() => {
    const padWorld = 80;
    const worldMinX = currentBounds.minX - padWorld;
    const worldMinY = currentBounds.minY - padWorld;
    const worldW = Math.max(1, currentBounds.width + padWorld * 2);
    const worldH = Math.max(1, currentBounds.height + padWorld * 2);
    const innerW = MINIMAP_W - MINIMAP_PAD * 2;
    const innerH = MINIMAP_H - MINIMAP_PAD * 2;
    const ratio = Math.min(innerW / worldW, innerH / worldH);
    const offsetX = MINIMAP_PAD + (innerW - worldW * ratio) / 2;
    const offsetY = MINIMAP_PAD + (innerH - worldH * ratio) / 2;
    return { worldMinX, worldMinY, ratio, offsetX, offsetY };
  }, [currentBounds]);

  const panFromMinimapPoint = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const { worldMinX, worldMinY, ratio, offsetX, offsetY } = minimapMetrics;
      const targetWorldX = worldMinX + (mx - offsetX) / ratio;
      const targetWorldY = worldMinY + (my - offsetY) / ratio;
      const vw = viewportRef.current?.clientWidth || viewportSize.w;
      const vh = viewportRef.current?.clientHeight || viewportSize.h;
      setViewport((prev) => ({
        ...prev,
        tx: Math.round(vw / 2 - targetWorldX * prev.scale),
        ty: Math.round(vh / 2 - targetWorldY * prev.scale),
      }));
    },
    [minimapMetrics, viewportSize.h, viewportSize.w]
  );

  const handleMinimapMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    panFromMinimapPoint(e.clientX, e.clientY, rect);

    const onMove = (ev: MouseEvent) => {
      panFromMinimapPoint(ev.clientX, ev.clientY, rect);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Split edges so active/hovered/blocker edges always draw crisply above normal edges
  const { normalEdges, emphasizedEdges } = useMemo(() => {
    const normal: DependencyItem[] = [];
    const emphasized: DependencyItem[] = [];
    for (const e of layout.edges) {
      const isSelectedEdge =
        selectedChain !== null &&
        (selectedChain.upstreamEdgeIds.has(e.id) || selectedChain.downstreamEdgeIds.has(e.id));
      const isHoveredEdge = hoveredEdgeIds?.has(e.id) ?? false;
      const isBlockerEdge = blockerImpact.blockerEdgeIds.has(e.id);
      if (isSelectedEdge || isHoveredEdge || (!selectedChain && isBlockerEdge)) {
        emphasized.push(e);
      } else {
        normal.push(e);
      }
    }
    return { normalEdges: normal, emphasizedEdges: emphasized };
  }, [blockerImpact.blockerEdgeIds, hoveredEdgeIds, layout.edges, selectedChain]);

  const dotStep = viewport.scale < 0.45 ? 48 * viewport.scale : 24 * viewport.scale;
  const canDeleteSelected =
    selectedTask !== null &&
    canRoleEditTask(currentUser.role, currentUser.id, selectedTask.assigneeId);

  const renderEdgeSvg = (edge: DependencyItem) => {
    const src = nodePositions.get(edge.predecessorId);
    const dst = nodePositions.get(edge.successorId);
    if (!src || !dst) return null;

    const endpointsMoved =
      Boolean(customOffsets[edge.predecessorId]) || Boolean(customOffsets[edge.successorId]);
    const elkRoute = endpointsMoved ? undefined : layout.edgeRoutes?.get(edge.id);
    const waypoints = endpointsMoved ? undefined : layout.edgeWaypoints.get(edge.id);

    const d =
      elkRoute && elkRoute.length >= 2
        ? buildRoundedOrthogonalPath(elkRoute, 10)
        : buildDependencyEdgePath(
            src.x + GRAPH_NODE_WIDTH,
            src.y + GRAPH_NODE_HEIGHT / 2,
            dst.x,
            dst.y + GRAPH_NODE_HEIGHT / 2,
            waypoints
          );
    const startPt =
      elkRoute && elkRoute.length >= 2
        ? elkRoute[0]
        : { x: src.x + GRAPH_NODE_WIDTH, y: src.y + GRAPH_NODE_HEIGHT / 2 };

    const isUpstream = selectedChain?.upstreamEdgeIds.has(edge.id) ?? false;
    const isDownstream = selectedChain?.downstreamEdgeIds.has(edge.id) ?? false;
    const isInSelectedChain = isUpstream || isDownstream;
    const isHoveredEdge = hoveredEdgeIds?.has(edge.id) ?? false;
    const isBlockerEdge = blockerImpact.blockerEdgeIds.has(edge.id);

    let stroke = "var(--graph-edge)";
    let strokeWidth = 1.85;
    let markerEnd = "url(#graph-arrow-default)";
    let opacity = 0.92;

    if (selectedChain) {
      if (isInSelectedChain) {
        stroke = isBlockerEdge ? "var(--status-danger-solid)" : "var(--accent)";
        strokeWidth = 2.4;
        markerEnd = isBlockerEdge ? "url(#graph-arrow-danger)" : "url(#graph-arrow-accent)";
        opacity = 1;
      } else {
        opacity = 0.28;
      }
    } else if (isHoveredEdge) {
      stroke = isBlockerEdge ? "var(--status-danger-solid)" : "var(--accent)";
      strokeWidth = 2.25;
      markerEnd = isBlockerEdge ? "url(#graph-arrow-danger)" : "url(#graph-arrow-accent)";
      opacity = 1;
    } else if (isBlockerEdge) {
      stroke = "var(--status-danger-solid)";
      strokeWidth = 2;
      markerEnd = "url(#graph-arrow-danger)";
      opacity = 0.92;
    }

    return (
      <g key={edge.id} style={{ opacity, transition: "opacity 160ms ease" }}>
        <path
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          markerEnd={markerEnd}
          style={{ transition: "stroke 160ms ease" }}
        />
        <circle
          cx={startPt.x}
          cy={startPt.y}
          r={2.5}
          fill={stroke}
          style={{ transition: "fill 160ms ease" }}
        />
      </g>
    );
  };

  // Current viewport box projected onto minimap
  const minimapViewportBox = useMemo(() => {
    const { worldMinX, worldMinY, ratio, offsetX, offsetY } = minimapMetrics;
    const viewWorldX = -viewport.tx / viewport.scale;
    const viewWorldY = -viewport.ty / viewport.scale;
    const viewWorldW = viewportSize.w / viewport.scale;
    const viewWorldH = viewportSize.h / viewport.scale;
    return {
      left: offsetX + (viewWorldX - worldMinX) * ratio,
      top: offsetY + (viewWorldY - worldMinY) * ratio,
      width: Math.max(14, viewWorldW * ratio),
      height: Math.max(10, viewWorldH * ratio),
    };
  }, [minimapMetrics, viewport, viewportSize]);

  // Eligible predecessor tasks for Quick Create Task modal
  const predecessorChoices = useMemo(
    () =>
      [...tasks]
        .filter((t) => t.subtaskCount === 0 || t.predecessorIds.length > 0 || t.successorIds.length > 0)
        .sort((a, b) => {
          const na = Number(a.key.split("-").pop() ?? 0);
          const nb = Number(b.key.split("-").pop() ?? 0);
          return na - nb;
        }),
    [tasks]
  );

  return (
    <div className="flex h-full flex-col">
      {/* Slim Apple-Clean Control Bar */}
      <div className="relative z-dropdown flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-hairline bg-canvas px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="xs"
            ariaLabel="画布展示范围"
            value={scopeMode}
            onChange={setScopeMode}
            options={[
              { value: "linked", label: `关联链路 (${linkedTasksCount})` },
              { value: "all", label: `全部执行任务 (${visibleTasks.length})` },
            ]}
          />

          {modules.length > 0 && (
            <SegmentedControl
              size="xs"
              ariaLabel="画布布局分布模式"
              value={effectiveLayoutMode}
              onChange={handleLayoutModeChange}
              options={[
                { value: "module", label: "WBS 模块分布" },
                { value: "dag", label: "全局拓扑" },
              ]}
            />
          )}

          {/* Dedicated Top-Bar WBS Milestone / Module Multi-Select Filter */}
          {modules.length > 0 && (
            <div className="relative flex items-center gap-1">
              <Button
                ref={moduleTriggerRef}
                variant={hasModuleFilter || moduleFilterOpen ? "subtle" : "secondary"}
                size="sm"
                aria-expanded={moduleFilterOpen}
                aria-haspopup="dialog"
                onClick={() => {
                  setFilterOpen(false);
                  setModuleFilterOpen((v) => !v);
                }}
                className={cn(
                  hasModuleFilter
                    ? "border-accent-border bg-accent-soft text-accent hover:bg-accent-soft"
                    : moduleFilterOpen
                      ? "border-strong text-fg"
                      : "border-hairline text-fg-secondary"
                )}
              >
                {moduleFilterSummary?.color ? (
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-pill"
                    style={{ backgroundColor: moduleFilterSummary.color }}
                  />
                ) : (
                  <Layers className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="max-w-[164px] truncate">
                  {moduleFilterSummary ? moduleFilterSummary.label : "模块筛选"}
                </span>
                {selectedModuleIds.length > 1 && (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-pill bg-accent px-1 font-mono-code text-micro font-semibold text-fg-inverse">
                    {selectedModuleIds.length}
                  </span>
                )}
              </Button>

              {hasModuleFilter && (
                <button
                  type="button"
                  aria-label="清空模块筛选"
                  title="显示全部模块"
                  onClick={() => setSelectedModuleIds([])}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-hover hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              {moduleFilterOpen && (
                <div
                  ref={modulePanelRef}
                  role="dialog"
                  aria-label="按 WBS 模块筛选"
                  className="z-dropdown absolute left-0 top-full mt-2 flex max-h-[460px] w-[356px] max-w-[calc(100vw-3rem)] flex-col overflow-hidden rounded-card border border-hairline bg-elevated shadow-ds-popover"
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-hairline px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <Text as="span" variant="label" className="font-semibold">
                        按 WBS 模块筛选
                      </Text>
                      {hasModuleFilter && (
                        <span className="rounded-pill bg-accent-soft px-2 py-0.5 font-mono-code text-micro font-semibold text-accent">
                          已选 {selectedModuleIds.length}
                        </span>
                      )}
                    </div>
                    {hasModuleFilter && (
                      <button
                        type="button"
                        onClick={() => setSelectedModuleIds([])}
                        className="inline-flex items-center gap-1 text-caption text-fg-muted transition-colors hover:text-fg"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>显示全部</span>
                      </button>
                    )}
                  </div>

                  {modules.length >= 4 && (
                    <div className="shrink-0 border-b border-hairline px-3 py-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fg-muted" />
                        <Input
                          size="sm"
                          value={moduleSearch}
                          onChange={(e) => setModuleSearch(e.target.value)}
                          placeholder="搜索里程碑或模块名称..."
                          className="pl-8 pr-7"
                        />
                        {moduleSearch && (
                          <button
                            type="button"
                            aria-label="清空模块搜索"
                            onClick={() => setModuleSearch("")}
                            className="absolute right-2 top-2 text-fg-muted transition-colors hover:text-fg"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-2.5">
                    {filteredWbsModuleGroups.length === 0 ? (
                      <div className="py-6 text-center text-caption text-fg-muted">
                        没有匹配的里程碑或模块
                      </div>
                    ) : (
                      filteredWbsModuleGroups.map((group) => {
                        const groupIds = group.items.map((i) => i.id);
                        const selectedInGroup = groupIds.filter((id) =>
                          selectedModuleSet.has(id)
                        ).length;
                        const allGroupSelected =
                          groupIds.length > 0 && selectedInGroup === groupIds.length;
                        const partialGroupSelected =
                          selectedInGroup > 0 && selectedInGroup < groupIds.length;
                        const groupTaskTotal = group.items.reduce((s, i) => s + i.count, 0);

                        return (
                          <div key={group.key} className="space-y-0.5">
                            {group.items.length > 1 || group.shortTag ? (
                              <button
                                type="button"
                                onClick={() => toggleMilestoneModuleGroup(groupIds)}
                                title="点击一键勾选/取消该里程碑下的全部模块"
                                className="flex w-full items-center justify-between gap-2 rounded-control bg-subtle/65 px-2.5 py-1.5 text-left transition-colors hover:bg-hover"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  {group.shortTag && (
                                    <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 font-mono-code text-micro font-semibold text-fg">
                                      {group.shortTag}
                                    </span>
                                  )}
                                  <span className="truncate text-caption font-semibold text-fg-secondary">
                                    {group.title}
                                  </span>
                                  <span className="shrink-0 font-mono-code text-micro text-fg-muted">
                                    {groupTaskTotal}
                                  </span>
                                </span>
                                <span
                                  className={cn(
                                    "flex h-4 w-4 shrink-0 items-center justify-center rounded-pill border transition-colors",
                                    allGroupSelected
                                      ? "border-accent bg-accent text-fg-inverse"
                                      : partialGroupSelected
                                        ? "border-accent bg-accent-soft text-accent"
                                        : "border-strong bg-transparent"
                                  )}
                                >
                                  {allGroupSelected ? (
                                    <Check className="h-3 w-3" />
                                  ) : partialGroupSelected ? (
                                    <Minus className="h-2.5 w-2.5" />
                                  ) : null}
                                </span>
                              </button>
                            ) : null}

                            <div className="space-y-0.5 pl-1">
                              {group.items.map((item) => {
                                const checked = selectedModuleSet.has(item.id);
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    role="checkbox"
                                    aria-checked={checked}
                                    onClick={() => toggleModuleId(item.id)}
                                    className={cn(
                                      "flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-left transition-colors duration-[var(--duration-fast)] hover:bg-hover/70",
                                      checked ? "bg-accent-soft/45 text-fg" : "text-fg-secondary"
                                    )}
                                  >
                                    <span className="flex min-w-0 items-center gap-2">
                                      <span
                                        className="h-2.5 w-2.5 shrink-0 rounded-pill"
                                        style={{ backgroundColor: item.color }}
                                      />
                                      <span className="truncate text-label">{item.name}</span>
                                      <span className="shrink-0 font-mono-code text-caption text-fg-muted">
                                        {item.count}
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
                        );
                      })
                    )}
                  </div>

                  <div className="shrink-0 border-t border-hairline bg-subtle/35 px-3.5 py-2.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={includeCrossModuleContext}
                      onClick={() => setIncludeCrossModuleContext((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 rounded-control px-1 py-0.5 text-left transition-colors hover:bg-hover/60"
                    >
                      <span className="text-caption text-fg-secondary">
                        显示跨模块上下游关联节点
                      </span>
                      <ToggleSwitch checked={includeCrossModuleContext} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fg-muted" />
            <Input
              size="sm"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchMatchedIds && searchMatchedIds.size > 0) {
                  const firstId = [...searchMatchedIds][0];
                  centerOnNode(firstId);
                }
              }}
              placeholder="搜索任务或模块回车定位..."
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

          {/* Unified Multi-Select Filter Popover */}
          <div className="relative flex items-center gap-1.5">
            <Button
              ref={filterTriggerRef}
              variant={activeOtherFilterCount > 0 || filterOpen ? "subtle" : "secondary"}
              size="sm"
              aria-expanded={filterOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setModuleFilterOpen(false);
                setFilterOpen((v) => !v);
              }}
              className={cn(
                activeOtherFilterCount > 0
                  ? "border-accent-border bg-accent-soft text-accent hover:bg-accent-soft"
                  : filterOpen
                    ? "border-strong text-fg"
                    : "border-hairline text-fg-secondary"
              )}
            >
              <ListFilter className="h-3.5 w-3.5" />
              <span>筛选</span>
              {activeOtherFilterCount > 0 && (
                <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-pill bg-accent px-1 font-mono-code text-micro font-semibold text-fg-inverse">
                  {activeOtherFilterCount}
                </span>
              )}
            </Button>

            {activeFilterCount > 0 && (
              <button
                type="button"
                aria-label="重置全部筛选"
                title="重置筛选"
                onClick={resetAllFilters}
                className="inline-flex h-7 w-7 items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-hover hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {filterOpen && (
              <div
                ref={filterPanelRef}
                role="dialog"
                aria-label="关联画布筛选条件"
                className="z-dropdown absolute right-0 top-full mt-2 w-[328px] max-w-[calc(100vw-3rem)] rounded-card border border-hairline bg-elevated shadow-ds-popover xl:left-0 xl:right-auto"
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
                        onClick={() => setSelectedBuckets(["not_started", "in_progress"])}
                        className="text-caption text-fg-muted transition-colors hover:text-accent"
                      >
                        仅未完成
                      </button>
                      {isCompletionFiltered && (
                        <button
                          type="button"
                          onClick={() => setSelectedBuckets(ALL_COMPLETION_BUCKETS)}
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

                {/* Section 2: Module shortcut, Assignee & Blocker Chain */}
                <div className="space-y-3 border-t border-hairline px-4 py-3.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <Text variant="caption" tone="secondary">
                        模块（支持多选）
                      </Text>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setFilterOpen(false);
                          setModuleFilterOpen(true);
                        }}
                        className="w-full justify-between px-2.5 font-normal"
                      >
                        <span className="truncate">
                          {hasModuleFilter ? `已选 ${selectedModuleIds.length} 个模块` : "全部模块"}
                        </span>
                        <Layers className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                      </Button>
                    </div>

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
                        {assigneeOptions.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={onlyBlockerChain}
                    disabled={blockerChainNodeIds.size === 0 && !onlyBlockerChain}
                    onClick={() => setOnlyBlockerChain((v) => !v)}
                    className="flex w-full items-center justify-between rounded-control px-1 py-1 text-left transition-colors hover:bg-hover/60 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span className="inline-flex items-center gap-2 text-label text-fg">
                      <AlertOctagon
                        className={cn(
                          "h-3.5 w-3.5",
                          onlyBlockerChain ? "text-danger" : "text-fg-muted"
                        )}
                      />
                      <span>
                        仅看阻塞影响链
                        {blockerChainNodeIds.size > 0 ? ` (${blockerChainNodeIds.size})` : ""}
                      </span>
                    </span>
                    <ToggleSwitch checked={onlyBlockerChain} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Toolbar: Legend + Stats + Undo & Quick Create Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="hidden items-center gap-2.5 text-caption text-fg-muted xl:flex">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-graph-blocked-root" />
              <span>阻塞点</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-graph-blocked-chain-border bg-graph-blocked-chain" />
              <span>阻塞链</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-graph-active-border bg-graph-active" />
              <span>进行中</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-graph-done-border bg-graph-done" />
              <span>已完成</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-[3px] border border-strong bg-surface" />
              <span>待开始</span>
            </span>
          </div>

          <Text as="span" variant="mono" tone="muted">
            {renderedModuleGroups.length > 0 ? `${renderedModuleGroups.length} 模块 · ` : ""}
            {layout.nodes.size} 节点 · {layout.edges.length} 关联
          </Text>

          <Button
            variant="secondary"
            size="sm"
            disabled={undoStack.length === 0 || undoing}
            loading={undoing}
            onClick={() => void executeUndoAction()}
            title={
              undoStack.length > 0
                ? `撤回上一步操作（⌘Z / Ctrl+Z · 共 ${undoStack.length} 步可撤回）`
                : "暂无可撤回操作（⌘Z / Ctrl+Z）"
            }
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>撤回</span>
            {undoStack.length > 0 && (
              <span className="rounded-pill bg-accent-soft px-1.5 py-0.2 font-mono-code text-micro font-semibold text-accent">
                {undoStack.length}
              </span>
            )}
          </Button>

          {canWrite && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openCreateTaskModal()}
              title="在画布快捷新增任务（快捷键 N 或 C）"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增任务</span>
              <kbd className="hidden rounded bg-subtle px-1 py-0.5 font-mono-code text-micro leading-none text-fg-muted sm:inline">
                N
              </kbd>
            </Button>
          )}
        </div>
      </div>

      {/* Infinite Canvas Viewport */}
      <div
        ref={viewportRef}
        onMouseDown={handleCanvasMouseDown}
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden bg-canvas select-none",
          isPanning ? "cursor-grabbing" : "cursor-grab"
        )}
        style={{
          backgroundImage: "radial-gradient(var(--grid-dot) 1.15px, transparent 1.15px)",
          backgroundSize: `${dotStep}px ${dotStep}px`,
          backgroundPosition: `${viewport.tx}px ${viewport.ty}px`,
        }}
      >
        {layoutPending && layout.nodes.size === 0 ? (
          <div className="flex h-full items-center justify-center gap-2 text-caption text-fg-muted">
            <Spinner size="sm" />
            <span>正在计算最优拓扑排版...</span>
          </div>
        ) : layout.nodes.size === 0 ? (
          <div className="flex h-full items-center justify-center p-8">
            <EmptyState
              icon={<Workflow className="h-4 w-4 text-fg-muted" />}
              title={
                scopeMode === "linked" && dependencies.length === 0
                  ? "当前项目还没有建立任务前后置依赖"
                  : "当前筛选条件下暂无任务节点"
              }
              description={
                scopeMode === "linked" && visibleTasks.length > 0
                  ? "你可以切换查看「全部执行任务」（支持 WBS 模块分区浏览），或按快捷键 N 直接在画布新增任务。"
                  : "尝试清空模块或关键词筛选条件，或按快捷键 N 新增任务。"
              }
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {scopeMode === "linked" && visibleTasks.length > 0 ? (
                    <Button variant="secondary" size="sm" onClick={() => setScopeMode("all")}>
                      切换显示全部执行任务 ({visibleTasks.length})
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        resetAllFilters();
                        setSearch("");
                      }}
                    >
                      重置筛选
                    </Button>
                  )}
                  {canWrite && (
                    <Button variant="primary" size="sm" onClick={() => openCreateTaskModal()}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>新增任务 (N)</span>
                    </Button>
                  )}
                </div>
              }
            />
          </div>
        ) : (
          /* Transformed World Plane */
          <div
            className="absolute left-0 top-0"
            style={{
              transform: `translate(${Math.round(viewport.tx)}px, ${Math.round(viewport.ty)}px) scale(${Math.round(viewport.scale * 1000) / 1000})`,
              transformOrigin: "0 0",
            }}
          >
            {/* Layer 0: WBS Module Partition Containers (when layoutMode === "module") */}
            {renderedModuleGroups.map((group) => {
              const percent =
                group.taskCount > 0 ? Math.round((group.doneCount / group.taskCount) * 100) : 0;
              return (
                <div
                  key={group.id}
                  style={{
                    left: group.x,
                    top: group.y,
                    width: group.width,
                    height: group.height,
                    backgroundColor: hexWithAlpha(group.color, 0.055),
                    borderColor: hexWithAlpha(group.color, 0.34),
                  }}
                  className="pointer-events-none absolute overflow-hidden rounded-[18px] border-[1.5px] transition-opacity duration-[var(--duration-fast)]"
                >
                  {/* Top Module Accent Hairline */}
                  <span
                    className="absolute inset-x-0 top-0 h-[3.5px]"
                    style={{ backgroundColor: group.color }}
                  />

                  {/* Module Zone Header */}
                  <div
                    style={{
                      backgroundColor: hexWithAlpha(group.color, 0.09),
                      borderColor: hexWithAlpha(group.color, 0.2),
                    }}
                    className="flex h-[44px] items-center justify-between gap-3 border-b px-4 pt-0.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-pill"
                        style={{ backgroundColor: group.color }}
                      />
                      {group.shortMilestoneTag && (
                        <span
                          style={{
                            backgroundColor: hexWithAlpha(group.color, 0.16),
                            borderColor: hexWithAlpha(group.color, 0.36),
                          }}
                          title={group.milestoneName ?? undefined}
                          className="shrink-0 rounded-md border px-1.5 py-0.5 font-mono-code text-micro font-semibold text-fg"
                        >
                          {group.shortMilestoneTag}
                        </span>
                      )}
                      <span
                        className="truncate text-label font-semibold text-fg"
                        title={
                          group.milestoneName
                            ? `${group.milestoneName} › ${group.name}`
                            : group.name
                        }
                      >
                        {group.name}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {group.blockedCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-pill bg-danger-soft px-2 py-0.5 text-micro font-semibold text-danger">
                          <AlertOctagon className="h-3 w-3" />
                          <span>{group.blockedCount} 阻塞</span>
                        </span>
                      )}
                      <span className="rounded-pill border border-hairline bg-surface/85 px-2 py-0.5 font-mono-code text-micro font-medium tabular-nums text-fg-secondary">
                        {group.doneCount}/{group.taskCount} · {percent}%
                      </span>
                      {(() => {
                        const modKey = group.moduleId ?? GRAPH_UNASSIGNED_MODULE_KEY;
                        const isSoleFocused =
                          selectedModuleIds.length === 1 && selectedModuleIds[0] === modKey;
                        return (
                          <button
                            type="button"
                            data-graph-hud="true"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedModuleIds(isSoleFocused ? [] : [modKey]);
                            }}
                            title={
                              isSoleFocused
                                ? "退出单模块聚焦，恢复显示全部模块"
                                : `仅聚焦查看「${group.name}」模块`
                            }
                            className={cn(
                              "pointer-events-auto inline-flex h-6 items-center gap-1 rounded-pill border px-2 text-micro font-medium transition-colors",
                              isSoleFocused
                                ? "border-accent-border bg-accent text-fg-inverse hover:bg-accent-hover"
                                : "border-hairline bg-surface/90 text-fg-secondary hover:border-strong hover:bg-surface hover:text-fg"
                            )}
                          >
                            <LocateFixed className="h-3 w-3" />
                            <span>{isSoleFocused ? "退出聚焦" : "聚焦"}</span>
                          </button>
                        );
                      })()}
                      {canWrite && (
                        <button
                          type="button"
                          data-graph-hud="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCreateTaskModal({
                              moduleId: group.moduleId,
                              predecessorId:
                                selectedTask && selectedTask.moduleId === group.moduleId
                                  ? selectedTask.id
                                  : "",
                            });
                          }}
                          title={`在「${group.name}」模块新增任务`}
                          className="pointer-events-auto inline-flex h-6 items-center gap-1 rounded-pill border border-hairline bg-surface/90 px-2 text-micro font-medium text-fg-secondary transition-colors hover:border-strong hover:bg-surface hover:text-fg"
                        >
                          <Plus className="h-3 w-3" />
                          <span>新增</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Layer 1: SVG Dependency Curves */}
            <svg
              className="pointer-events-none absolute left-0 top-0 overflow-visible"
              width="1"
              height="1"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="graph-arrow-default"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 1.5 1.5 L 9 5 L 1.5 8.5 z" fill="var(--graph-edge)" />
                </marker>
                <marker
                  id="graph-arrow-accent"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 1.5 1.5 L 9 5 L 1.5 8.5 z" fill="var(--accent)" />
                </marker>
                <marker
                  id="graph-arrow-danger"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 1.5 1.5 L 9 5 L 1.5 8.5 z" fill="var(--status-danger-solid)" />
                </marker>
              </defs>

              <g>{normalEdges.map(renderEdgeSvg)}</g>
              <g>{emphasizedEdges.map(renderEdgeSvg)}</g>
            </svg>

            {/* Optional Isolated Tasks Section Header (only in flat global DAG mode) */}
            {effectiveLayoutMode === "dag" &&
              layout.isolatedSectionY !== null &&
              scopeMode === "all" && (
                <div
                  style={{
                    left: 56,
                    top: layout.isolatedSectionY,
                  }}
                  className="pointer-events-none absolute flex items-center gap-3 whitespace-nowrap"
                >
                  <Text as="span" variant="caption" tone="muted" className="font-medium">
                    独立执行任务（暂无前后置依赖 · {layout.isolatedCount} 项）
                  </Text>
                  <span className="h-px w-64 bg-hairline" />
                </div>
              )}

            {/* Layer 2: Task Node Cards with Vivid Module Color Accent & Tinted Module Pill */}
            {layout.orderedNodeIds.map((id) => {
              const task = taskById.get(id);
              const pos = nodePositions.get(id);
              if (!task || !pos) return null;

              const mod = task.moduleId ? modulesMap.get(task.moduleId) : undefined;
              const parentTask = task.parentId ? taskById.get(task.parentId) : undefined;
              const isSelected = lockedFocusId === id;
              const isUpstreamNode = selectedChain?.ancestors.has(id) ?? false;
              const isDownstreamNode = selectedChain?.descendants.has(id) ?? false;
              const isInSelectedChain = selectedChain ? selectedChain.chainNodes.has(id) : true;
              const isSearchMatch = searchMatchedIds ? searchMatchedIds.has(id) : false;
              const isSearchDimmed = searchMatchedIds !== null && !isSearchMatch;
              const isBlockerImpacted = blockerImpact.impactedTaskIds.has(id);
              const isContextRef = contextOnlyIds.has(id);
              const isDone = task.status.category === "DONE";
              const isInProgress =
                task.status.category === "IN_PROGRESS" || task.status.category === "REVIEW";
              const isBlockerRoot = task.isBlocked && !isDone;
              const isBlockerChain = !isBlockerRoot && !isDone && isBlockerImpacted;
              const isDragging = draggingNodeId === id;

              const dimmed = (selectedChain !== null && !isInSelectedChain) || isSearchDimmed;

              const cardSurfaceClass = isBlockerRoot
                ? "bg-graph-blocked-root border-graph-blocked-root-border text-white"
                : isBlockerChain
                  ? "bg-graph-blocked-chain border-graph-blocked-chain-border text-fg"
                  : isDone
                    ? "bg-graph-done border-graph-done-border text-fg"
                    : isInProgress
                      ? "bg-graph-active border-graph-active-border text-fg"
                      : "bg-surface border-strong text-fg";

              const hierarchyTooltipParts: string[] = [];
              if (mod?.milestoneName) hierarchyTooltipParts.push(`里程碑：${mod.milestoneName}`);
              if (mod) hierarchyTooltipParts.push(`模块：${mod.name}`);
              if (parentTask) {
                hierarchyTooltipParts.push(`父任务：${parentTask.key} ${parentTask.title}`);
              }

              return (
                <div
                  key={id}
                  data-graph-node="true"
                  onMouseDown={(e) => handleNodeMouseDown(id, e)}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((prev) => (prev === id ? null : prev))}
                  onDoubleClick={() => onSelectTask(id)}
                  title={
                    hierarchyTooltipParts.length > 0 ? hierarchyTooltipParts.join("\n") : undefined
                  }
                  style={{
                    left: pos.x,
                    top: pos.y,
                    width: GRAPH_NODE_WIDTH,
                    height: GRAPH_NODE_HEIGHT,
                  }}
                  className={cn(
                    "group absolute flex flex-col justify-between overflow-hidden rounded-card border pl-4 pr-3.5 py-2.5 transition-[opacity,border-color,box-shadow] duration-[var(--duration-fast)]",
                    cardSurfaceClass,
                    isDragging
                      ? "z-10 cursor-grabbing shadow-ds-popover"
                      : "cursor-pointer shadow-ds-xs hover:shadow-ds-sm",
                    isContextRef && !isSelected && "border-dashed",
                    isSelected &&
                      (isBlockerRoot
                        ? "z-10 ring-2 ring-danger-border"
                        : "z-10 border-accent ring-2 ring-accent-soft"),
                    !isSelected && isSearchMatch && "border-accent ring-2 ring-accent-soft",
                    !isSelected &&
                      !isSearchMatch &&
                      (isUpstreamNode || isDownstreamNode) &&
                      !isBlockerRoot &&
                      (isBlockerChain ? "border-danger-solid" : "border-accent"),
                    dimmed ? "opacity-25" : isContextRef && !isSelected ? "opacity-75" : undefined
                  )}
                >
                  {/* Vivid 4px Left Module Theme Color Accent Stripe */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-[4px]"
                    style={{
                      backgroundColor: isBlockerRoot
                        ? "rgba(255,255,255,0.88)"
                        : mod?.color || "#94a3b8",
                    }}
                  />

                  <div>
                    {/* Row 1: Status dot + Key + Parent Key / Semantic Tag + Detail shortcut */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-pill",
                            isBlockerRoot
                              ? "bg-white"
                              : isBlockerChain
                                ? "bg-danger-solid"
                                : isDone
                                  ? "bg-success-solid"
                                  : isInProgress
                                    ? "bg-accent"
                                    : "bg-fg-muted"
                          )}
                          title={task.status.name}
                        />
                        <span
                          className={cn(
                            "shrink-0 font-mono-code text-caption font-medium tabular-nums",
                            isBlockerRoot ? "text-white/95" : "text-fg-secondary"
                          )}
                        >
                          {task.key}
                        </span>
                        {parentTask && !isBlockerRoot && (
                          <span
                            className="shrink-0 truncate rounded bg-subtle/85 px-1.5 py-0.5 font-mono-code text-micro text-fg-muted"
                            title={`所属父任务：${parentTask.key} ${parentTask.title}`}
                          >
                            ↳ {parentTask.key}
                          </span>
                        )}
                        {isBlockerRoot ? (
                          <span className="inline-flex shrink-0 items-center rounded-md bg-white/20 px-1.5 py-0.5 text-micro font-semibold leading-none text-white">
                            阻塞点
                          </span>
                        ) : isBlockerChain ? (
                          <Badge tone="danger" size="xs">
                            链路受阻
                          </Badge>
                        ) : isContextRef ? (
                          <Badge tone="neutral" size="xs">
                            跨模块
                          </Badge>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {!isBlockerRoot && <PriorityBadge priority={task.priority} compact />}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTask(id);
                          }}
                          title="打开任务详情"
                          aria-label={`打开 ${task.key} 任务详情`}
                          className={cn(
                            "inline-flex h-5 w-5 items-center justify-center rounded-md opacity-0 transition-opacity group-hover:opacity-100",
                            isBlockerRoot
                              ? "text-white/85 hover:bg-white/20 hover:text-white"
                              : "text-fg-muted hover:bg-hover hover:text-fg"
                          )}
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Row 2: Crisp 2-Line Title */}
                    <div
                      className={cn(
                        "mt-1 line-clamp-2 text-label font-medium leading-snug",
                        isBlockerRoot ? "text-white" : "text-fg"
                      )}
                    >
                      {task.title}
                    </div>
                  </div>

                  {/* Row 3 & 4: Tinted Module Pill (Milestone Prefix + Module Name) + Footer */}
                  <div className="space-y-1.5">
                    {mod ? (
                      <div className="flex min-w-0 items-center">
                        <span
                          style={
                            isBlockerRoot
                              ? undefined
                              : {
                                  backgroundColor: hexWithAlpha(mod.color, 0.14),
                                  borderColor: hexWithAlpha(mod.color, 0.4),
                                }
                          }
                          className={cn(
                            "inline-flex max-w-full items-center gap-1.5 truncate rounded-md border px-2 py-0.5 text-micro font-medium leading-tight",
                            isBlockerRoot
                              ? "border-white/30 bg-white/15 text-white/95"
                              : "text-fg"
                          )}
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-pill"
                            style={{
                              backgroundColor: isBlockerRoot ? "#ffffff" : mod.color,
                            }}
                          />
                          {mod.shortMilestoneTag && (
                            <>
                              <span className="shrink-0 font-semibold">
                                {mod.shortMilestoneTag}
                              </span>
                              <span className="shrink-0 opacity-50">·</span>
                            </>
                          )}
                          <span className="truncate">{mod.name}</span>
                        </span>
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-center">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-micro leading-tight",
                            isBlockerRoot
                              ? "border-white/25 bg-white/10 text-white/80"
                              : "border-hairline bg-subtle/70 text-fg-muted"
                          )}
                        >
                          未归属模块
                        </span>
                      </div>
                    )}

                    <div
                      className={cn(
                        "flex items-center justify-between gap-2 text-caption",
                        isBlockerRoot ? "text-white/80" : "text-fg-secondary"
                      )}
                    >
                      {task.assignee ? (
                        <span
                          className="flex min-w-0 items-center gap-1.5"
                          title={task.assignee.name}
                        >
                          {isBlockerRoot ? (
                            task.assignee.avatarUrl ? (
                              <Avatar
                                name={task.assignee.name}
                                color={task.assignee.avatarColor}
                                src={task.assignee.avatarUrl}
                                size="xs"
                                className="ring-white/30"
                              />
                            ) : (
                              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-pill bg-white/22 text-micro font-semibold leading-none text-white">
                                {task.assignee.name.slice(-1)}
                              </span>
                            )
                          ) : (
                            <Avatar
                              name={task.assignee.name}
                              color={task.assignee.avatarColor}
                              src={task.assignee.avatarUrl}
                              size="xs"
                            />
                          )}
                          <span
                            className={cn(
                              "truncate font-medium",
                              isBlockerRoot ? "text-white/95" : "text-fg-secondary"
                            )}
                          >
                            {task.assignee.name}
                          </span>
                        </span>
                      ) : (
                        <span />
                      )}

                      {task.dueDate && (
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1 font-mono-code tabular-nums",
                            !isBlockerRoot && task.isOverdue && !isDone && "font-medium text-warning"
                          )}
                        >
                          <Calendar className="h-3 w-3" />
                          {task.dueDate.slice(5)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Top-Center Floating Selection Pill (when a node is click-locked) */}
        {selectedTask && selectedChain && (
          <div
            data-graph-hud="true"
            className="absolute left-1/2 top-4 z-10 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-pill border border-hairline bg-elevated/94 px-3.5 py-1.5 shadow-ds-popover backdrop-blur-md"
          >
            <span
              className="h-2 w-2 shrink-0 rounded-pill"
              style={{ backgroundColor: selectedTask.status.color }}
            />
            <Text as="span" variant="mono" className="shrink-0 whitespace-nowrap font-semibold">
              {selectedTask.key}
            </Text>
            <Text
              as="span"
              variant="caption"
              tone="secondary"
              className="hidden max-w-[168px] truncate md:inline"
            >
              {selectedTask.title}
            </Text>
            <span className="h-3.5 w-px shrink-0 bg-hairline" />
            <Text
              as="span"
              variant="caption"
              tone="muted"
              className="shrink-0 whitespace-nowrap tabular-nums"
            >
              上游 {selectedChain.ancestors.size} → 下游 {selectedChain.descendants.size}
            </Text>

            {canWrite && (
              <Button
                variant="subtle"
                size="xs"
                onClick={() =>
                  openCreateTaskModal({
                    moduleId: selectedTask.moduleId,
                    predecessorId: selectedTask.id,
                  })
                }
                title="在此任务后接续新增任务（快捷键 N）"
                className="h-6 shrink-0 rounded-pill px-2.5"
              >
                <Plus className="h-3 w-3" />
                <span>后置任务</span>
              </Button>
            )}

            <Button
              variant="subtle"
              size="xs"
              onClick={() => onSelectTask(selectedTask.id)}
              className="h-6 shrink-0 rounded-pill px-2.5"
            >
              <span>详情</span>
              <ArrowUpRight className="h-3 w-3" />
            </Button>

            {canDeleteSelected && (
              <IconButton
                size="xs"
                disabled={deletingTask}
                onClick={() => requestDeleteSelectedTask(selectedTask)}
                title="删除此任务（快捷键 Delete / Backspace，支持 ⌘Z 无损撤回）"
                aria-label={`删除任务 ${selectedTask.key}`}
                className="text-danger hover:bg-danger-soft hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </IconButton>
            )}

            <IconButton
              size="xs"
              onClick={() => setSelectedNodeId(null)}
              title="取消聚焦 (Esc)"
              aria-label="取消聚焦"
            >
              <X className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        )}

        {/* Bottom-Left Frosted Zoom, Fit, Auto-Organize & Keyboard Shortcut Hints */}
        {layout.nodes.size > 0 && (
          <div
            data-graph-hud="true"
            className="absolute bottom-4 left-4 z-10 flex flex-wrap items-center gap-1 rounded-pill border border-hairline bg-elevated/92 px-2 py-1 shadow-ds-popover backdrop-blur-md"
          >
            <IconButton
              size="xs"
              onClick={() => zoomByCenter(1 / 1.18)}
              disabled={viewport.scale <= MIN_SCALE + 0.01}
              title="缩小画布"
            >
              <Minus className="h-3.5 w-3.5" />
            </IconButton>
            <button
              type="button"
              onClick={() => zoomToScaleCentered(1)}
              title="点击以视口中心重置为 100%"
              className="min-w-[46px] rounded-control px-1.5 py-0.5 text-center font-mono-code text-caption tabular-nums text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              {Math.round(viewport.scale * 100)}%
            </button>
            <IconButton
              size="xs"
              onClick={() => zoomByCenter(1.18)}
              disabled={viewport.scale >= MAX_SCALE - 0.01}
              title="放大画布"
            >
              <Plus className="h-3.5 w-3.5" />
            </IconButton>

            <span className="mx-1 h-3.5 w-px bg-hairline" />

            <IconButton
              size="xs"
              onClick={() => fitToBounds(currentBounds)}
              title="适应全图到视口（总览全部节点）"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </IconButton>

            <button
              type="button"
              onClick={handleAutoOrganize}
              title={
                hasCustomOffsets
                  ? "平滑归位已拖动的卡片（保持当前缩放，支持 ⌘Z 撤回）"
                  : "回到清晰可读的默认起始视角"
              }
              className={cn(
                "relative inline-flex h-6 items-center gap-1 rounded-pill px-2 text-caption font-medium transition-colors duration-[var(--duration-fast)]",
                hasCustomOffsets
                  ? "bg-accent-soft text-accent hover:bg-accent/20"
                  : "text-fg-secondary hover:bg-hover hover:text-fg"
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>自动整理</span>
            </button>

            {modules.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  handleLayoutModeChange(effectiveLayoutMode === "module" ? "dag" : "module")
                }
                title={
                  effectiveLayoutMode === "module"
                    ? "当前已开启 WBS 模块分区，点击切换为自由全局拓扑"
                    : "点击开启 WBS 模块分区分布"
                }
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-pill px-2 text-caption font-medium transition-colors duration-[var(--duration-fast)]",
                  effectiveLayoutMode === "module"
                    ? "bg-accent-soft text-accent hover:bg-accent/20"
                    : "text-fg-secondary hover:bg-hover hover:text-fg"
                )}
              >
                <Layers className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">WBS 分区</span>
              </button>
            )}

            {lockedFocusId && (
              <IconButton
                size="xs"
                onClick={() => centerOnNode(lockedFocusId)}
                title="居中定位到当前选中节点"
              >
                <LocateFixed className="h-3.5 w-3.5" />
              </IconButton>
            )}

            <span className="mx-1 hidden h-3.5 w-px bg-hairline lg:inline-block" />

            <span
              className="hidden items-center gap-1.5 px-1.5 text-micro text-fg-muted lg:inline-flex"
              title="画布快捷键：N 或 C 新增任务 · Delete/Backspace 删除选中任务 · ⌘Z/Ctrl+Z 无损撤回"
            >
              <Keyboard className="h-3 w-3 shrink-0" />
              <span>
                <kbd className="font-mono-code text-fg-secondary">N</kbd> 新增 ·{" "}
                <kbd className="font-mono-code text-fg-secondary">Del</kbd> 删除 ·{" "}
                <kbd className="font-mono-code text-fg-secondary">⌘Z</kbd> 撤回
              </span>
            </span>
          </div>
        )}

        {/* Bottom-Right Subtle Interactive Minimap (with WBS Module Zone overlays) */}
        {layout.nodes.size > 0 && (
          <div
            data-graph-hud="true"
            onMouseDown={handleMinimapMouseDown}
            style={{ width: MINIMAP_W, height: MINIMAP_H }}
            title="点击或拖拽缩略图快速定位画布"
            className="absolute bottom-4 right-4 z-10 hidden cursor-crosshair overflow-hidden rounded-card border border-hairline bg-elevated/90 shadow-ds-popover backdrop-blur-md md:block"
          >
            {renderedModuleGroups.map((group) => {
              const { worldMinX, worldMinY, ratio, offsetX, offsetY } = minimapMetrics;
              const left = offsetX + (group.x - worldMinX) * ratio;
              const top = offsetY + (group.y - worldMinY) * ratio;
              const w = Math.max(6, group.width * ratio);
              const h = Math.max(4, group.height * ratio);
              return (
                <span
                  key={group.id}
                  style={{
                    left,
                    top,
                    width: w,
                    height: h,
                    backgroundColor: hexWithAlpha(group.color, 0.14),
                    borderColor: hexWithAlpha(group.color, 0.45),
                  }}
                  className="pointer-events-none absolute rounded-[3px] border"
                />
              );
            })}

            {layout.orderedNodeIds.map((id) => {
              const pos = nodePositions.get(id);
              const task = taskById.get(id);
              if (!pos || !task) return null;
              const mod = task.moduleId ? modulesMap.get(task.moduleId) : undefined;
              const { worldMinX, worldMinY, ratio, offsetX, offsetY } = minimapMetrics;
              const left = offsetX + (pos.x - worldMinX) * ratio;
              const top = offsetY + (pos.y - worldMinY) * ratio;
              const w = Math.max(4, GRAPH_NODE_WIDTH * ratio);
              const h = Math.max(2.5, GRAPH_NODE_HEIGHT * ratio);
              const done = task.status.category === "DONE";
              const active =
                task.status.category === "IN_PROGRESS" || task.status.category === "REVIEW";
              const rootBlocked = task.isBlocked && !done;
              const chainBlocked = !rootBlocked && !done && blockerImpact.impactedTaskIds.has(id);

              return (
                <span
                  key={id}
                  style={{
                    left,
                    top,
                    width: w,
                    height: h,
                    backgroundColor:
                      !rootBlocked && !chainBlocked && mod ? mod.color : undefined,
                    opacity: !rootBlocked && !chainBlocked && mod ? (done ? 0.65 : 0.92) : undefined,
                  }}
                  className={cn(
                    "pointer-events-none absolute rounded-[2px]",
                    rootBlocked
                      ? "bg-graph-blocked-root"
                      : chainBlocked
                        ? "bg-danger-solid/75"
                        : !mod
                          ? done
                            ? "bg-success-solid/80"
                            : active
                              ? "bg-accent/80"
                              : "bg-fg-muted/45"
                          : undefined
                  )}
                />
              );
            })}

            {/* Minimap Viewport Frame */}
            <div
              style={{
                left: minimapViewportBox.left,
                top: minimapViewportBox.top,
                width: minimapViewportBox.width,
                height: minimapViewportBox.height,
              }}
              className="pointer-events-none absolute rounded-[4px] border border-accent bg-accent-soft"
            />
          </div>
        )}
      </div>

      {/* Modal 1: Canvas Quick Create Task Modal (Shortcut N / C) */}
      <Modal
        open={createOpen}
        onClose={() => {
          if (!creatingTask) setCreateOpen(false);
        }}
        title="画布快捷新增任务"
        subtitle="自动带入当前选中模块与前后置依赖连线，创建后支持 ⌘Z 一键撤回"
      >
        <form onSubmit={handleCreateGraphTask} className="space-y-3.5">
          <Field label="任务标题" required>
            <Input
              required
              autoFocus
              value={ctTitle}
              onChange={(e) => setCtTitle(e.target.value)}
              placeholder="例如：实现剪辑规则方案确认网关与状态校验"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="所属 WBS 功能模块">
              <Select
                value={ctModuleId}
                onChange={(e) => setCtModuleId(e.target.value)}
              >
                <option value="">未归属模块</option>
                {modules.map((m) => {
                  const ms = m.milestoneId ? milestonesMap.get(m.milestoneId) : undefined;
                  return (
                    <option key={m.id} value={m.id}>
                      {ms?.shortTag ? `[${ms.shortTag}] ${m.name}` : m.name}
                    </option>
                  );
                })}
              </Select>
            </Field>

            <Field label="初始状态">
              <Select
                value={ctStatusId}
                onChange={(e) => setCtStatusId(e.target.value)}
              >
                {statuses.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field
            label="前置依赖任务（可选，设置后自动在画布生成连线）"
          >
            <Select
              value={ctPredecessorId}
              onChange={(e) => setCtPredecessorId(e.target.value)}
            >
              <option value="">无前置依赖（作为独立起始节点）</option>
              {predecessorChoices.map((t) => (
                <option key={t.id} value={t.id}>
                  紧接在 {t.key}「{t.title.slice(0, 32)}
                  {t.title.length > 32 ? "…" : ""}」之后
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-3 gap-3">
            <Field label="负责人">
              {isAdmin ? (
                <Select
                  value={ctAssigneeId}
                  onChange={(e) => setCtAssigneeId(e.target.value)}
                >
                  <option value="">待认领</option>
                  {assignableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input value={currentUser.name} disabled />
              )}
            </Field>

            <Field label="优先级">
              <Select
                value={ctPriority}
                onChange={(e) => setCtPriority(e.target.value as Priority)}
              >
                <option value="URGENT">紧急</option>
                <option value="HIGH">高</option>
                <option value="MEDIUM">中</option>
                <option value="LOW">低</option>
              </Select>
            </Field>

            <Field label="预估工时 (h)" required>
              <Input
                type="number"
                required
                min="0.1"
                max="10000"
                step="0.5"
                value={ctHours}
                onChange={(e) => setCtHours(e.target.value)}
              />
            </Field>
          </div>

          <Field label="角色标签（选填）">
            <Input
              value={ctRoleTag}
              onChange={(e) => setCtRoleTag(e.target.value)}
              placeholder="例如：后端 / 前端 / 算法 / 联调"
            />
          </Field>

          <div className="flex items-center justify-between border-t border-hairline pt-3.5">
            <Text variant="micro" tone="muted">
              回车直接创建 · 创建后可按 ⌘Z 撤回
            </Text>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                disabled={creatingTask}
                onClick={() => setCreateOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" loading={creatingTask}>
                创建任务
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Modal 2: Parent-with-Subtasks Delete Confirmation Gate */}
      <ConfirmDialog
        open={confirmDeleteTask !== null}
        onClose={() => {
          if (!deletingTask) setConfirmDeleteTask(null);
        }}
        onConfirm={() => {
          if (confirmDeleteTask) {
            void performDeleteTask(confirmDeleteTask.task);
          }
        }}
        loading={deletingTask}
        variant="danger"
        title={
          confirmDeleteTask
            ? `确认删除父任务 ${confirmDeleteTask.task.key}？`
            : "确认删除父任务？"
        }
        confirmLabel="确认连同子任务删除"
        description={
          confirmDeleteTask ? (
            <span>
              任务「<strong>{confirmDeleteTask.task.title}</strong>」下包含{" "}
              <strong>{confirmDeleteTask.subtaskCount}</strong> 个子任务，删除后将连同其子任务与关联依赖一并移除。删除后仍可通过{" "}
              <kbd className="rounded bg-subtle px-1 py-0.5 font-mono-code text-micro text-fg">
                ⌘Z
              </kbd>{" "}
              无损撤回恢复。
            </span>
          ) : undefined
        }
      />
    </div>
  );
}
