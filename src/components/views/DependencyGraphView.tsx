"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  ArrowUpRight,
  Calendar,
  Check,
  LayoutGrid,
  ListFilter,
  LocateFixed,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Workflow,
  X,
} from "lucide-react";
import { PriorityBadge } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  SegmentedControl,
  Select,
  Spinner,
  Text,
  registerOverlay,
} from "@/design-system";
import {
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  buildDependencyEdgePath,
  buildRoundedOrthogonalPath,
  computeBlockerImpact,
  computeDependencyGraphLayout,
  filterGraphScopeTasks,
  getGraphTaskCompletionBucket,
  traceDependencyChain,
  type DependencyGraphLayout,
  type GraphCompletionBucket,
} from "@/shared/graph-layout";
import { computeElkDependencyGraphLayout } from "./elk-graph-layout";
import type { DependencyItem, ProjectWorkspaceData, TaskItem } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

type ScopeMode = "linked" | "all";

const ALL_COMPLETION_BUCKETS: GraphCompletionBucket[] = ["not_started", "in_progress", "done"];

const COMPLETION_BUCKET_OPTIONS: {
  value: GraphCompletionBucket;
  label: string;
  dotClass: string;
}[] = [
  { value: "not_started", label: "未开始", dotClass: "border border-strong bg-surface" },
  { value: "in_progress", label: "进行中", dotClass: "bg-accent" },
  { value: "done", label: "已完成", dotClass: "bg-success-solid" },
];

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
  onSelectTask,
}: {
  workspace: ProjectWorkspaceData;
  onSelectTask: (taskId: string) => void;
}) {
  const { modules, tasks, dependencies } = workspace;

  const [scopeMode, setScopeMode] = useState<ScopeMode>(() =>
    dependencies.length > 0 ? "linked" : "all"
  );
  const [selectedBuckets, setSelectedBuckets] = useState<GraphCompletionBucket[]>(
    () => ALL_COMPLETION_BUCKETS
  );
  const [filterModule, setFilterModule] = useState("");
  const [filterAssignee, setFilterAssignee] = useState("");
  const [onlyBlockerChain, setOnlyBlockerChain] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const filterPanelRef = useRef<HTMLDivElement | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setFilterModule("");
    setFilterAssignee("");
    setOnlyBlockerChain(false);
    setFilterOpen(false);
    setSearch("");
  }, [workspace.project.id]);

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

  // Read-only interactive state: click locks chain focus; hover only gently highlights 1-hop edges
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [customOffsets, setCustomOffsets] = useState<Record<string, { x: number; y: number }>>({});
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const [viewport, setViewport] = useState<ViewportTransform>({ tx: 40, ty: 40, scale: 0.85 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 1000, h: 640 });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const viewportStateRef = useRef<ViewportTransform>(viewport);
  viewportStateRef.current = viewport;
  const organizeRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (organizeRafRef.current !== null) cancelAnimationFrame(organizeRafRef.current);
    };
  }, []);

  const modulesMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const m of modules) map.set(m.id, { name: m.name, color: m.color });
    return map;
  }, [modules]);

  const taskById = useMemo(() => {
    const map = new Map<string, TaskItem>();
    for (const t of tasks) map.set(t.id, t);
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

  // Live completion counts across all eligible graph nodes (excluding pure parent containers)
  const completionCounts = useMemo(() => {
    const counts: Record<GraphCompletionBucket, number> = {
      not_started: 0,
      in_progress: 0,
      done: 0,
    };
    const { visibleTasks: allEligible } = filterGraphScopeTasks(tasks, dependencies);
    for (const t of allEligible) {
      counts[getGraphTaskCompletionBucket(t)] += 1;
    }
    return counts;
  }, [dependencies, tasks]);

  const activeFilterCount =
    (isCompletionFiltered ? 1 : 0) +
    (filterModule ? 1 : 0) +
    (filterAssignee ? 1 : 0) +
    (onlyBlockerChain ? 1 : 0);

  function toggleCompletionBucket(bucket: GraphCompletionBucket) {
    setSelectedBuckets((prev) =>
      prev.includes(bucket)
        ? prev.filter((b) => b !== bucket)
        : ALL_COMPLETION_BUCKETS.filter((b) => b === bucket || prev.includes(b))
    );
  }

  function resetAllFilters() {
    setSelectedBuckets(ALL_COMPLETION_BUCKETS);
    setFilterModule("");
    setFilterAssignee("");
    setOnlyBlockerChain(false);
  }

  // Smart filtering: excludes pure parent containers, strictly respects completion buckets,
  // and preserves 1-hop cross-module/assignee context neighbors within allowed completion states
  const { visibleTasks, contextOnlyIds } = useMemo(
    () =>
      filterGraphScopeTasks(tasks, dependencies, {
        moduleId: filterModule || undefined,
        assigneeId: filterAssignee || undefined,
        completionBuckets: isCompletionFiltered ? selectedBucketSet : undefined,
        onlyBlockerChain,
        blockerChainNodeIds,
      }),
    [
      blockerChainNodeIds,
      dependencies,
      filterAssignee,
      filterModule,
      isCompletionFiltered,
      onlyBlockerChain,
      selectedBucketSet,
      tasks,
    ]
  );

  // ELK Layered async layout (lazy-loaded client-side, ~5-15ms for 60+ nodes)
  const [elkLayout, setElkLayout] = useState<DependencyGraphLayout | null>(null);
  const [layoutPending, setLayoutPending] = useState(true);
  const layoutSeqRef = useRef(0);
  const lastFittedKeyRef = useRef<string | null>(null);

  const layoutFilterKey = `${workspace.project.id}|${scopeMode}|${selectedBuckets.join(",")}|${filterModule}|${filterAssignee}|${onlyBlockerChain ? "1" : "0"}`;

  useEffect(() => {
    const seq = ++layoutSeqRef.current;
    let cancelled = false;

    if (visibleTasks.length === 0) {
      const empty = computeDependencyGraphLayout([], [], {
        includeIsolated: scopeMode === "all",
      });
      setElkLayout(empty);
      setLayoutPending(false);
      return;
    }

    setLayoutPending(true);
    void computeElkDependencyGraphLayout(visibleTasks, dependencies, {
      includeIsolated: scopeMode === "all",
    })
      .then((res) => {
        if (cancelled || seq !== layoutSeqRef.current) return;
        setElkLayout(res);
        setLayoutPending(false);
      })
      .catch(() => {
        if (cancelled || seq !== layoutSeqRef.current) return;
        // Graceful fallback to synchronous layered layout if ELK ever fails
        setElkLayout(
          computeDependencyGraphLayout(visibleTasks, dependencies, {
            includeIsolated: scopeMode === "all",
          })
        );
        setLayoutPending(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dependencies, scopeMode, visibleTasks]);

  const layout = useMemo<DependencyGraphLayout>(
    () =>
      elkLayout ?? {
        nodes: new Map(),
        orderedNodeIds: [],
        edges: [],
        edgeWaypoints: new Map(),
        edgeRoutes: new Map(),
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
      if (d.predecessorId !== d.successorId && visIds.has(d.predecessorId) && visIds.has(d.successorId)) {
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

  // Current bounding box including any dragged nodes
  const currentBounds = useMemo(() => {
    if (nodePositions.size === 0) return layout.bounds;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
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
  }, [layout.bounds, nodePositions]);

  // Click-locked deep chain focus (NEVER triggered by casual hover so canvas never flickers)
  const lockedFocusId =
    selectedNodeId && nodePositions.has(selectedNodeId) ? selectedNodeId : null;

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

  // Search matches
  const searchMatchedIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    for (const id of layout.orderedNodeIds) {
      const t = taskById.get(id);
      if (!t) continue;
      if (
        t.key.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        (t.assignee?.name.toLowerCase().includes(q) ?? false)
      ) {
        set.add(id);
      }
    }
    return set;
  }, [layout.orderedNodeIds, search, taskById]);

  const hasCustomOffsets = Object.keys(customOffsets).length > 0;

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

  // Clear temporary drag offsets when scope or filters change
  useEffect(() => {
    if (organizeRafRef.current !== null) {
      cancelAnimationFrame(organizeRafRef.current);
      organizeRafRef.current = null;
    }
    setCustomOffsets({});
  }, [layoutFilterKey]);

  // Auto-frame cleanly once ELK layout resolves for the current filter/scope key
  useEffect(() => {
    if (layoutPending || !elkLayout || elkLayout.nodes.size === 0) return;
    if (lastFittedKeyRef.current === layoutFilterKey) return;
    lastFittedKeyRef.current = layoutFilterKey;
    const raf = requestAnimationFrame(() => {
      fitToBounds(elkLayout.bounds, { readableFloor: READABLE_INITIAL_SCALE });
    });
    return () => cancelAnimationFrame(raf);
  }, [elkLayout, fitToBounds, layoutFilterKey, layoutPending]);

  // Smooth 60fps auto-organize: glides dragged cards AND connected Bézier edges back in lockstep
  // without destroying the user's current zoom level! If already organized, resets to readable root view.
  const handleAutoOrganize = useCallback(() => {
    if (organizeRafRef.current !== null) {
      cancelAnimationFrame(organizeRafRef.current);
      organizeRafRef.current = null;
    }

    const entries = Object.entries(customOffsets).filter(([id]) => layout.nodes.has(id));
    if (entries.length === 0) {
      fitToBounds(layout.bounds, { readableFloor: READABLE_INITIAL_SCALE });
      return;
    }

    const startTime = performance.now();
    const duration = 240;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Smooth cubic ease-out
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
  }, [customOffsets, fitToBounds, layout.bounds, layout.nodes]);

  // Clear selection on Escape
  useEffect(() => {
    if (!selectedNodeId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedNodeId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedNodeId]);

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

  // Free local node dragging (click locks focus; drag repositions locally)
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
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = pos.x;
    const origY = pos.y;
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
        setCustomOffsets((prev) => ({
          ...prev,
          [taskId]: {
            x: Math.round(origX + dx / s),
            y: Math.round(origY + dy / s),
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
  const selectedTask = lockedFocusId ? taskById.get(lockedFocusId) ?? null : null;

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

  return (
    <div className="flex h-full flex-col">
      {/* Slim Apple-Clean Control Bar */}
      <div className="relative z-dropdown flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-hairline bg-canvas px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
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
              placeholder="搜索任务回车定位..."
              className="w-44 pl-8 pr-7"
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

          {/* Unified Multi-Select Filter Popover (consistent with Kanban & Gantt) */}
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

                {/* Section 2: Module, Assignee & Blocker Chain */}
                <div className="space-y-3 border-t border-hairline px-4 py-3.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <Text variant="caption" tone="secondary">
                        模块
                      </Text>
                      <Select
                        size="sm"
                        aria-label="按模块筛选"
                        value={filterModule}
                        onChange={(e) => setFilterModule(e.target.value)}
                      >
                        <option value="">全部模块</option>
                        {modules.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </Select>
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

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5 text-caption text-fg-muted">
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
            {layout.nodes.size} 节点 · {layout.edges.length} 关联
          </Text>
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
                  ? "你可以切换查看「全部执行任务」，或在任务详情抽屉中配置前置依赖后在此查看左右关联链路。"
                  : "尝试清空模块或关键词筛选条件。"
              }
              action={
                scopeMode === "linked" && visibleTasks.length > 0 ? (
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
                )
              }
            />
          </div>
        ) : (
          /* Transformed World Plane (pure 2D translate+scale without will-change-transform so Chromium re-rasterizes vector text crisply on every zoom) */
          <div
            className="absolute left-0 top-0"
            style={{
              transform: `translate(${Math.round(viewport.tx)}px, ${Math.round(viewport.ty)}px) scale(${Math.round(viewport.scale * 1000) / 1000})`,
              transformOrigin: "0 0",
            }}
          >
            {/* SVG Dependency Curves Layer */}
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

            {/* Optional Isolated Tasks Section Header */}
            {layout.isolatedSectionY !== null && scopeMode === "all" && (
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

            {/* Task Node Cards */}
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

              // Card semantic color priority:
              // 1. Blocker root -> deep crimson (white ink)
              // 2. Downstream blocked chain -> soft red
              // 3. Done -> soft green
              // 4. In progress / review -> soft blue
              // 5. Todo / backlog -> crisp white (neutral dark in dark mode)
              const cardSurfaceClass = isBlockerRoot
                ? "bg-graph-blocked-root border-graph-blocked-root-border text-white"
                : isBlockerChain
                  ? "bg-graph-blocked-chain border-graph-blocked-chain-border text-fg"
                  : isDone
                    ? "bg-graph-done border-graph-done-border text-fg"
                    : isInProgress
                      ? "bg-graph-active border-graph-active-border text-fg"
                      : "bg-surface border-strong text-fg";

              return (
                <div
                  key={id}
                  data-graph-node="true"
                  onMouseDown={(e) => handleNodeMouseDown(id, e)}
                  onMouseEnter={() => setHoveredNodeId(id)}
                  onMouseLeave={() => setHoveredNodeId((prev) => (prev === id ? null : prev))}
                  onDoubleClick={() => onSelectTask(id)}
                  title={parentTask ? `所属父任务：${parentTask.key} ${parentTask.title}` : undefined}
                  style={{
                    left: pos.x,
                    top: pos.y,
                    width: GRAPH_NODE_WIDTH,
                    height: GRAPH_NODE_HEIGHT,
                  }}
                  className={cn(
                    "group absolute flex flex-col justify-between rounded-card border px-3.5 py-3 transition-[opacity,border-color,box-shadow] duration-[var(--duration-fast)]",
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
                  <div>
                    {/* Row 1: Status dot + Key + Semantic Tag + Detail shortcut */}
                    <div className="flex items-center justify-between gap-2">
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
                            isBlockerRoot ? "text-white/90" : "text-fg-secondary"
                          )}
                        >
                          {task.key}
                        </span>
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

                  {/* Row 3 & 4: Full-width Module + Footer (Assignee Avatar & Name + Due Date) */}
                  <div className="space-y-1.5">
                    {mod && (
                      <div
                        className={cn(
                          "flex items-center gap-1.5 text-caption leading-tight",
                          isBlockerRoot ? "text-white/80" : "text-fg-muted"
                        )}
                        title={mod.name}
                      >
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-pill"
                          style={{
                            backgroundColor: isBlockerRoot ? "rgba(255,255,255,0.85)" : mod.color,
                          }}
                        />
                        <span className="truncate">{mod.name}</span>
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
            className="absolute left-1/2 top-4 z-10 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-pill border border-hairline bg-elevated/92 px-3.5 py-1.5 shadow-ds-popover backdrop-blur-md"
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
              className="hidden max-w-[180px] truncate sm:inline"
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
            <Button
              variant="subtle"
              size="xs"
              onClick={() => onSelectTask(selectedTask.id)}
              className="h-6 shrink-0 rounded-pill px-2.5"
            >
              <span>查看详情</span>
              <ArrowUpRight className="h-3 w-3" />
            </Button>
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

        {/* Bottom-Left Frosted Zoom, Fit & Auto-Organize Controls */}
        {layout.nodes.size > 0 && (
          <div
            data-graph-hud="true"
            className="absolute bottom-4 left-4 z-10 flex items-center gap-1 rounded-pill border border-hairline bg-elevated/92 px-2 py-1 shadow-ds-popover backdrop-blur-md"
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
                  ? "平滑归位已拖动的卡片（保持当前缩放）"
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

            {lockedFocusId && (
              <IconButton
                size="xs"
                onClick={() => centerOnNode(lockedFocusId)}
                title="居中定位到当前选中节点"
              >
                <LocateFixed className="h-3.5 w-3.5" />
              </IconButton>
            )}
          </div>
        )}

        {/* Bottom-Right Subtle Interactive Minimap */}
        {layout.nodes.size > 0 && (
          <div
            data-graph-hud="true"
            onMouseDown={handleMinimapMouseDown}
            style={{ width: MINIMAP_W, height: MINIMAP_H }}
            title="点击或拖拽缩略图快速定位画布"
            className="absolute bottom-4 right-4 z-10 hidden cursor-crosshair overflow-hidden rounded-card border border-hairline bg-elevated/90 shadow-ds-popover backdrop-blur-md md:block"
          >
            {layout.orderedNodeIds.map((id) => {
              const pos = nodePositions.get(id);
              const task = taskById.get(id);
              if (!pos || !task) return null;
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
                  style={{ left, top, width: w, height: h }}
                  className={cn(
                    "pointer-events-none absolute rounded-[2px]",
                    rootBlocked
                      ? "bg-graph-blocked-root"
                      : chainBlocked
                        ? "bg-danger-solid/75"
                        : done
                          ? "bg-success-solid/80"
                          : active
                            ? "bg-accent/80"
                            : "bg-fg-muted/45"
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
    </div>
  );
}
