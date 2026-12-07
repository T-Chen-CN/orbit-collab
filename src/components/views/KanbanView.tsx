"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertOctagon,
  Calendar,
  CheckSquare,
  GitCommitHorizontal,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { projectsApi, tasksApi } from "@/client/api";
import { PriorityBadge, RoleTagBadge } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Field,
  IconButton,
  Input,
  Modal,
  Select,
  Text,
} from "@/design-system";
import type {
  ProjectWorkspaceData,
  TaskItem,
  UserSummary,
  WorkflowStatusItem,
} from "@/shared/types/orbit";
import { canRoleEditTask, cn, generateRankBetween } from "@/shared/utils";

function KanbanCard({
  task,
  moduleColor,
  moduleName,
  canEdit,
  onClick,
}: {
  task: TaskItem;
  moduleColor?: string;
  moduleName?: string;
  canEdit: boolean;
  onClick: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled: !canEdit,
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
        "group relative overflow-hidden rounded-card border border-hairline bg-surface p-3.5 shadow-ds-xs transition-[border-color,box-shadow,opacity] duration-[var(--duration-fast)] hover:border-strong hover:shadow-ds-sm",
        canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        isDragging && "opacity-40 ring-2 ring-accent"
      )}
    >
      {/* Left 2.5px semantic bar ONLY when blocked */}
      {task.isBlocked && (
        <span className="absolute inset-y-0 left-0 w-[3px] bg-danger-solid" />
      )}

      {/* Layer 1: Key + subtle markers + compact priority */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Text as="span" variant="mono" tone="muted" className="font-medium">
            {task.key}
          </Text>
          {task.parentId && (
            <Badge tone="neutral" size="xs">
              子任务
            </Badge>
          )}
          {task.isBlocked && (
            <span className="inline-flex items-center gap-0.5 text-caption font-medium text-danger">
              <AlertOctagon className="h-3 w-3" />
              阻塞
            </span>
          )}
        </div>
        <PriorityBadge priority={task.priority} compact />
      </div>

      {/* Layer 2: Crisp Title */}
      <Text variant="body" className="mt-2 font-medium leading-snug">
        {task.title}
      </Text>

      {/* Single-line subtle blocker reason */}
      {task.isBlocked && task.blockReason && (
        <div className="mt-2 truncate rounded-control bg-subtle px-2.5 py-1.5 text-caption text-fg-secondary" title={task.blockReason}>
          <span className="text-danger">卡点：</span>
          {task.blockReason}
        </div>
      )}

      {/* Tags row */}
      {(moduleName || task.roleTag) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {moduleName && (
            <span className="inline-flex max-w-[150px] items-center gap-1.5 truncate text-caption text-fg-muted">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-pill"
                style={{ backgroundColor: moduleColor || "#71717a" }}
              />
              <span className="truncate">{moduleName}</span>
            </span>
          )}
          <RoleTagBadge tag={task.roleTag} />
        </div>
      )}

      {/* Layer 3: Quiet borderless metadata footer */}
      <div className="mt-3 flex items-center justify-between gap-2 text-caption text-fg-muted">
        <div className="flex min-w-0 items-center gap-2.5 whitespace-nowrap tabular-nums">
          {task.subtaskCount > 0 && (
            <span className="inline-flex items-center gap-1 font-mono-code">
              <CheckSquare className="h-3.5 w-3.5" />
              {task.progress.completed}/{task.progress.total}
            </span>
          )}
          {task.gitEventCount > 0 && (
            <span
              className="inline-flex items-center gap-1 font-mono-code text-accent"
              title={`已关联 ${task.gitEventCount} 条 Git 动作`}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              {task.gitEventCount}
            </span>
          )}
          {task.dueDate && (
            <span
              className={cn(
                "inline-flex items-center gap-1 font-mono-code",
                task.isOverdue && "font-medium text-warning"
              )}
            >
              <Calendar className="h-3.5 w-3.5" />
              {task.dueDate.slice(5)}
            </span>
          )}
          {task.estimatedHours ? (
            <span className="font-mono-code">{task.estimatedHours}h</span>
          ) : null}
        </div>
        {task.assignee && (
          <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size="sm" />
        )}
      </div>
    </div>
  );
}

