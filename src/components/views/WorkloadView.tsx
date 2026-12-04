"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarRange, ChevronLeft, ChevronRight, Users } from "lucide-react";
import { Avatar } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { addDays, cn, diffDays, formatIsoDate, startOfUtcDay } from "@/lib/utils";
import { ToastItem, UserSummary, WorkloadResponse } from "@/types/orbit";

export interface WorkloadNavTarget {
  focusUserId: string;
  startDate?: string;
  nonce: number;
}

const LEFT_MEMBER_W = 224;
const DAY_COL_W = 54;
const LANE_HEIGHT = 28;

type WorkloadTask = WorkloadResponse["rows"][number]["tasks"][number];

interface PackedBar {
  task: WorkloadTask;
  clampedStart: number;
  clampedEnd: number;
  lane: number;
}

interface PointerDragPreview {
  taskId: string;
  key: string;
  title: string;
  fromUserId: string;
  targetUserId: string;
  overMemberCard: boolean;
  deltaDays: number;
  clientX: number;
  clientY: number;
}

/**
 * Greedy interval packing: filters to tasks visible inside [rangeStart, rangeEnd]
 * and packs non-overlapping tasks onto the same horizontal lane to eliminate empty gaps.
 */
function packVisibleTasks(
  tasks: WorkloadTask[],
  rangeStart: string,
  totalDays: number
): { bars: PackedBar[]; laneCount: number } {
  const visible: {
    task: WorkloadTask;
    clampedStart: number;
    clampedEnd: number;
  }[] = [];

  for (const t of tasks) {
    if (!t.startDateStr || !t.dueDateStr) continue;
    const startOffset = diffDays(rangeStart, t.startDateStr);
    const endOffset = diffDays(rangeStart, t.dueDateStr);
    if (endOffset < 0 || startOffset >= totalDays) continue;

    visible.push({
      task: t,
      clampedStart: Math.max(0, startOffset),
      clampedEnd: Math.min(totalDays - 1, endOffset),
    });
  }

  visible.sort((a, b) => a.clampedStart - b.clampedStart || b.clampedEnd - a.clampedEnd);

  const laneEnds: number[] = [];
  const bars: PackedBar[] = [];

  for (const item of visible) {
    let assignedLane = -1;
    for (let l = 0; l < laneEnds.length; l++) {
      if (laneEnds[l] < item.clampedStart) {
        assignedLane = l;
        laneEnds[l] = item.clampedEnd;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEnds.length;
      laneEnds.push(item.clampedEnd);
    }
    bars.push({ ...item, lane: assignedLane });
  }

  return { bars, laneCount: Math.max(1, laneEnds.length) };
}

export function WorkloadView({
  projectId,
  currentUser,
  onSelectTask,
  onRefreshProject,
  onToast,
  refreshSignal,
  navTarget,
  onOpenGanttForMember,
}: {
  projectId: string;
  currentUser: UserSummary;
  onSelectTask: (id: string, projectId?: string) => void;
  onRefreshProject: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
  refreshSignal: number;
  navTarget?: WorkloadNavTarget | null;
  onOpenGanttForMember?: (userId: string) => void;
}) {
  const canWrite = currentUser.role !== "VIEWER";
  const [startDate, setStartDate] = useState(
    () => navTarget?.startDate ?? formatIsoDate(addDays(new Date(), -2))
  );
  const [daysCount, setDaysCount] = useState(21);
  const [scopeAllProjects, setScopeAllProjects] = useState(true);
  const [data, setData] = useState<WorkloadResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragPreview, setDragPreview] = useState<PointerDragPreview | null>(null);
  const [highlightedUserId, setHighlightedUserId] = useState<string | null>(null);
  const [pendingFocusUserId, setPendingFocusUserId] = useState<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const memberRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!navTarget) return;
    if (navTarget.startDate) {
      setStartDate(navTarget.startDate);
    }
    setPendingFocusUserId(navTarget.focusUserId);
  }, [navTarget]);

  useEffect(() => {
    if (!pendingFocusUserId || !data) return;
    const exists = data.rows.some((r) => r.user.id === pendingFocusUserId);
    if (!exists) return;
    const el = memberRowRefs.current[pendingFocusUserId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setHighlightedUserId(pendingFocusUserId);
    setPendingFocusUserId(null);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedUserId(null);
    }, 2600);
  }, [pendingFocusUserId, data]);

  const loadWorkload = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        startDate,
        days: String(daysCount),
      });
      if (!scopeAllProjects) qs.set("projectId", projectId);
      const res = await apiFetch<WorkloadResponse>(`/api/workload?${qs.toString()}`);
      setData(res);
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "加载人员负载矩阵失败",
        variant: "error",
      });
    } finally {
      setLoading(false);
    }
  }, [startDate, daysCount, scopeAllProjects, projectId, onToast]);

  useEffect(() => {
    loadWorkload();
  }, [loadWorkload, refreshSignal]);

  function beginBarPointerDrag(
    e: React.PointerEvent,
    task: WorkloadTask,
    fromUserId: string
  ) {
    if (e.button !== 0) return;
    if (!canWrite) {
      onSelectTask(task.id, task.projectId);
      return;
    }

    const origStart = task.startDateStr;
    const origDue = task.dueDateStr;
    if (!origStart || !origDue) {
      onSelectTask(task.id, task.projectId);
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let latestTargetUserId = fromUserId;
    let latestDeltaDays = 0;

    function resolveHit(clientX: number, clientY: number) {
      const els = document.elementsFromPoint(clientX, clientY);
      let hitUserId = fromUserId;
      let hitMemberCard = false;
      for (const el of els) {
        const htmlEl = el as HTMLElement;
        if (htmlEl.dataset?.workloadMemberCard === "true") {
          hitMemberCard = true;
        }
        if (htmlEl.dataset?.workloadUserId) {
          hitUserId = htmlEl.dataset.workloadUserId;
          break;
        }
      }
      return { hitUserId, hitMemberCard };
    }

    function onPointerMove(ev: PointerEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;

      const { hitUserId, hitMemberCard } = resolveHit(ev.clientX, ev.clientY);
      latestTargetUserId = hitUserId;
      latestDeltaDays = hitMemberCard ? 0 : Math.round(dx / DAY_COL_W);

      setDragPreview({
        taskId: task.id,
        key: task.key,
        title: task.title,
        fromUserId,
        targetUserId: hitUserId,
        overMemberCard: hitMemberCard,
        deltaDays: latestDeltaDays,
        clientX: ev.clientX,
        clientY: ev.clientY,
      });
    }

    const cleanupListeners = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      dragCleanupRef.current = null;
    };

    function onPointerCancel() {
      cleanupListeners();
      setDragPreview(null);
    }

    async function onPointerUp(ev: PointerEvent) {
      cleanupListeners();
      setDragPreview(null);

      if (!moved) {
        onSelectTask(task.id, task.projectId);
        return;
      }

      const { hitUserId, hitMemberCard } = resolveHit(ev.clientX, ev.clientY);
      const targetUserId = hitUserId || latestTargetUserId;
      const deltaDays = hitMemberCard ? 0 : Math.round((ev.clientX - startX) / DAY_COL_W);

      const patch: Record<string, unknown> = {};
      const reassigned = targetUserId !== fromUserId;
      if (reassigned) {
        patch.assigneeId = targetUserId;
      }
      if (deltaDays !== 0) {
        patch.startDate = formatIsoDate(addDays(origStart!, deltaDays));
        patch.dueDate = formatIsoDate(addDays(origDue!, deltaDays));
      }

      if (Object.keys(patch).length === 0) return;

      try {
        const res = await apiFetch<{
          cascaded: { key: string; newDueDate: string }[];
          undoSnapshot: { taskId: string; startDate: string | null; dueDate: string | null }[];
        }>(`/api/tasks/${task.id}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        await Promise.all([loadWorkload(), onRefreshProject()]);

        if (res.cascaded && res.cascaded.length > 0) {
          onToast({
            title: `已调整 ${task.key} 并自动顺延 ${res.cascaded.length} 条下游任务`,
            variant: "warning",
            actionLabel: "撤销顺延",
            onAction: async () => {
              await apiFetch("/api/tasks/restore-schedule", {
                method: "POST",
                body: JSON.stringify({ projectId: task.projectId, items: res.undoSnapshot }),
              });
              await Promise.all([loadWorkload(), onRefreshProject()]);
            },
          });
        } else {
          const targetUserName = data?.rows.find((r) => r.user.id === targetUserId)?.user.name;
          const msg = reassigned
            ? `已将 ${task.key} 改派给「${targetUserName ?? "新成员"}」${
                patch.startDate ? `（排期 ${patch.startDate} ~ ${patch.dueDate}）` : "（原排期不变）"
              }`
            : `已调整 ${task.key} 排期为 ${patch.startDate} ~ ${patch.dueDate}`;
          onToast({ title: msg, variant: "success" });
        }
      } catch (err) {
        onToast({ title: err instanceof Error ? err.message : "调整失败", variant: "error" });
      }
    }

    dragCleanupRef.current = cleanupListeners;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  }

  const todayIso = formatIsoDate(new Date());
  const timelineW = (data?.days.length ?? daysCount) * DAY_COL_W;
  const targetUserName = dragPreview
    ? data?.rows.find((r) => r.user.id === dragPreview.targetUserId)?.user.name
    : null;

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2.5">
        <div className="flex items-center gap-3">
          <h1 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Users className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
            成员 × 日历排期与负载矩阵
          </h1>
          <div className="hidden items-center gap-2.5 text-[11px] lg:flex">
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500/25 ring-1 ring-emerald-500/60" />
              正常
            </span>
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-500/25 ring-1 ring-amber-500/60" />
              饱和
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
              <span className="h-2.5 w-2.5 rounded-xs bg-rose-500/30 ring-1 ring-rose-500/70" />
              超载 (&gt;106%)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-0.5 text-xs">
            <button
              onClick={() => setScopeAllProjects(true)}
              className={cn(
                "rounded-md px-2.5 py-1",
                scopeAllProjects
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)]"
              )}
            >
              跨全部项目真实负载
            </button>
            <button
              onClick={() => setScopeAllProjects(false)}
              className={cn(
                "rounded-md px-2.5 py-1",
                !scopeAllProjects
                  ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)]"
              )}
            >
              仅当前项目
            </button>
          </div>

          <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs">
            <button
              onClick={() => setStartDate(formatIsoDate(addDays(startDate, -7)))}
              title="往前一周"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setStartDate(formatIsoDate(addDays(new Date(), -2)))}
              className="border-x border-[var(--border-hairline)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              今天
            </button>
            <button
              onClick={() => setStartDate(formatIsoDate(addDays(startDate, 7)))}
              title="往后一周"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            value={daysCount}
            onChange={(e) => setDaysCount(Number(e.target.value))}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs outline-none"
          >
            <option value={14}>14 天</option>
            <option value={21}>21 天</option>
            <option value={30}>30 天</option>
          </select>
        </div>
      </div>

      {/* Direct overflow-auto scroll container so sticky left & top work 100% natively */}
      <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg-canvas)]">
        {loading && !data ? (
          <div className="py-16 text-center text-xs text-[var(--text-muted)]">
            正在计算团队成员日负载热力图...
          </div>
        ) : data ? (
          <div style={{ width: LEFT_MEMBER_W + timelineW }} className="relative">
            {/* Sticky Header Row (z-30) */}
            <div className="sticky top-0 z-30 flex border-b border-[var(--border-strong)] bg-[var(--bg-sidebar)]">
              <div
                style={{ width: LEFT_MEMBER_W }}
                className="sticky left-0 z-40 flex shrink-0 items-center justify-between border-r border-[var(--border-strong)] bg-[var(--bg-sidebar)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)]"
              >
                <span>研发成员</span>
                <span className="text-[10px] font-normal text-[var(--text-muted)]">
                  拖至成员卡原地改派
                </span>
              </div>
              <div className="flex">
                {data.days.map((d) => {
                  const dt = startOfUtcDay(d);
                  const dow = dt.getUTCDay();
                  const isWeekend = dow === 0 || dow === 6;
                  const weekday = ["日", "一", "二", "三", "四", "五", "六"][dow];
                  return (
                    <div
                      key={d}
                      style={{ width: DAY_COL_W }}
                      className={cn(
                        "shrink-0 border-r border-[var(--border-hairline)] py-1.5 text-center font-mono-code tabular-nums",
                        isWeekend && "bg-[var(--bg-subtle)]/70",
                        d === todayIso && "bg-indigo-500/18 text-indigo-700 dark:text-indigo-300"
                      )}
                    >
                      <div className="text-[10px] text-[var(--text-muted)]">周{weekday}</div>
                      <div className="text-[11px] font-medium text-[var(--text-primary)]">
                        {d.slice(5)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Member Rows */}
            {data.rows.map((row) => {
              const isDropHighlight =
                dragPreview !== null &&
                dragPreview.targetUserId === row.user.id &&
                dragPreview.fromUserId !== row.user.id;
              const isFocusedHighlight = highlightedUserId === row.user.id;
              const { bars, laneCount } = packVisibleTasks(
                row.tasks,
                data.rangeStart,
                data.days.length
              );
              const barsHeight = Math.max(40, laneCount * LANE_HEIGHT + 12);

              return (
                <div
                  key={row.user.id}
                  ref={(el) => {
                    memberRowRefs.current[row.user.id] = el;
                  }}
                  data-workload-user-id={row.user.id}
                  className={cn(
                    "flex border-b border-[var(--border-hairline)] transition-colors",
                    isDropHighlight && "bg-indigo-500/10 ring-1 ring-inset ring-indigo-500/70",
                    isFocusedHighlight && "bg-indigo-500/12 ring-2 ring-inset ring-indigo-500"
                  )}
                >
                  {/* Sticky Member Info Card (dropping here keeps original dates intact!) */}
                  <div
                    style={{ width: LEFT_MEMBER_W }}
                    data-workload-user-id={row.user.id}
                    data-workload-member-card="true"
                    className={cn(
                      "sticky left-0 z-20 flex shrink-0 flex-col justify-between border-r border-[var(--border-strong)] p-3 transition-colors",
                      isDropHighlight || isFocusedHighlight
                        ? "bg-indigo-500/15"
                        : "bg-[var(--bg-surface)]"
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar name={row.user.name} color={row.user.avatarColor} size="md" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {row.user.name}
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-muted)]">
                          {row.user.title} · {row.user.dailyCapacityHours}h/天
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] tabular-nums">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                          {row.activeTaskCount} 项进行中
                        </span>
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                          {row.totalEstimatedHours}h
                        </span>
                        {row.overloadedDays > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 font-medium text-rose-700 dark:text-rose-300">
                            <AlertTriangle className="h-3 w-3" />
                            超载 {row.overloadedDays} 天
                          </span>
                        )}
                      </div>
                      {onOpenGanttForMember && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenGanttForMember(row.user.id);
                          }}
                          title={`前往「甘特排期（按人员）」查看并拖拽调整 ${row.user.name} 的排期与依赖链`}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] transition-colors hover:border-indigo-500/60 hover:bg-indigo-500/10 hover:text-indigo-600 dark:hover:text-indigo-300"
                        >
                          <CalendarRange className="h-3 w-3" />
                          甘特排期
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right Heatmap Strip + Compact Packed Task Bars */}
                  <div className="flex flex-col" data-workload-user-id={row.user.id}>
                    {/* Heatmap Strip */}
                    <div className="flex border-b border-[var(--border-hairline)]/60">
                      {data.days.map((d) => {
                        const cell = row.dailyLoad[d];
                        const levelClass =
                          cell.level === "overloaded"
                            ? "bg-rose-500/20 text-rose-700 dark:bg-rose-500/25 dark:text-rose-300 font-semibold"
                            : cell.level === "saturated"
                              ? "bg-amber-500/20 text-amber-800 dark:text-amber-300 font-medium"
                              : cell.level === "normal"
                                ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                                : "text-[var(--text-muted)]/40";
                        return (
                          <div
                            key={d}
                            style={{ width: DAY_COL_W }}
                            title={`${row.user.name} · ${d}：预计投入 ${cell.hours}h（${cell.taskCount} 项任务）`}
                            className={cn(
                              "flex h-7 shrink-0 items-center justify-center border-r border-[var(--border-hairline)]/60 font-mono-code text-[10px] tabular-nums",
                              levelClass
                            )}
                          >
                            {cell.hours > 0 ? `${cell.hours}h` : "—"}
                          </div>
                        );
                      })}
                    </div>

                    {/* Packed Task Bars Area */}
                    <div
                      style={{ height: barsHeight, width: timelineW }}
                      className="relative"
                      data-workload-user-id={row.user.id}
                    >
                      {/* Background day grid cells */}
                      <div className="pointer-events-none absolute inset-0 flex">
                        {data.days.map((d) => {
                          const dow = startOfUtcDay(d).getUTCDay();
                          const isWeekend = dow === 0 || dow === 6;
                          return (
                            <div
                              key={d}
                              style={{ width: DAY_COL_W }}
                              className={cn(
                                "h-full shrink-0 border-r border-[var(--border-hairline)]/40",
                                isWeekend && "bg-[var(--bg-subtle)]/35",
                                d === todayIso && "bg-indigo-500/[0.06]"
                              )}
                            />
                          );
                        })}
                      </div>

                      {bars.map((item) => {
                        const t = item.task;
                        const left = item.clampedStart * DAY_COL_W + 2;
                        const width = Math.max(
                          DAY_COL_W - 4,
                          (item.clampedEnd - item.clampedStart + 1) * DAY_COL_W - 4
                        );
                        const isBeingDragged = dragPreview?.taskId === t.id;

                        return (
                          <div
                            key={t.id}
                            onPointerDown={(e) => beginBarPointerDrag(e, t, row.user.id)}
                            style={{ left, width, top: item.lane * LANE_HEIGHT + 6, height: 22 }}
                            title={`${t.key} ${t.title}（日均 ${t.dailyHours}h · ${t.startDateStr} ~ ${t.dueDateStr}）· 单击看详情 / 拖动改派或调排期`}
                            className={cn(
                              "absolute z-10 flex select-none items-center justify-between gap-1 rounded border px-2 text-[11px] font-medium shadow-xs transition-opacity",
                              canWrite ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                              t.isBlocked
                                ? "border-rose-500/80 bg-rose-500/15 text-rose-800 dark:bg-rose-500/25 dark:text-rose-200"
                                : "border-indigo-500/60 bg-indigo-500/15 text-indigo-950 hover:bg-indigo-500/25 dark:bg-indigo-500/25 dark:text-indigo-100",
                              isBeingDragged && "opacity-35 ring-2 ring-indigo-500"
                            )}
                          >
                            <span className="truncate">
                              <span className="font-mono-code text-[10px] opacity-80">{t.key}</span>{" "}
                              {t.title}
                            </span>
                            <span className="shrink-0 font-mono-code text-[10px] opacity-80">
                              {t.dailyHours}h/d
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Smooth Floating Pointer Drag Ghost */}
      {dragPreview && (
        <div
          style={{
            left: dragPreview.clientX + 14,
            top: dragPreview.clientY + 12,
          }}
          className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-lg border border-indigo-500 bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-2xl"
        >
          <span className="font-mono-code text-[11px] text-indigo-500">{dragPreview.key}</span>
          <span className="max-w-[160px] truncate">{dragPreview.title}</span>
          {dragPreview.targetUserId !== dragPreview.fromUserId && targetUserName && (
            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
              → {targetUserName}
            </span>
          )}
          {dragPreview.deltaDays !== 0 && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono-code text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              {dragPreview.deltaDays > 0 ? `+${dragPreview.deltaDays}` : dragPreview.deltaDays} 天
            </span>
          )}
        </div>
      )}
    </div>
  );
}
