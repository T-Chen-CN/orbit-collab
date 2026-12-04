"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertOctagon, Calendar, GitCommitHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { addDays, cn, diffDays, formatIsoDate, startOfUtcDay } from "@/lib/utils";
import { ProjectWorkspaceData, TaskItem, ToastItem, UserSummary } from "@/types/orbit";

type ZoomMode = "day" | "week" | "month";

const ZOOM_ORDER: ZoomMode[] = ["month", "week", "day"];
const ZOOM_PX: Record<ZoomMode, number> = {
  day: 36,
  week: 20,
  month: 12,
};

const LEFT_COL_W = 290;
const ROW_HEIGHT = 40;
const HEADER_HEIGHT = 50;

interface DragState {
  taskId: string;
  mode: "move" | "resize-end" | "resize-start";
  startX: number;
  origStart: string;
  origDue: string;
  deltaDays: number;
}

export function GanttView({
  workspace,
  currentUser,
  onSelectTask,
  onRefresh,
  onToast,
}: {
  workspace: ProjectWorkspaceData;
  currentUser: UserSummary;
  onSelectTask: (id: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const { project, modules, tasks, dependencies } = workspace;
  const canWrite = currentUser.role !== "VIEWER";

  const [zoom, setZoom] = useState<ZoomMode>("day");
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pendingDates, setPendingDates] = useState<
    Record<string, { start: string; due: string }>
  >({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasAutoScrolledProject = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const dayWidth = ZOOM_PX[zoom];

  // Build ordered flat rows (Module header rows + parent tasks + indented subtasks)
  const rows = useMemo(() => {
    type Row =
      | { kind: "module"; id: string; name: string; color: string; percent: number }
      | { kind: "task"; task: TaskItem; isSubtask: boolean };

    const out: Row[] = [];
    const seenTaskIds = new Set<string>();

    for (const mod of modules) {
      const topTasks = tasks.filter((t) => t.moduleId === mod.id && !t.parentId);
      out.push({
        kind: "module",
        id: mod.id,
        name: mod.name,
        color: mod.color,
        percent: mod.progress.percent,
      });
      for (const t of topTasks) {
        out.push({ kind: "task", task: t, isSubtask: false });
        seenTaskIds.add(t.id);
        const subs = tasks.filter((s) => s.parentId === t.id);
        for (const s of subs) {
          out.push({ kind: "task", task: s, isSubtask: true });
          seenTaskIds.add(s.id);
        }
      }
    }

    const leftovers = tasks.filter((t) => !seenTaskIds.has(t.id));
    if (leftovers.length > 0) {
      out.push({
        kind: "module",
        id: "unassigned",
        name: "未归属模块",
        color: "#64748b",
        percent: 0,
      });
      for (const t of leftovers) {
        out.push({ kind: "task", task: t, isSubtask: Boolean(t.parentId) });
      }
    }

    return out;
  }, [modules, tasks]);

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
  const totalBodyHeight = rows.length * ROW_HEIGHT;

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

  // Map taskId -> bar pixel geometry for SVG dependency arrows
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

      const pending = pendingDates[t.id];
      if (pending) {
        startStr = pending.start;
        dueStr = pending.due;
      }

      if (dragState && dragState.taskId === t.id) {
        const origS = startOfUtcDay(dragState.origStart);
        const origE = startOfUtcDay(dragState.origDue);
        if (dragState.mode === "move") {
          startStr = formatIsoDate(addDays(origS, dragState.deltaDays));
          dueStr = formatIsoDate(addDays(origE, dragState.deltaDays));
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
  }, [rows, timelineStart, dayWidth, dragState, pendingDates]);

  function beginDrag(
    e: React.PointerEvent,
    task: TaskItem,
    mode: "move" | "resize-end" | "resize-start"
  ) {
    const origStart = task.startDate ?? task.dueDate;
    const origDue = task.dueDate ?? task.startDate;
    if (!origStart || !origDue) return;

    e.stopPropagation();

    const startX = e.clientX;
    let maxMovedPx = 0;
    let latestDelta = 0;

    if (!canWrite) {
      onSelectTask(task.id);
      return;
    }

    e.preventDefault();
    setDragState({
      taskId: task.id,
      mode,
      startX,
      origStart,
      origDue,
      deltaDays: 0,
    });

    function onMove(ev: PointerEvent) {
      const dx = ev.clientX - startX;
      maxMovedPx = Math.max(maxMovedPx, Math.abs(dx));
      const dDays = Math.round(dx / dayWidth);
      if (dDays !== latestDelta) {
        latestDelta = dDays;
        setDragState((prev) => (prev ? { ...prev, deltaDays: dDays } : null));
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

    async function onUp() {
      cleanupListeners();
      setDragState(null);

      // Single click without drag -> open detail drawer cleanly!
      if (maxMovedPx < 4 && mode === "move") {
        onSelectTask(task.id);
        return;
      }

      if (latestDelta === 0) return;

      const origS = startOfUtcDay(origStart!);
      const origE = startOfUtcDay(origDue!);
      let nextStart = origStart!;
      let nextDue = origDue!;

      if (mode === "move") {
        nextStart = formatIsoDate(addDays(origS, latestDelta));
        nextDue = formatIsoDate(addDays(origE, latestDelta));
      } else if (mode === "resize-end") {
        const candidate = addDays(origE, latestDelta);
        nextDue = formatIsoDate(candidate < origS ? origS : candidate);
      } else {
        const candidate = addDays(origS, latestDelta);
        nextStart = formatIsoDate(candidate > origE ? origE : candidate);
      }

      // Hold bar at its dropped position while PATCH + refresh completes (no snap-back flicker)
      setPendingDates((prev) => ({ ...prev, [task.id]: { start: nextStart, due: nextDue } }));

      try {
        const res = await apiFetch<{
          cascaded: { key: string; newDueDate: string }[];
          undoSnapshot: { taskId: string; startDate: string | null; dueDate: string | null }[];
        }>(`/api/tasks/${task.id}`, {
          method: "PATCH",
          body: JSON.stringify({ startDate: nextStart, dueDate: nextDue }),
        });

        await onRefresh();

        if (res.cascaded && res.cascaded.length > 0) {
          const snapshot = res.undoSnapshot;
          onToast({
            title: `${task.key} 延期已自动级联顺延 ${res.cascaded.length} 条下游任务`,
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
        } else {
          onToast({
            title: `已更新 ${task.key} 排期（${nextStart} ~ ${nextDue}）`,
            variant: "success",
          });
        }
      } catch (err) {
        onToast({
          title: err instanceof Error ? err.message : "排期更新失败",
          variant: "error",
        });
      } finally {
        setPendingDates((prev) => {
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

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2.5">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold text-[var(--text-primary)]">
            交互式甘特排期 & 依赖联动
          </h1>
          <span className="hidden items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-700 dark:text-indigo-300 md:inline-flex">
            <GitCommitHorizontal className="h-3.5 w-3.5" />
            拖拽任务条或右边缘延期将自动顺延下游任务（支持一键撤销 · 单击看详情）
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => scrollToToday("smooth")}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Calendar className="h-3.5 w-3.5" />
            定位今日
          </button>

          <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-0.5 text-xs">
            <button
              onClick={() => stepZoom(-1)}
              disabled={zoom === "month"}
              title="缩小时间粒度"
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            {(["day", "week", "month"] as ZoomMode[]).map((m) => (
              <button
                key={m}
                onClick={() => setZoom(m)}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors",
                  zoom === m
                    ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                )}
              >
                {m === "day" ? "日视图" : m === "week" ? "周视图" : "月视图"}
              </button>
            ))}
            <button
              onClick={() => stepZoom(1)}
              disabled={zoom === "day"}
              title="放大时间粒度"
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="hidden text-[11px] text-[var(--text-muted)] lg:inline">
            {dependencies.length} 条依赖线
          </span>
        </div>
      </div>

      {/* SINGLE UNIFIED SCROLL CONTAINER: guarantees 100% locked vertical sync + crisp sticky header/left column */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)]">
        <div style={{ width: LEFT_COL_W + totalWidth }} className="relative">
          {/* Sticky Top Header Row (z-30 > task bars z-10 & left col z-20) */}
          <div
            style={{ height: HEADER_HEIGHT, width: LEFT_COL_W + totalWidth }}
            className="sticky top-0 z-30 flex border-b border-[var(--border-strong)] bg-[var(--bg-sidebar)]"
          >
            {/* Top-left frozen corner (z-40) */}
            <div
              style={{ width: LEFT_COL_W }}
              className="sticky left-0 z-40 flex shrink-0 items-center justify-between border-r border-[var(--border-strong)] bg-[var(--bg-sidebar)] px-4 text-[11px] font-semibold text-[var(--text-secondary)]"
            >
              <span>模块 / 任务</span>
              <span>负责人</span>
            </div>

            {/* 2-Row Calendar Strip (Month spans on row 1, non-colliding Day ticks on row 2) */}
            <div style={{ width: totalWidth }} className="flex shrink-0 flex-col">
              {/* Row 1: Merged Month Headers */}
              <div className="flex h-6 border-b border-[var(--border-hairline)]">
                {monthSpans.map((span) => (
                  <div
                    key={span.key}
                    style={{ width: span.dayCount * dayWidth }}
                    className="flex shrink-0 items-center overflow-hidden border-r border-[var(--border-strong)] px-2 text-[11px] font-semibold text-[var(--text-primary)]"
                  >
                    <span className="truncate">{span.label}</span>
                  </div>
                ))}
              </div>

              {/* Row 2: Clean Non-Colliding Day Ticks */}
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
                    // Month zoom (12px/day): only label 1st and 15th so labels are >=160px apart, ZERO collisions!
                    if (dom === 1 || dom === 15) label = `${dom}日`;
                  }

                  return (
                    <div
                      key={d.iso}
                      style={{ width: dayWidth }}
                      className={cn(
                        "relative flex shrink-0 items-center justify-center border-r border-[var(--border-hairline)]/70 font-mono-code text-[10px] tabular-nums",
                        d.isWeekend && "bg-[var(--bg-subtle)]/70",
                        i === todayIndex
                          ? "bg-indigo-500/20 font-semibold text-indigo-700 dark:text-indigo-300"
                          : "text-[var(--text-muted)]"
                      )}
                    >
                      {label && (
                        <span className="whitespace-nowrap">
                          {label}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Unified Body Row: Sticky Left Task List + Right Timeline Canvas */}
          <div className="flex" style={{ height: totalBodyHeight }}>
            {/* Sticky Left Task Column (z-20 > bars z-10) */}
            <div
              style={{ width: LEFT_COL_W }}
              className="sticky left-0 z-20 shrink-0 border-r border-[var(--border-strong)] bg-[var(--bg-sidebar)]"
            >
              {rows.map((row) => {
                if (row.kind === "module") {
                  return (
                    <div
                      key={`m:${row.id}`}
                      style={{ height: ROW_HEIGHT }}
                      className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4"
                    >
                      <span className="flex items-center gap-2 truncate text-xs font-semibold text-[var(--text-primary)]">
                        <span
                          className="h-2 w-2 shrink-0 rounded-sm"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="truncate">{row.name}</span>
                      </span>
                      <span className="shrink-0 font-mono-code text-[11px] tabular-nums text-[var(--text-muted)]">
                        {row.percent}%
                      </span>
                    </div>
                  );
                }
                const t = row.task;
                return (
                  <div
                    key={`t:${t.id}`}
                    style={{ height: ROW_HEIGHT }}
                    onMouseEnter={() => setHoveredTaskId(t.id)}
                    onMouseLeave={() => setHoveredTaskId(null)}
                    onClick={() => onSelectTask(t.id)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 transition-colors",
                      row.isSubtask && "pl-7",
                      hoveredTaskId === t.id
                        ? "bg-[var(--bg-hover)]"
                        : "bg-[var(--bg-sidebar)] hover:bg-[var(--bg-hover)]"
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {t.isBlocked && (
                        <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                      )}
                      <span className="shrink-0 font-mono-code text-[10px] text-[var(--text-muted)]">
                        {t.key}
                      </span>
                      <span className="truncate text-xs text-[var(--text-primary)]">{t.title}</span>
                    </div>
                    {t.assignee && (
                      <Avatar name={t.assignee.name} color={t.assignee.avatarColor} size="xs" />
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
                      "h-full shrink-0 border-r border-[var(--border-hairline)]/60",
                      d.isWeekend && "bg-[var(--bg-subtle)]/40",
                      i === todayIndex && "bg-indigo-500/[0.07]"
                    )}
                  />
                ))}
              </div>

              {/* Today Vertical Accent Line */}
              {todayIndex >= 0 && todayIndex < days.length && (
                <div
                  style={{ left: todayIndex * dayWidth + dayWidth / 2 }}
                  className="pointer-events-none absolute bottom-0 top-0 z-[2] w-[1.5px] bg-indigo-500/80"
                />
              )}

              {/* Horizontal Row Stripes */}
              {rows.map((row, idx) => (
                <div
                  key={row.kind === "module" ? `rm:${row.id}` : `rt:${row.task.id}`}
                  style={{ top: idx * ROW_HEIGHT, height: ROW_HEIGHT }}
                  className={cn(
                    "pointer-events-none absolute left-0 right-0 border-b border-[var(--border-hairline)]/70",
                    row.kind === "module" && "bg-[var(--bg-subtle)]/55"
                  )}
                />
              ))}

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
                    <path d="M0,0 L6,3 L0,6 Z" fill="#64748b" />
                  </marker>
                  <marker
                    id="gantt-arrow-active"
                    markerWidth="7"
                    markerHeight="7"
                    refX="5.5"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M0,0 L7,3.5 L0,7 Z" fill="#6366f1" />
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
                      stroke={highlighted ? "#6366f1" : "#64748b"}
                      strokeOpacity={highlighted ? 0.95 : 0.45}
                      strokeWidth={highlighted ? 2 : 1.25}
                      markerEnd={highlighted ? "url(#gantt-arrow-active)" : "url(#gantt-arrow)"}
                    />
                  );
                })}
              </svg>

              {/* Draggable Task Bars (z-10, strictly below sticky header z-30 and sticky left col z-20) */}
              {rows.map((row, idx) => {
                if (row.kind !== "task") return null;
                const t = row.task;
                const geo = taskGeometry.get(t.id);
                if (!geo) return null;

                const isDone = t.status.category === "DONE";
                const isDragging = dragState?.taskId === t.id;
                const barBg = t.isBlocked
                  ? "bg-rose-500/15 border-rose-500 text-rose-800 dark:bg-rose-500/25 dark:text-rose-200"
                  : isDone
                    ? "bg-emerald-500/15 border-emerald-500/75 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200"
                    : t.isOverdue
                      ? "bg-amber-500/15 border-amber-500 text-amber-900 dark:bg-amber-500/25 dark:text-amber-200"
                      : t.subtaskCount > 0
                        ? "bg-indigo-500/15 border-indigo-500/70 text-indigo-950 dark:bg-indigo-500/25 dark:text-indigo-100"
                        : "bg-indigo-600 border-indigo-500 text-white";

                return (
                  <div
                    key={`bar:${t.id}`}
                    style={{
                      left: geo.left,
                      top: idx * ROW_HEIGHT + 7,
                      width: geo.width,
                      height: ROW_HEIGHT - 14,
                    }}
                    onMouseEnter={() => setHoveredTaskId(t.id)}
                    onMouseLeave={() => setHoveredTaskId(null)}
                    onPointerDown={(e) => beginDrag(e, t, "move")}
                    title={`${t.key} ${t.title}（${geo.start} ~ ${geo.due}）· 单击看详情 / 拖动调期`}
                    className={cn(
                      "group absolute z-10 flex select-none items-center rounded-md border px-2 text-[11px] font-medium shadow-xs transition-shadow",
                      canWrite ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                      barBg,
                      isDragging && "z-[15] shadow-lg ring-2 ring-indigo-500"
                    )}
                  >
                    {canWrite && (
                      <div
                        onPointerDown={(e) => beginDrag(e, t, "resize-start")}
                        className="absolute bottom-0 left-0 top-0 w-2 cursor-ew-resize rounded-l-md hover:bg-black/15 dark:hover:bg-white/25"
                      />
                    )}

                    <span className="truncate">
                      {t.key} · {t.title}
                    </span>

                    {canWrite && (
                      <div
                        onPointerDown={(e) => beginDrag(e, t, "resize-end")}
                        className="absolute bottom-0 right-0 top-0 w-2 cursor-ew-resize rounded-r-md hover:bg-black/15 dark:hover:bg-white/30"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
