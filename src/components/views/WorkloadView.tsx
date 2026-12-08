"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CalendarRange, ChevronLeft, ChevronRight } from "lucide-react";
import { Avatar, Badge, Button, SegmentedControl, Spinner, Text } from "@/design-system";
import { reportsApi, tasksApi } from "@/client/api";
import {
  addDays,
  canRoleEditTask,
  cn,
  diffDays,
  formatIsoDate,
  formatLocalIsoDate,
  startOfUtcDay,
  todayLocalAsUtcDate,
} from "@/shared/utils";
import { ToastItem, UserSummary, WorkloadResponse } from "@/shared/types/orbit";

export interface WorkloadNavTarget {
  focusUserId: string;
  startDate?: string;
  nonce: number;
}

const LEFT_MEMBER_W = 252;
const DAY_COL_W = 58;
const LANE_HEIGHT = 32;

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
  const isAdmin = currentUser.role === "ADMIN";
  const [startDate, setStartDate] = useState(
    () => navTarget?.startDate ?? formatIsoDate(addDays(todayLocalAsUtcDate(), -2))
  );
  const [daysCount, setDaysCount] = useState(14);
  const [scopeAllProjects, setScopeAllProjects] = useState(true);
  const [data, setData] = useState<WorkloadResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragPreview, setDragPreview] = useState<PointerDragPreview | null>(null);
  const [highlightedUserId, setHighlightedUserId] = useState<string | null>(null);
  const [pendingFocusUserId, setPendingFocusUserId] = useState<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const memberRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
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
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoading(true);
    try {
      const res = await reportsApi.getWorkload(
        {
          startDate,
          days: daysCount,
          projectId: scopeAllProjects ? undefined : projectId,
        },
        { signal: controller.signal }
      );
      if (seq !== reqSeqRef.current) return;
      setData(res);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return;
      }
      if (seq !== reqSeqRef.current) return;
      onToast({
        title: err instanceof Error ? err.message : "加载人员负载矩阵失败",
        variant: "error",
      });
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [startDate, daysCount, scopeAllProjects, projectId, onToast]);

  const loadWorkloadRef = useRef(loadWorkload);
  useEffect(() => {
    loadWorkloadRef.current = loadWorkload;
  }, [loadWorkload]);

  const onRefreshProjectRef = useRef(onRefreshProject);
  useEffect(() => {
    onRefreshProjectRef.current = onRefreshProject;
  }, [onRefreshProject]);

  useEffect(() => {
    loadWorkload();
  }, [loadWorkload, refreshSignal]);

  function beginBarPointerDrag(
    e: React.PointerEvent,
    task: WorkloadTask,
    fromUserId: string
  ) {
    if (e.button !== 0) return;
    if (!canRoleEditTask(currentUser.role, currentUser.id, task.assigneeId)) {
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
      if (!isAdmin) {
        return { hitUserId: fromUserId, hitMemberCard: false };
      }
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
      const reassigned = isAdmin && targetUserId !== fromUserId;
      if (reassigned) {
        patch.assigneeId = targetUserId;
      }
      if (deltaDays !== 0) {
        patch.startDate = formatIsoDate(addDays(origStart!, deltaDays));
        patch.dueDate = formatIsoDate(addDays(origDue!, deltaDays));
      }

      if (Object.keys(patch).length === 0) return;

      try {
        const res = await tasksApi.update(task.id, patch);
        await Promise.all([loadWorkloadRef.current(), onRefreshProjectRef.current()]);

        if (res.cascaded && res.cascaded.length > 0) {
          const snapshot = res.undoSnapshot;
          onToast({
            title: `已调整 ${task.key} 并自动顺延 ${res.cascaded.length} 条下游任务`,
            variant: "warning",
            actionLabel: "撤销顺延",
            onAction: async () => {
              try {
                await tasksApi.restoreSchedule({
                  projectId: task.projectId,
                  items: snapshot,
                });
                await Promise.all([loadWorkloadRef.current(), onRefreshProjectRef.current()]);
              } catch (undoErr) {
                onToast({
                  title: undoErr instanceof Error ? undoErr.message : "撤销排期顺延失败",
                  variant: "error",
                });
              }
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

  const todayIso = formatLocalIsoDate();
  const timelineW = (data?.days.length ?? daysCount) * DAY_COL_W;
  const targetUserName = dragPreview
    ? data?.rows.find((r) => r.user.id === dragPreview.targetUserId)?.user.name
    : null;

  return (
    <div className="flex h-full flex-col">
      {/* Slim Unified Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-hairline bg-canvas px-5 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            size="xs"
            value={scopeAllProjects ? "all" : "project"}
            onChange={(val) => setScopeAllProjects(val === "all")}
            options={[
              { value: "all", label: "全项目负载" },
              { value: "project", label: "仅当前项目" },
            ]}
          />

          <div className="hidden items-center gap-3 text-caption text-fg-muted lg:flex">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-success-solid/55" />
              正常
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-warning-solid/70" />
              饱和
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-xs bg-danger-solid/80" />
              超载
            </span>
            {scopeAllProjects && (
              <span className="inline-flex items-center gap-1.5 border-l border-hairline pl-3">
                <span className="h-2 w-3 rounded-[2px] border border-dashed border-strong" />
                其他项目
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-7 items-center rounded-control border border-hairline bg-surface text-caption shadow-ds-xs">
            <button
              type="button"
              onClick={() => setStartDate(formatIsoDate(addDays(startDate, -7)))}
              title="往前一周"
              className="px-1.5 text-fg-muted transition-colors hover:text-fg"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setStartDate(formatIsoDate(addDays(todayLocalAsUtcDate(), -2)))}
              className="border-x border-hairline px-2.5 py-0.5 text-caption text-fg-secondary transition-colors hover:text-fg"
            >
              今天
            </button>
            <button
              type="button"
              onClick={() => setStartDate(formatIsoDate(addDays(startDate, 7)))}
              title="往后一周"
              className="px-1.5 text-fg-muted transition-colors hover:text-fg"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <SegmentedControl
            size="xs"
            value={String(daysCount) as "14" | "21" | "30"}
            onChange={(val) => setDaysCount(Number(val))}
            options={[
              { value: "14", label: "14天" },
              { value: "21", label: "21天" },
              { value: "30", label: "30天" },
            ]}
          />
        </div>
      </div>

      {/* Scrollable Matrix */}
      <div className="isolate min-h-0 flex-1 overflow-auto bg-canvas">
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-16 text-caption text-fg-muted">
            <Spinner size="sm" />
            <span>正在计算团队成员日负载热力图...</span>
          </div>
        ) : data ? (
          <div style={{ width: LEFT_MEMBER_W + timelineW }} className="relative">
            {/* Sticky Header Row */}
            <div className="sticky top-0 z-30 flex border-b border-hairline bg-sidebar">
              <div
                style={{ width: LEFT_MEMBER_W }}
                className="sticky left-0 z-40 flex shrink-0 items-center justify-between border-r border-hairline bg-sidebar px-4 py-2 text-caption font-semibold text-fg-secondary"
              >
                <span>研发成员</span>
                {isAdmin && <span className="text-micro font-normal text-fg-muted">拖至成员卡改派</span>}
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
                        "shrink-0 border-r border-hairline/60 py-1.5 text-center font-mono-code tabular-nums",
                        isWeekend && "bg-weekend",
                        d === todayIso && "bg-accent-soft text-accent"
                      )}
                    >
                      <div className="text-micro text-fg-muted">周{weekday}</div>
                      <div
                        className={cn(
                          "text-caption font-medium",
                          d === todayIso ? "text-accent" : "text-fg"
                        )}
                      >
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

              const nextScheduledTask =
                bars.length === 0
                  ? row.tasks
                      .filter((t) => Boolean(t.startDateStr))
                      .sort((a, b) => (a.startDateStr ?? "").localeCompare(b.startDateStr ?? ""))[0] ?? null
                  : null;

              return (
                <div
                  key={row.user.id}
                  ref={(el) => {
                    memberRowRefs.current[row.user.id] = el;
                  }}
                  data-workload-user-id={row.user.id}
                  className={cn(
                    "flex border-b border-hairline transition-colors duration-[var(--duration-fast)]",
                    isDropHighlight && "bg-accent-soft ring-1 ring-inset ring-accent",
                    isFocusedHighlight && "bg-accent-soft ring-2 ring-inset ring-accent"
                  )}
                >
                  {/* Sticky Member Info Card */}
                  <div
                    style={{ width: LEFT_MEMBER_W }}
                    data-workload-user-id={row.user.id}
                    data-workload-member-card="true"
                    className={cn(
                      "sticky left-0 z-20 flex shrink-0 flex-col justify-between border-r border-hairline p-3 transition-colors duration-[var(--duration-fast)]",
                      isDropHighlight || isFocusedHighlight ? "bg-accent-soft" : "bg-surface"
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar name={row.user.name} color={row.user.avatarColor} src={row.user.avatarUrl} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <Text as="span" variant="label" className="truncate font-semibold">
                            {row.user.name}
                          </Text>
                          <Text as="span" variant="micro" tone="muted" className="shrink-0 font-mono-code">
                            {row.user.dailyCapacityHours}h/d
                          </Text>
                        </div>
                        <Text variant="caption" tone="muted" className="truncate">
                          {row.user.title}
                        </Text>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-caption tabular-nums">
                      <div className="flex flex-wrap items-center gap-1.5 text-fg-secondary">
                        <Text as="span" variant="micro" tone="secondary" className="font-mono-code">
                          {row.activeTaskCount} 项 · {row.totalEstimatedHours}h
                        </Text>
                        {row.overloadedDays > 0 && (
                          <Badge tone="danger" size="xs">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            超载 {row.overloadedDays}d
                          </Badge>
                        )}
                      </div>
                      {onOpenGanttForMember && (
                        <Button
                          variant="subtle"
                          size="xs"
                          className="h-5 px-1.5 text-micro"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenGanttForMember(row.user.id);
                          }}
                          title={`前往「甘特排期（按人员）」查看 ${row.user.name} 的排期与依赖链`}
                        >
                          <CalendarRange className="h-2.5 w-2.5" />
                          <span>甘特</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Right Heatmap Strip + Compact Packed Task Bars */}
                  <div className="flex flex-col" data-workload-user-id={row.user.id}>
                    {/* Restrained Heatmap Strip */}
                    <div className="flex border-b border-hairline/60">
                      {data.days.map((d) => {
                        const cell = row.dailyLoad[d];
                        const dow = startOfUtcDay(d).getUTCDay();
                        const isWeekend = dow === 0 || dow === 6;
                        const levelClass =
                          cell.level === "overloaded"
                            ? "bg-danger-soft text-danger font-semibold"
                            : cell.level === "saturated"
                              ? "bg-warning-soft text-warning font-medium"
                              : cell.level === "normal"
                                ? "bg-success-soft text-success"
                                : isWeekend
                                  ? "bg-weekend text-fg-muted/35"
                                  : "text-fg-muted/35";
                        return (
                          <div
                            key={d}
                            style={{ width: DAY_COL_W }}
                            title={`${row.user.name} · ${d}：预计投入 ${cell.hours}h（${cell.taskCount} 项任务）`}
                            className={cn(
                              "flex h-7 shrink-0 items-center justify-center border-r border-hairline/50 font-mono-code text-micro tabular-nums",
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
                      {/* Background day grid cells with weekend shading */}
                      <div className="pointer-events-none absolute inset-0 flex">
                        {data.days.map((d) => {
                          const dow = startOfUtcDay(d).getUTCDay();
                          const isWeekend = dow === 0 || dow === 6;
                          return (
                            <div
                              key={d}
                              style={{ width: DAY_COL_W }}
                              className={cn(
                                "h-full shrink-0 border-r border-hairline/40",
                                isWeekend && "bg-weekend",
                                d === todayIso && "bg-accent-soft/45"
                              )}
                            />
                          );
                        })}
                      </div>

                      {bars.length === 0 && nextScheduledTask?.startDateStr && (
                        <div className="relative z-10 flex h-full items-center px-3">
                          <Button
                            variant="secondary"
                            size="xs"
                            className="h-6 border-hairline px-2 text-caption text-fg-secondary"
                            onClick={() =>
                              setStartDate(
                                formatIsoDate(addDays(nextScheduledTask.startDateStr!, -2))
                              )
                            }
                          >
                            <span>当前时间窗口无排期</span>
                            <span className="text-fg-muted">·</span>
                            <span className="font-mono-code text-accent">
                              定位至 {nextScheduledTask.key} ({nextScheduledTask.startDateStr})
                            </span>
                            <ArrowRight className="h-3 w-3 text-accent" />
                          </Button>
                        </div>
                      )}

                      {bars.map((item) => {
                        const t = item.task;
                        const left = item.clampedStart * DAY_COL_W + 2;
                        const width = Math.max(
                          DAY_COL_W - 4,
                          (item.clampedEnd - item.clampedStart + 1) * DAY_COL_W - 4
                        );
                        const isBeingDragged = dragPreview?.taskId === t.id;
                        const isCrossProject = t.projectId !== projectId;
                        const canEditTask = canRoleEditTask(
                          currentUser.role,
                          currentUser.id,
                          t.assigneeId
                        );

                        return (
                          <div
                            key={t.id}
                            onPointerDown={(e) => beginBarPointerDrag(e, t, row.user.id)}
                            style={{ left, width, top: item.lane * LANE_HEIGHT + 6, height: 22 }}
                            title={`${t.key} ${t.title}（日均 ${t.dailyHours}h · ${t.startDateStr} ~ ${t.dueDateStr}${isCrossProject ? " · 其他项目" : ""}）· ${
                              !canEditTask
                                ? "单击看详情（只读）"
                                : isAdmin
                                  ? "单击看详情 / 拖动改派或调排期"
                                  : "单击看详情 / 左右拖动调排期"
                            }`}
                            className={cn(
                              "absolute z-10 flex select-none items-center justify-between gap-1 overflow-hidden rounded-md border px-2 text-caption font-medium shadow-ds-xs transition-opacity duration-[var(--duration-fast)]",
                              canEditTask ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                              t.isBlocked
                                ? "border-danger-border bg-surface pl-2.5 text-fg"
                                : isCrossProject
                                  ? "border-dashed border-strong bg-subtle text-fg-secondary hover:text-fg"
                                  : "border-accent-border bg-surface pl-2.5 text-fg hover:border-accent",
                              isBeingDragged && "opacity-35 ring-2 ring-accent"
                            )}
                          >
                            {(t.isBlocked || !isCrossProject) && (
                              <span
                                className={cn(
                                  "absolute inset-y-0 left-0 w-[3px]",
                                  t.isBlocked ? "bg-danger-solid" : "bg-accent"
                                )}
                              />
                            )}
                            <span className="truncate">
                              <span className="font-mono-code text-micro text-fg-muted">
                                {t.key}
                              </span>{" "}
                              {t.title}
                            </span>
                            <span className="shrink-0 font-mono-code text-micro text-fg-muted">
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

      {/* Floating Pointer Drag Ghost */}
      {dragPreview && (
        <div
          style={{
            left: dragPreview.clientX + 14,
            top: dragPreview.clientY + 12,
          }}
          className="pointer-events-none fixed z-modal flex items-center gap-2 rounded-control border border-accent-border bg-elevated px-3 py-1.5 text-caption font-medium text-fg shadow-ds-popover"
        >
          <Text as="span" variant="mono" tone="accent">
            {dragPreview.key}
          </Text>
          <span className="max-w-[160px] truncate">{dragPreview.title}</span>
          {dragPreview.targetUserId !== dragPreview.fromUserId && targetUserName && (
            <Badge tone="accent" size="xs">
              → {targetUserName}
            </Badge>
          )}
          {dragPreview.deltaDays !== 0 && (
            <Badge tone="warning" size="xs" className="font-mono-code">
              {dragPreview.deltaDays > 0 ? `+${dragPreview.deltaDays}` : dragPreview.deltaDays} 天
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}
