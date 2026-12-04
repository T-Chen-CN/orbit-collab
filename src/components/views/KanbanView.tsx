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
import { AlertOctagon, Calendar, CheckSquare, Plus, Search } from "lucide-react";
import {
  Avatar,
  BlockerBadge,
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
        "group cursor-pointer rounded-lg border bg-[var(--bg-surface)] p-3 transition-all hover:border-[var(--border-strong)]",
        task.isBlocked
          ? "border-rose-500/40 bg-rose-500/[0.04]"
          : "border-[var(--border-hairline)]",
        isDragging && "opacity-40 shadow-xl ring-2 ring-indigo-500/40"
      )}
    >
      {/* Top row: key + priority + blocker */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="font-mono-code text-[11px] text-[var(--text-muted)]">{task.key}</span>
          {task.parentId && (
            <span className="rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-muted)]">
              子任务
            </span>
          )}
          {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
        </div>
        <PriorityBadge priority={task.priority} compact />
      </div>

      {/* Title */}
      <div className="mt-1.5 text-[13px] font-medium leading-snug text-[var(--text-primary)]">
        {task.title}
      </div>

      {/* Blocker inline reason */}
      {task.isBlocked && task.blockReason && (
        <div className="mt-1.5 line-clamp-2 rounded border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300">
          {task.blockReason}
        </div>
      )}

      {/* Tags */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {moduleName && (
          <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: moduleColor || "#6366f1" }}
            />
            {moduleName}
          </span>
        )}
        <RoleTagBadge tag={task.roleTag} />
      </div>

      {/* Footer: subtasks / due / assignee */}
      <div className="mt-2.5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-muted)]">
        <div className="flex items-center gap-2 tabular-nums">
          {task.subtaskCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <CheckSquare className="h-3 w-3" />
              {task.progress.completed}/{task.progress.total}
            </span>
          )}
          {task.dueDate && (
            <span
              className={cn(
                "inline-flex items-center gap-1 font-mono-code",
                task.isOverdue && "font-medium text-amber-500"
              )}
            >
              <Calendar className="h-3 w-3" />
              {task.dueDate.slice(5)}
            </span>
          )}
          {task.estimatedHours ? <span>{task.estimatedHours}h</span> : null}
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
        "flex h-full w-[292px] shrink-0 flex-col rounded-xl border bg-[var(--bg-sidebar)] transition-colors",
        isOver ? "border-indigo-500/60 bg-indigo-500/[0.04]" : "border-[var(--border-hairline)]"
      )}
    >
      {/* Column Header */}
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: status.color }} />
          <span className="text-xs font-semibold text-[var(--text-primary)]">{status.name}</span>
          <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] tabular-nums text-[var(--text-secondary)]">
            {tasks.length}
          </span>
        </div>
        {canWrite && (
          <button
            onClick={() => setAdding(true)}
            title="在该列快速创建任务"
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Cards List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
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
            className="rounded-lg border border-indigo-500/50 bg-[var(--bg-surface)] p-2.5"
          >
            <input
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="输入任务标题，回车创建..."
              className="w-full bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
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
                  className="w-14 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono-code text-[11px] text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
                <span>h</span>
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAdding(false);
                    setDraftTitle("");
                    setDraftHours("8");
                  }}
                  className="rounded px-2 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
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
  const [colColor, setColColor] = useState("#6366f1");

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

    // Optimistic update for BOTH column and intra-column position (no snap-back flicker)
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
      {/* Compact Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索编号或标题..."
              className="w-44 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={filterModule}
            onChange={(e) => setFilterModule(e.target.value)}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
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
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
          >
            <option value="">全部成员</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => setOnlyBlocked((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition-colors",
              onlyBlocked
                ? "border-rose-500/40 bg-rose-500/15 text-rose-400"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
          >
            <AlertOctagon className="h-3.5 w-3.5" />
            仅看阻塞
          </button>

          <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={showSubtasks}
              onChange={(e) => setShowSubtasks(e.target.checked)}
              className="rounded accent-indigo-500"
            />
            显示子任务
          </label>
        </div>

        {isAdmin && (
          <button
            onClick={() => setNewColOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            自定义状态列
          </button>
        )}
      </div>

      {/* Horizontal Board Canvas */}
      <div className="flex-1 overflow-x-auto p-5">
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
              <div className="w-[272px] rotate-[1.5deg] rounded-lg border border-indigo-500/60 bg-[var(--bg-surface)] p-3 shadow-2xl">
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
        <form onSubmit={handleAddColumn} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">状态名称</label>
            <input
              required
              value={colName}
              onChange={(e) => setColName(e.target.value)}
              placeholder="例如：代码评审 / 灰度验证"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-indigo-500"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">
                状态语义归类（影响进度计算）
              </label>
              <select
                value={colCat}
                onChange={(e) =>
                  setColCat(
                    e.target.value as "BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE"
                  )
                }
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none"
              >
                <option value="BACKLOG">待规划 (未完成)</option>
                <option value="TODO">待开始 (未完成)</option>
                <option value="IN_PROGRESS">进行中 (未完成)</option>
                <option value="REVIEW">联调/测试 (未完成)</option>
                <option value="DONE">已完成 (计入完成率)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-secondary)]">指示点颜色</label>
              <input
                type="color"
                value={colColor}
                onChange={(e) => setColColor(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-1"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewColOpen(false)}
              className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              新增列
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
