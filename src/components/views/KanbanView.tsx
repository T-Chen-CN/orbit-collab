"use client";

import React, { useMemo, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertOctagon, Calendar, CheckSquare, Plus, Search, SlidersHorizontal } from "lucide-react";
import {
  Avatar,
  Modal,
  PriorityBadge,
  RoleTagBadge,
} from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { cn, generateRankBetween } from "@/lib/utils";
import { ProjectWorkspaceData, TaskItem, UserSummary, WorkflowStatusItem } from "@/types/orbit";

function KanbanCard({
  task,
  moduleColor,
  moduleName,
  canDrag,
  onClick,
}: {
  task: TaskItem;
  moduleColor?: string;
  moduleName?: string;
  canDrag: boolean;
  onClick: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !canDrag,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={onClick}
      className={cn(
        "orbit-card group relative cursor-pointer overflow-hidden rounded-lg px-3 py-2.5 transition-all hover:border-[var(--border-strong)]",
        isDragging && "opacity-40 ring-2 ring-[var(--accent)]"
      )}
    >
      {/* Left 2.5px semantic bar ONLY when blocked — zero garish full red boxes */}
      {task.isBlocked && (
        <span className="absolute inset-y-0 left-0 w-[2.5px] bg-rose-500" />
      )}

      {/* Layer 1: Key + subtle markers + compact priority */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="font-mono-code text-[11px] font-medium text-[var(--text-muted)]">
            {task.key}
          </span>
          {task.parentId && (
            <span className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] leading-none text-[var(--text-muted)]">
              子任务
            </span>
          )}
          {task.isBlocked && (
            <span className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
              <AlertOctagon className="h-3 w-3" />
              阻塞
            </span>
          )}
        </div>
        <PriorityBadge priority={task.priority} compact />
      </div>

      {/* Layer 2: Crisp Title */}
      <div className="mt-1.5 text-[13px] font-medium leading-snug text-[var(--text-primary)]">
        {task.title}
      </div>

      {/* Single-line subtle blocker reason */}
      {task.isBlocked && task.blockReason && (
        <div className="mt-1.5 truncate text-[11px] text-[var(--text-secondary)]" title={task.blockReason}>
          <span className="text-rose-500">卡点：</span>
          {task.blockReason}
        </div>
      )}

      {/* Tags row (only when module or roleTag exists) */}
      {(moduleName || task.roleTag) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {moduleName && (
            <span className="inline-flex max-w-[130px] items-center gap-1 truncate text-[11px] text-[var(--text-secondary)]">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: moduleColor || "#71717a" }}
              />
              <span className="truncate">{moduleName}</span>
            </span>
          )}
          <RoleTagBadge tag={task.roleTag} />
        </div>
      )}

      {/* Layer 3: Compact single-line metadata footer */}
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-muted)]">
        <div className="flex min-w-0 items-center gap-2 whitespace-nowrap tabular-nums">
          {task.subtaskCount > 0 && (
            <span className="inline-flex items-center gap-0.5 font-mono-code">
              <CheckSquare className="h-3 w-3" />
              {task.progress.completed}/{task.progress.total}
            </span>
          )}
          {task.dueDate && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 font-mono-code",
                task.isOverdue && "font-medium text-amber-600 dark:text-amber-400"
              )}
            >
              <Calendar className="h-3 w-3" />
              {task.dueDate.slice(5)}
            </span>
          )}
          {task.estimatedHours ? (
            <span className="font-mono-code">{task.estimatedHours}h</span>
          ) : null}
        </div>
        {task.assignee && (
          <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size="xs" />
        )}
      </div>
    </div>
  );
}