function KanbanColumn({
  status,
  tasks,
  modulesMap,
  currentUser,
  canWrite,
  onSelectTask,
  onQuickCreate,
}: {
  status: WorkflowStatusItem;
  tasks: TaskItem[];
  modulesMap: Map<string, { name: string; color: string }>;
  currentUser: UserSummary;
  canWrite: boolean;
  onSelectTask: (id: string) => void;
  onQuickCreate: (statusId: string, title: string, estimatedHours: number) => Promise<boolean>;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${status.id}` });
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftHours, setDraftHours] = useState("8");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    const hours = Number(draftHours);
    if (!draftTitle.trim() || !Number.isFinite(hours) || hours <= 0) return;
    setCreating(true);
    try {
      const ok = await onQuickCreate(status.id, draftTitle.trim(), hours);
      if (ok) {
        setDraftTitle("");
        setDraftHours("8");
        setAdding(false);
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex h-full w-[300px] shrink-0 flex-col rounded-card transition-colors duration-[var(--duration-fast)]",
        isOver ? "bg-accent-soft ring-1 ring-inset ring-accent-border" : "bg-subtle"
      )}
    >
      {/* Column Header */}
      <div className="flex items-center justify-between px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-pill" style={{ backgroundColor: status.color }} />
          <Text as="span" variant="label" className="font-semibold">
            {status.name}
          </Text>
          <Text as="span" variant="mono" tone="muted">
            {tasks.length}
          </Text>
        </div>
        {canWrite && (
          <IconButton size="xs" onClick={() => setAdding(true)} title="在该列快速创建任务">
            <Plus className="h-4 w-4" />
          </IconButton>
        )}
      </div>

      {/* Cards List */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-2.5 pb-3">
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((t) => {
            const mod = t.moduleId ? modulesMap.get(t.moduleId) : undefined;
            return (
              <KanbanCard
                key={t.id}
                task={t}
                moduleName={mod?.name}
                moduleColor={mod?.color}
                canEdit={canRoleEditTask(currentUser.role, currentUser.id, t.assigneeId)}
                onClick={() => onSelectTask(t.id)}
              />
            );
          })}
        </SortableContext>

        {adding && (
          <form
            onSubmit={submit}
            className="rounded-control border border-accent-border bg-surface p-2.5 shadow-ds-xs"
          >
            <input
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="输入任务标题，回车创建..."
              className="w-full bg-transparent text-caption text-fg outline-none placeholder:text-fg-muted"
            />
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-hairline pt-2">
              <label className="inline-flex items-center gap-1 text-caption text-fg-muted">
                <span>预估</span>
                <Input
                  size="xs"
                  required
                  type="number"
                  min="0.5"
                  max="10000"
                  step="0.5"
                  value={draftHours}
                  onChange={(e) => setDraftHours(e.target.value)}
                  className="h-6 w-14 px-1.5 font-mono-code"
                />
                <span>h</span>
              </label>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-6 px-2"
                  disabled={creating}
                  onClick={() => {
                    setAdding(false);
                    setDraftTitle("");
                    setDraftHours("8");
                  }}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="xs"
                  loading={creating}
                  className="h-6 px-2.5"
                >
                  添加
                </Button>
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
    Record<string, { statusId: string; sortOrder: string; seq: number }>
  >({});
  const moveSeqRef = useRef(0);

  const [newColOpen, setNewColOpen] = useState(false);
  const [creatingCol, setCreatingCol] = useState(false);
  const [colName, setColName] = useState("");
  const [colCat, setColCat] = useState<"BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE">(
    "IN_PROGRESS"
  );
  const [colColor, setColColor] = useState("#2563eb");

  useEffect(() => {
    setFilterModule("");
  }, [project.id]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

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
      const effectiveTask = moved
        ? { ...t, statusId: moved.statusId, sortOrder: moved.sortOrder }
        : t;
      const list = map.get(effectiveStatusId);
      if (list) list.push(effectiveTask);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        a.sortOrder < b.sortOrder
          ? -1
          : a.sortOrder > b.sortOrder
            ? 1
            : a.createdAt.localeCompare(b.createdAt)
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
    if (!canRoleEditTask(currentUser.role, currentUser.id, draggedTask.assigneeId)) return;

    const currentStatusId = optimisticMoves[draggedId]?.statusId ?? draggedTask.statusId;
    let targetStatusId = currentStatusId;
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

    if (draggedId === overId && targetStatusId === currentStatusId) return;

    let activeSeq: number | null = null;
    try {
      const optimisticSortOrder = generateRankBetween(prevSortOrder, nextSortOrder);
      const seq = ++moveSeqRef.current;
      activeSeq = seq;

      setOptimisticMoves((prev) => ({
        ...prev,
        [draggedId]: { statusId: targetStatusId, sortOrder: optimisticSortOrder, seq },
      }));

      await tasksApi.update(draggedId, {
        statusId: targetStatusId,
        prevSortOrder,
        nextSortOrder,
      });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "移动任务失败", variant: "error" });
    } finally {
      if (activeSeq !== null) {
        const mySeq = activeSeq;
        setOptimisticMoves((prev) => {
          const current = prev[draggedId];
          if (!current || current.seq !== mySeq) return prev;
          const next = { ...prev };
          delete next[draggedId];
          return next;
        });
      }
    }
  }

  async function handleQuickCreate(
    statusId: string,
    title: string,
    estimatedHours: number
  ): Promise<boolean> {
    try {
      await tasksApi.create({
        projectId: project.id,
        statusId,
        moduleId: filterModule || null,
        assigneeId: currentUser.role === "MEMBER" ? currentUser.id : filterAssignee || null,
        title,
        estimatedHours,
      });
      await onRefresh();
      return true;
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建任务失败", variant: "error" });
      return false;
    }
  }

  async function handleAddColumn(e: React.FormEvent) {
    e.preventDefault();
    if (creatingCol) return;
    setCreatingCol(true);
    try {
      await projectsApi.createStatus(project.id, { name: colName, category: colCat, color: colColor });
      setColName("");
      setNewColOpen(false);
      onToast({ title: "状态列已新增", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "新增失败", variant: "error" });
    } finally {
      setCreatingCol(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* Slim Unified Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-hairline bg-canvas px-6 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-fg-muted" />
            <Input
              size="sm"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选看板..."
              className="w-40 pl-8"
            />
          </div>

          <Select
            size="sm"
            value={filterModule}
            onChange={(e) => setFilterModule(e.target.value)}
            className="w-auto"
          >
            <option value="">全部模块</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>

          <Select
            size="sm"
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            className="w-auto"
          >
            <option value="">全部成员</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>

          <Button
            variant={onlyBlocked ? "dangerSoft" : "secondary"}
            size="sm"
            onClick={() => setOnlyBlocked((v) => !v)}
            className={!onlyBlocked ? "border-hairline text-fg-secondary" : undefined}
          >
            <AlertOctagon className="h-3.5 w-3.5" />
            <span>仅看阻塞</span>
          </Button>

          <Button
            variant={showSubtasks ? "subtle" : "secondary"}
            size="sm"
            onClick={() => setShowSubtasks((v) => !v)}
            className={showSubtasks ? "border-strong text-fg" : "border-hairline text-fg-muted"}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>子任务</span>
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Text as="span" variant="mono" tone="muted">
            {filteredTasks.length} 项任务
          </Text>
          {isAdmin && (
            <Button variant="secondary" size="sm" onClick={() => setNewColOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span>新增列</span>
            </Button>
          )}
        </div>
      </div>

      {/* Horizontal Board Canvas */}
      <div className="flex-1 overflow-x-auto p-6">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex h-full min-h-[540px] gap-4">
            {statuses.map((st) => (
              <KanbanColumn
                key={st.id}
                status={st}
                tasks={tasksByStatus.get(st.id) ?? []}
                modulesMap={modulesMap}
                currentUser={currentUser}
                canWrite={canWrite}
                onSelectTask={onSelectTask}
                onQuickCreate={handleQuickCreate}
              />
            ))}
          </div>

          <DragOverlay>
            {activeDragTask && (
              <Card
                elevation="elevated"
                className="w-[292px] rotate-[1deg] rounded-card border-accent-border p-3.5 shadow-ds-popover"
              >
                <Text variant="mono" tone="muted">
                  {activeDragTask.key}
                </Text>
                <Text variant="body" className="mt-1 font-medium">
                  {activeDragTask.title}
                </Text>
              </Card>
            )}
          </DragOverlay>
        </DndContext>
      </div>

      <Modal open={newColOpen} onClose={() => setNewColOpen(false)} title="自定义看板状态列">
        <form onSubmit={handleAddColumn} className="space-y-3.5">
          <Field label="状态名称" required>
            <Input
              required
              value={colName}
              onChange={(e) => setColName(e.target.value)}
              placeholder="例如：代码评审 / 灰度验证"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="状态语义归类（影响进度计算）">
              <Select
                value={colCat}
                onChange={(e) =>
                  setColCat(
                    e.target.value as "BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE"
                  )
                }
              >
                <option value="BACKLOG">待规划 (未完成)</option>
                <option value="TODO">待开始 (未完成)</option>
                <option value="IN_PROGRESS">进行中 (未完成)</option>
                <option value="REVIEW">联调/测试 (未完成)</option>
                <option value="DONE">已完成 (计入完成率)</option>
              </Select>
            </Field>
            <Field label="指示点颜色">
              <input
                type="color"
                value={colColor}
                onChange={(e) => setColColor(e.target.value)}
                className="h-9 w-full cursor-pointer rounded-control border border-strong bg-surface p-1"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingCol}
              onClick={() => setNewColOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingCol}>
              新增列
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