function KanbanColumn({
  status,
  tasks,
  modulesMap,
  canWrite,
  onSelectTask,
  onQuickCreate,
}: {
  status: WorkflowStatusItem;
  tasks: TaskItem[];
  modulesMap: Map<string, { name: string; color: string }>;
  canWrite: boolean;
  onSelectTask: (id: string) => void;
  onQuickCreate: (statusId: string, title: string, estimatedHours: number) => Promise<void>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${status.id}` });
  const [adding, setAdding] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftHours, setDraftHours] = useState("8");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const hours = Number(draftHours);
    if (!draftTitle.trim() || !Number.isFinite(hours) || hours <= 0) return;
    await onQuickCreate(status.id, draftTitle.trim(), hours);
    setDraftTitle("");
    setDraftHours("8");
    setAdding(false);
  }

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex h-full w-[268px] shrink-0 flex-col rounded-xl transition-colors",
        isOver
          ? "bg-[var(--accent-soft)] ring-1 ring-inset ring-[var(--accent-border)]"
          : "bg-[var(--bg-sidebar)]/70"
      )}
    >
      {/* Borderless Minimal Column Header */}
      <div className="flex items-center justify-between px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: status.color }} />
          <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            {status.name}
          </span>
          <span className="font-mono-code text-[11px] tabular-nums text-[var(--text-muted)]">
            {tasks.length}
          </span>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            title="在该列快速创建任务"
            className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Cards List */}
      <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2.5">
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((t) => {
            const mod = t.moduleId ? modulesMap.get(t.moduleId) : undefined;
            return (
              <KanbanCard
                key={t.id}
                task={t}
                moduleName={mod?.name}
                moduleColor={mod?.color}
                canDrag={canWrite}
                onClick={() => onSelectTask(t.id)}
              />
            );
          })}
        </SortableContext>

        {adding && (
          <form
            onSubmit={submit}
            className="orbit-card rounded-lg border-[var(--accent-border)] p-2.5"
          >
            <input
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="输入任务标题，回车创建..."
              className="w-full bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2">
              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <span>预估</span>
                <input
                  required
                  type="number"
                  min="0.5"
                  max="10000"
                  step="0.5"
                  value={draftHours}
                  onChange={(e) => setDraftHours(e.target.value)}
                  className="orbit-input w-14 rounded px-1.5 py-0.5 font-mono-code text-[11px]"
                />
                <span>h</span>
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setAdding(false);
                    setDraftTitle("");
                    setDraftHours("8");
                  }}
                  className="rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="orbit-btn-primary rounded-md px-2.5 py-1 text-[11px] font-medium"
                >
                  添加
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function KanbanView({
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
  onSelectTask: (id: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (t: { title: string; description?: string; variant?: "success" | "error" }) => void;
}) {
  const { project, statuses, modules, tasks } = workspace;
  const canWrite = currentUser.role !== "VIEWER";
  const isAdmin = currentUser.role === "ADMIN";

  const [search, setSearch] = useState("");
  const [filterModule, setFilterModule] = useState("");
  const [filterAssignee, setFilterAssignee] = useState("");
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [showSubtasks, setShowSubtasks] = useState(true);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [optimisticMoves, setOptimisticMoves] = useState<
    Record<string, { statusId: string; sortOrder: string }>
  >({});

  const [newColOpen, setNewColOpen] = useState(false);
  const [colName, setColName] = useState("");
  const [colCat, setColCat] = useState<"BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE">(
    "IN_PROGRESS"
  );
  const [colColor, setColColor] = useState("#2563eb");

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const modulesMap = useMemo(() => {
    const m = new Map<string, { name: string; color: string }>();
    for (const item of modules) m.set(item.id, { name: item.name, color: item.color });
    return m;
  }, [modules]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (!showSubtasks && t.parentId) return false;
      if (filterModule && t.moduleId !== filterModule) return false;
      if (filterAssignee && t.assigneeId !== filterAssignee) return false;
      if (onlyBlocked && !t.isBlocked) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!t.title.toLowerCase().includes(q) && !t.key.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [tasks, showSubtasks, filterModule, filterAssignee, onlyBlocked, search]);

  const tasksByStatus = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    for (const s of statuses) map.set(s.id, []);
    for (const t of filteredTasks) {
      const moved = optimisticMoves[t.id];
      const effectiveStatusId = moved?.statusId ?? t.statusId;
      const effectiveTask = moved ? { ...t, statusId: moved.statusId, sortOrder: moved.sortOrder } : t;
      const list = map.get(effectiveStatusId);
      if (list) list.push(effectiveTask);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : a.createdAt.localeCompare(b.createdAt)
      );
    }
    return map;
  }, [statuses, filteredTasks, optimisticMoves]);

  const activeDragTask = activeDragId ? tasks.find((t) => t.id === activeDragId) ?? null : null;

  function handleDragStart(event: DragStartEvent) {
    setActiveDragId(String(event.active.id));
  }

  async function handleDragEnd(event: DragEndEvent) {
    setActiveDragId(null);
    const { active, over } = event;
    if (!over || !canWrite) return;

    const draggedId = String(active.id);
    const overId = String(over.id);
    const draggedTask = tasks.find((t) => t.id === draggedId);
    if (!draggedTask) return;

    let targetStatusId = draggedTask.statusId;
    let prevSortOrder: string | null = null;
    let nextSortOrder: string | null = null;

    if (overId.startsWith("col:")) {
      targetStatusId = overId.slice(4);
      const targetList = (tasksByStatus.get(targetStatusId) ?? []).filter((t) => t.id !== draggedId);
      prevSortOrder = targetList.length > 0 ? targetList[targetList.length - 1].sortOrder : null;
      nextSortOrder = null;
    } else {
      const overTask = tasks.find((t) => t.id === overId);
      if (!overTask) return;
      targetStatusId = optimisticMoves[overTask.id]?.statusId ?? overTask.statusId;
      const fullList = tasksByStatus.get(targetStatusId) ?? [];
      const oldIdx = fullList.findIndex((t) => t.id === draggedId);
      const overOrigIdx = fullList.findIndex((t) => t.id === overTask.id);
      const targetList = fullList.filter((t) => t.id !== draggedId);
      const idx = targetList.findIndex((t) => t.id === overTask.id);
      if (idx === -1) return;

      const movingDownSameCol = oldIdx !== -1 && oldIdx < overOrigIdx;
      if (movingDownSameCol) {
        prevSortOrder = targetList[idx].sortOrder;
        nextSortOrder = idx + 1 < targetList.length ? targetList[idx + 1].sortOrder : null;
      } else {
        prevSortOrder = idx > 0 ? targetList[idx - 1].sortOrder : null;
        nextSortOrder = targetList[idx].sortOrder;
      }
    }

    if (draggedId === overId && targetStatusId === draggedTask.statusId) return;

    const optimisticSortOrder = generateRankBetween(prevSortOrder, nextSortOrder);

    setOptimisticMoves((prev) => ({
      ...prev,
      [draggedId]: { statusId: targetStatusId, sortOrder: optimisticSortOrder },
    }));
    try {
      await apiFetch(`/api/tasks/${draggedId}`, {
        method: "PATCH",
        body: JSON.stringify({
          statusId: targetStatusId,
          prevSortOrder,
          nextSortOrder,
        }),
      });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "移动任务失败", variant: "error" });
    } finally {
      setOptimisticMoves((prev) => {
        const next = { ...prev };
        delete next[draggedId];
        return next;
      });
    }
  }

  async function handleQuickCreate(statusId: string, title: string, estimatedHours: number) {
    try {
      await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          statusId,
          moduleId: filterModule || null,
          assigneeId: filterAssignee || null,
          title,
          estimatedHours,
        }),
      });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建任务失败", variant: "error" });
    }
  }

  async function handleAddColumn(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/projects/${project.id}/statuses`, {
        method: "POST",
        body: JSON.stringify({ name: colName, category: colCat, color: colColor }),
      });
      setColName("");
      setNewColOpen(false);
      onToast({ title: "状态列已新增", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "新增失败", variant: "error" });
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* Slim Unified Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选看板..."
              className="orbit-input h-8 w-40 rounded-lg pl-8 pr-2.5 text-xs"
            />
          </div>

          <select
            value={filterModule}
            onChange={(e) => setFilterModule(e.target.value)}
            className="orbit-input h-8 rounded-lg px-2.5 text-xs"
          >
            <option value="">全部模块</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            className="orbit-input h-8 rounded-lg px-2.5 text-xs"
          >
            <option value="">全部成员</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setOnlyBlocked((v) => !v)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
              onlyBlocked
                ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            )}
          >
            <AlertOctagon className="h-3.5 w-3.5" />
            <span>仅看阻塞</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSubtasks((v) => !v)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
              showSubtasks
                ? "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            )}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>子任务</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono-code text-[11px] tabular-nums text-[var(--text-muted)]">
            {filteredTasks.length} 项任务
          </span>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setNewColOpen(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增列</span>
            </button>
          )}
        </div>
      </div>

      {/* Horizontal Board Canvas */}
      <div className="flex-1 overflow-x-auto p-4">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex h-full min-h-[540px] gap-3">
            {statuses.map((st) => (
              <KanbanColumn
                key={st.id}
                status={st}
                tasks={tasksByStatus.get(st.id) ?? []}
                modulesMap={modulesMap}
                canWrite={canWrite}
                onSelectTask={onSelectTask}
                onQuickCreate={handleQuickCreate}
              />
            ))}
          </div>

          <DragOverlay>
            {activeDragTask && (
              <div className="orbit-popover w-[256px] rotate-[1deg] rounded-lg border border-[var(--accent-border)] p-3">
                <div className="font-mono-code text-[11px] text-[var(--text-muted)]">
                  {activeDragTask.key}
                </div>
                <div className="mt-1 text-[13px] font-medium text-[var(--text-primary)]">
                  {activeDragTask.title}
                </div>
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </div>

      <Modal open={newColOpen} onClose={() => setNewColOpen(false)} title="自定义看板状态列">
        <form onSubmit={handleAddColumn} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
              状态名称
            </label>
            <input
              required
              value={colName}
              onChange={(e) => setColName(e.target.value)}
              placeholder="例如：代码评审 / 灰度验证"
              className="orbit-input h-9 w-full rounded-lg px-3 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                状态语义归类（影响进度计算）
              </label>
              <select
                value={colCat}
                onChange={(e) =>
                  setColCat(
                    e.target.value as "BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE"
                  )
                }
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
              >
                <option value="BACKLOG">待规划 (未完成)</option>
                <option value="TODO">待开始 (未完成)</option>
                <option value="IN_PROGRESS">进行中 (未完成)</option>
                <option value="REVIEW">联调/测试 (未完成)</option>
                <option value="DONE">已完成 (计入完成率)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                指示点颜色
              </label>
              <input
                type="color"
                value={colColor}
                onChange={(e) => setColColor(e.target.value)}
                className="h-9 w-full cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
            <button
              type="button"
              onClick={() => setNewColOpen(false)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="orbit-btn-primary rounded-lg px-4 py-1.5 text-xs font-medium"
            >
              新增列
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
