"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Flag,
  FolderPlus,
  GitCommitHorizontal,
  GitFork,
  Plus,
  Sparkles,
} from "lucide-react";
import { projectsApi, tasksApi } from "@/client/api";
import { BlockerBadge, PriorityBadge, RoleTagBadge, StatusPill } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FadeIn,
  Field,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  Select,
  Text,
} from "@/design-system";
import type { ProjectWorkspaceData, TaskItem, UserSummary } from "@/shared/types/orbit";
import { canRoleEditTask } from "@/shared/utils";

export function HierarchyView({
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
  onToast: (t: { title: string; description?: string; variant?: "success" | "error" }) => void;
}) {
  const { project, milestones, modules, tasks } = workspace;
  const canWrite = currentUser.role !== "VIEWER";
  const isAdmin = currentUser.role === "ADMIN";
  const isMember = currentUser.role === "MEMBER";
  const hasCurrentUserInList = users.some((u) => u.id === currentUser.id);

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [newMilestoneOpen, setNewMilestoneOpen] = useState(false);
  const [newModuleOpen, setNewModuleOpen] = useState(false);
  const [quickTaskTarget, setQuickTaskTarget] = useState<{
    moduleId: string | null;
    parentId: string | null;
    label: string;
  } | null>(null);
  const [splitTarget, setSplitTarget] = useState<TaskItem | null>(null);

  // Double-submit locks for all 4 modals
  const [creatingMilestone, setCreatingMilestone] = useState(false);
  const [creatingModule, setCreatingModule] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [splittingSubtasks, setSplittingSubtasks] = useState(false);

  // Forms
  const [msName, setMsName] = useState("");
  const [msStart, setMsStart] = useState("");
  const [msDue, setMsDue] = useState("");

  const [modName, setModName] = useState("");
  const [modMilestoneId, setModMilestoneId] = useState(milestones[0]?.id ?? "");
  const [modColor, setModColor] = useState("#6366f1");

  const [taskTitle, setTaskTitle] = useState("");
  const [taskAssigneeId, setTaskAssigneeId] = useState(() => (isMember ? currentUser.id : ""));
  const [taskRoleTag, setTaskRoleTag] = useState("");
  const [taskHours, setTaskHours] = useState("16");

  // Quick role-split state (estimatedHours stored as string for smooth editing)
  const [splitRows, setSplitRows] = useState<
    { title: string; roleTag: string; assigneeId: string; estimatedHours: string }[]
  >(() => {
    const defaultAssignee = isMember ? currentUser.id : "";
    return [
      { title: "后端接口设计与实现", roleTag: "后端", assigneeId: defaultAssignee, estimatedHours: "24" },
      { title: "前端页面与交互开发", roleTag: "前端", assigneeId: defaultAssignee, estimatedHours: "24" },
      { title: "前后端端到端联调", roleTag: "联调", assigneeId: defaultAssignee, estimatedHours: "12" },
      { title: "功能验收与边界测试", roleTag: "测试", assigneeId: defaultAssignee, estimatedHours: "12" },
    ];
  });

  const toggle = (key: string) => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  function openQuickTaskModal(target: {
    moduleId: string | null;
    parentId: string | null;
    label: string;
  }) {
    setTaskAssigneeId(isMember ? currentUser.id : "");
    setQuickTaskTarget(target);
  }

  async function handleCreateMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (creatingMilestone) return;
    setCreatingMilestone(true);
    try {
      await projectsApi.createMilestone(project.id, {
        name: msName,
        startDate: msStart || null,
        dueDate: msDue || null,
      });
      setMsName("");
      setMsStart("");
      setMsDue("");
      setNewMilestoneOpen(false);
      onToast({ title: "里程碑已创建", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingMilestone(false);
    }
  }

  async function handleCreateModule(e: React.FormEvent) {
    e.preventDefault();
    if (creatingModule) return;
    setCreatingModule(true);
    try {
      await projectsApi.createModule(project.id, {
        name: modName,
        milestoneId: modMilestoneId || null,
        color: modColor,
      });
      setModName("");
      setNewModuleOpen(false);
      onToast({ title: "功能模块已创建", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingModule(false);
    }
  }

  async function handleQuickCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!quickTaskTarget || creatingTask) return;
    const hoursNum = Number(taskHours);
    if (!taskHours.trim() || !Number.isFinite(hoursNum) || hoursNum <= 0) {
      onToast({ title: "预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    setCreatingTask(true);
    try {
      await tasksApi.create({
        projectId: project.id,
        moduleId: quickTaskTarget.moduleId,
        parentId: quickTaskTarget.parentId,
        title: taskTitle,
        assigneeId: isMember ? currentUser.id : taskAssigneeId || null,
        roleTag: taskRoleTag || null,
        estimatedHours: hoursNum,
      });
      setTaskTitle("");
      setTaskRoleTag("");
      setTaskHours("16");
      setQuickTaskTarget(null);
      onToast({ title: "任务创建成功", variant: "success" });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingTask(false);
    }
  }

  async function handleSplitSubtasks(e: React.FormEvent) {
    e.preventDefault();
    if (!splitTarget || splittingSubtasks) return;
    const validRows = splitRows.filter((r) => r.title.trim());
    if (validRows.length === 0) {
      onToast({ title: "请至少填写 1 条子任务", variant: "error" });
      return;
    }
    const parsedRows = validRows.map((r) => ({
      ...r,
      hoursNum: Number(r.estimatedHours),
    }));
    if (
      parsedRows.some(
        (r) => !r.estimatedHours.trim() || !Number.isFinite(r.hoursNum) || r.hoursNum <= 0
      )
    ) {
      onToast({ title: "每条子任务的预估工时都必须大于 0", variant: "error" });
      return;
    }
    setSplittingSubtasks(true);
    try {
      await tasksApi.split(splitTarget.id, {
        chainDependencies: true,
        subtasks: parsedRows.map((r) => ({
          title: `${splitTarget.title} · ${r.title.trim()}`,
          roleTag: r.roleTag,
          assigneeId: isMember ? currentUser.id : r.assigneeId || null,
          estimatedHours: r.hoursNum,
        })),
      });
      setSplitTarget(null);
      onToast({
        title: "已一键拆分角色子任务",
        description: "已自动串联前后置依赖并同步至甘特图与看板",
        variant: "success",
      });
      await onRefresh();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "拆分失败", variant: "error" });
    } finally {
      setSplittingSubtasks(false);
    }
  }

  function renderTaskRow(task: TaskItem, depth: number) {
    const subtasks = tasks.filter((t) => t.parentId === task.id);
    const hasSubs = subtasks.length > 0;
    const isCollapsed = collapsed[`task:${task.id}`];
    const canEditParent = canRoleEditTask(currentUser.role, currentUser.id, task.assigneeId);

    return (
      <React.Fragment key={task.id}>
        <div
          className="group flex items-center gap-2 border-b border-hairline px-4 py-2 transition-colors duration-[var(--duration-fast)] hover:bg-hover"
          style={{ paddingLeft: `${depth * 24 + 16}px` }}
        >
          {hasSubs ? (
            <button
              type="button"
              onClick={() => toggle(`task:${task.id}`)}
              className="rounded p-0.5 text-fg-muted hover:text-fg"
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <span className="inline-block w-4 shrink-0 text-center text-fg-muted">
              {depth > 0 ? "└" : "•"}
            </span>
          )}

          <button
            type="button"
            onClick={() => onSelectTask(task.id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <Text as="span" variant="mono" tone="muted" className="shrink-0">
              {task.key}
            </Text>
            <Text as="span" variant="label" className="truncate">
              {task.title}
            </Text>
            <RoleTagBadge tag={task.roleTag} />
            {task.gitEventCount > 0 && (
              <Badge
                tone="neutral"
                size="xs"
                className="shrink-0 gap-1 font-mono-code text-fg-secondary"
              >
                <GitCommitHorizontal className="h-3 w-3 text-accent" />
                {task.gitEventCount}
              </Badge>
            )}
            {task.isBlocked && <BlockerBadge reason={task.blockReason} />}
            {task.isOverdue && (
              <Badge tone="warning" size="xs">
                超期
              </Badge>
            )}
          </button>

          {/* Actions on hover or focus for parent tasks */}
          {canEditParent && !task.parentId && (
            <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100">
              <Button
                variant="secondary"
                size="xs"
                className="h-6 px-1.5 text-caption"
                onClick={() =>
                  openQuickTaskModal({
                    moduleId: task.moduleId,
                    parentId: task.id,
                    label: `${task.key} 子任务`,
                  })
                }
              >
                <Plus className="h-3 w-3" />
                <span>子任务</span>
              </Button>
              {!hasSubs && (
                <Button
                  variant="secondary"
                  size="xs"
                  className="h-6 border-hairline px-1.5 text-caption text-fg-secondary"
                  onClick={() => {
                    const defaultAssignee = isMember ? currentUser.id : "";
                    setSplitRows([
                      {
                        title: "后端接口实现",
                        roleTag: "后端",
                        assigneeId: defaultAssignee,
                        estimatedHours: "24",
                      },
                      {
                        title: "前端界面开发",
                        roleTag: "前端",
                        assigneeId: defaultAssignee,
                        estimatedHours: "24",
                      },
                      {
                        title: "端到端联调",
                        roleTag: "联调",
                        assigneeId: defaultAssignee,
                        estimatedHours: "12",
                      },
                      {
                        title: "回归与验收测试",
                        roleTag: "测试",
                        assigneeId: defaultAssignee,
                        estimatedHours: "12",
                      },
                    ]);
                    setSplitTarget(task);
                  }}
                >
                  <Sparkles className="h-3 w-3 text-accent" />
                  <span>一键拆角色</span>
                </Button>
              )}
            </div>
          )}

          {/* Progress pill for parent tasks */}
          {hasSubs && (
            <div className="flex w-24 shrink-0 items-center gap-1.5 tabular-nums">
              <ProgressBar percent={task.progress.percent} height="h-1" className="w-12" />
              <Text as="span" variant="mono" tone="secondary">
                {task.progress.completed}/{task.progress.total}
              </Text>
            </div>
          )}

          <div className="w-24 shrink-0">
            <StatusPill name={task.status.name} color={task.status.color} />
          </div>

          <div className="w-10 shrink-0 text-center">
            <PriorityBadge priority={task.priority} compact />
          </div>

          <Text as="div" variant="mono" tone="muted" className="hidden w-36 shrink-0 xl:block">
            {task.startDate && task.dueDate
              ? `${task.startDate.slice(5)} → ${task.dueDate.slice(5)}`
              : "未排期"}
          </Text>

          <div className="w-24 shrink-0">
            {task.assignee ? (
              <span className="flex items-center gap-1.5 text-caption text-fg-secondary">
                <Avatar name={task.assignee.name} color={task.assignee.avatarColor} size="xs" />
                <span className="truncate">{task.assignee.name}</span>
              </span>
            ) : (
              <Text as="span" variant="caption" tone="muted">
                未指派
              </Text>
            )}
          </div>
        </div>

        {hasSubs && !isCollapsed && subtasks.map((sub) => renderTaskRow(sub, depth + 1))}
      </React.Fragment>
    );
  }

  const unassignedModules = modules.filter((m) => !m.milestoneId);
  const unassignedModuleTasks = tasks.filter((t) => !t.moduleId && !t.parentId);
  const isEmptyProject = milestones.length === 0 && modules.length === 0 && tasks.length === 0;

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-8 px-6 py-8 md:px-8">
      <PageHeader
        title="WBS 层级拆解与进度汇总"
        description="里程碑 → 功能模块 → 父任务 / 子任务，所有进度自动按已完成叶子任务占比向上汇总。"
        actions={
          isAdmin && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setNewMilestoneOpen(true)}>
                <Flag className="h-3.5 w-3.5" />
                <span>新建里程碑</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setModMilestoneId(milestones[0]?.id ?? "");
                  setNewModuleOpen(true);
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>新建模块</span>
              </Button>
            </>
          )
        }
      />

      {/* Tree Container */}
      {isEmptyProject ? (
        <EmptyState
          icon={<Flag className="h-4 w-4 text-fg-muted" />}
          title="当前项目尚无 WBS 拆解结构"
          description={
            isAdmin
              ? "先创建阶段里程碑或功能模块，再将需求拆解为可执行的父子任务。"
              : canWrite
                ? "管理员尚未创建里程碑或模块，你可以先直接创建一条未归属任务。"
                : "该项目暂无里程碑、模块或任务。"
          }
          action={
            isAdmin ? (
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setNewMilestoneOpen(true)}>
                  <Flag className="h-3.5 w-3.5" />
                  <span>新建里程碑</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setModMilestoneId("");
                    setNewModuleOpen(true);
                  }}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>新建模块</span>
                </Button>
              </div>
            ) : canWrite ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() =>
                  openQuickTaskModal({
                    moduleId: null,
                    parentId: null,
                    label: project.name,
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建任务</span>
              </Button>
            ) : undefined
          }
        />
      ) : (
      <Card className="overflow-hidden">
        {milestones.map((ms) => {
          const msMods = modules.filter((m) => m.milestoneId === ms.id);
          const msCollapsed = collapsed[`ms:${ms.id}`];

          return (
            <div key={ms.id} className="border-b border-hairline last:border-b-0">
              {/* Milestone Row */}
              <div className="flex items-center justify-between gap-3 bg-sidebar px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => toggle(`ms:${ms.id}`)}
                  className="flex items-center gap-2 text-left"
                >
                  {msCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-fg-muted" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-fg-muted" />
                  )}
                  <Flag className="h-3.5 w-3.5 text-fg-muted" />
                  <Text as="span" variant="label" className="font-semibold">
                    {ms.name}
                  </Text>
                  {ms.dueDate && (
                    <Text as="span" variant="mono" tone="muted">
                      截止 {ms.dueDate}
                    </Text>
                  )}
                </button>

                <div className="flex items-center gap-3 tabular-nums">
                  <ProgressBar percent={ms.progress.percent} color="var(--accent)" className="w-24" />
                  <Text as="span" variant="mono" className="w-24 text-right font-medium">
                    {ms.progress.percent}% ({ms.progress.completed}/{ms.progress.total})
                  </Text>
                </div>
              </div>

              {/* Modules inside Milestone */}
              {!msCollapsed &&
                msMods.map((mod) => {
                  const modTasks = tasks.filter((t) => t.moduleId === mod.id && !t.parentId);
                  const modCollapsed = collapsed[`mod:${mod.id}`];

                  return (
                    <div key={mod.id}>
                      <div className="flex items-center justify-between gap-3 border-t border-hairline bg-subtle/45 px-4 py-2 pl-8">
                        <button
                          type="button"
                          onClick={() => toggle(`mod:${mod.id}`)}
                          className="flex items-center gap-2 text-left"
                        >
                          {modCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                          )}
                          <span
                            className="h-2 w-2 rounded-pill"
                            style={{ backgroundColor: mod.color }}
                          />
                          <Text as="span" variant="label" className="font-semibold">
                            {mod.name}
                          </Text>
                        </button>

                        <div className="flex items-center gap-3">
                          {canWrite && (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-6 px-2"
                              onClick={() =>
                                openQuickTaskModal({
                                  moduleId: mod.id,
                                  parentId: null,
                                  label: `模块「${mod.name}」`,
                                })
                              }
                            >
                              <Plus className="h-3 w-3" />
                              <span>加任务</span>
                            </Button>
                          )}
                          <div className="flex items-center gap-2 tabular-nums">
                            <ProgressBar percent={mod.progress.percent} height="h-1" className="w-20" />
                            <Text as="span" variant="mono" tone="secondary" className="w-20 text-right">
                              {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                            </Text>
                          </div>
                        </div>
                      </div>

                      {!modCollapsed &&
                        (modTasks.length > 0 ? (
                          modTasks.map((t) => renderTaskRow(t, 1))
                        ) : (
                          <div className="border-t border-hairline py-3 pl-16 text-caption text-fg-muted">
                            该模块暂无任务
                          </div>
                        ))}
                    </div>
                  );
                })}
            </div>
          );
        })}

        {unassignedModules.map((mod) => {
          const modTasks = tasks.filter((t) => t.moduleId === mod.id && !t.parentId);
          const modCollapsed = collapsed[`mod:${mod.id}`];
          return (
            <div key={mod.id} className="border-t border-hairline">
              <div className="flex items-center justify-between gap-3 bg-subtle/45 px-4 py-2">
                <button
                  type="button"
                  onClick={() => toggle(`mod:${mod.id}`)}
                  className="flex items-center gap-2 text-left"
                >
                  {modCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                  )}
                  <span
                    className="h-2 w-2 rounded-pill"
                    style={{ backgroundColor: mod.color }}
                  />
                  <Text as="span" variant="label" className="font-semibold">
                    未归属里程碑 · {mod.name}
                  </Text>
                </button>
                <div className="flex items-center gap-3">
                  {canWrite && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-6 px-2"
                      onClick={() =>
                        openQuickTaskModal({
                          moduleId: mod.id,
                          parentId: null,
                          label: `模块「${mod.name}」`,
                        })
                      }
                    >
                      <Plus className="h-3 w-3" />
                      <span>加任务</span>
                    </Button>
                  )}
                  <Text as="span" variant="mono" tone="secondary">
                    {mod.progress.completed}/{mod.progress.total} ({mod.progress.percent}%)
                  </Text>
                </div>
              </div>
              {!modCollapsed &&
                (modTasks.length > 0 ? (
                  modTasks.map((t) => renderTaskRow(t, 0))
                ) : (
                  <div className="border-t border-hairline py-3 pl-10 text-caption text-fg-muted">
                    该模块暂无任务
                  </div>
                ))}
            </div>
          );
        })}

        {unassignedModuleTasks.length > 0 && (
          <div className="border-t border-hairline">
            <div className="flex items-center justify-between bg-subtle/45 px-4 py-2">
              <Text variant="label" className="font-semibold">
                未归属模块任务 ({unassignedModuleTasks.length})
              </Text>
            </div>
            {unassignedModuleTasks.map((t) => renderTaskRow(t, 0))}
          </div>
        )}
      </Card>
      )}

      {/* Modals */}
      <Modal
        open={newMilestoneOpen}
        onClose={() => {
          if (!creatingMilestone) setNewMilestoneOpen(false);
        }}
        title="新建阶段里程碑"
      >
        <form onSubmit={handleCreateMilestone} className="space-y-3.5">
          <Field label="里程碑名称" required>
            <Input
              required
              value={msName}
              onChange={(e) => setMsName(e.target.value)}
              placeholder="例如：M4 · 国际化与高可用升级"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="开始日期">
              <Input
                type="date"
                value={msStart}
                onChange={(e) => setMsStart(e.target.value)}
                className="font-mono-code"
              />
            </Field>
            <Field label="目标截止日期">
              <Input
                type="date"
                value={msDue}
                onChange={(e) => setMsDue(e.target.value)}
                className="font-mono-code"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingMilestone}
              onClick={() => setNewMilestoneOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingMilestone}>
              创建
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={newModuleOpen}
        onClose={() => {
          if (!creatingModule) setNewModuleOpen(false);
        }}
        title="新建功能模块"
      >
        <form onSubmit={handleCreateModule} className="space-y-3.5">
          <Field label="模块名称" required>
            <Input
              required
              value={modName}
              onChange={(e) => setModName(e.target.value)}
              placeholder="例如：开放 MCP 集成网关"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="所属里程碑">
              <Select
                value={modMilestoneId}
                onChange={(e) => setModMilestoneId(e.target.value)}
              >
                <option value="">暂不归属</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="标识色">
              <input
                type="color"
                value={modColor}
                onChange={(e) => setModColor(e.target.value)}
                className="h-9 w-full cursor-pointer rounded-control border border-strong bg-surface p-1"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingModule}
              onClick={() => setNewModuleOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingModule}>
              创建
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(quickTaskTarget)}
        onClose={() => {
          if (!creatingTask) setQuickTaskTarget(null);
        }}
        title={`新建任务 · ${quickTaskTarget?.label ?? ""}`}
      >
        <form onSubmit={handleQuickCreateTask} className="space-y-3.5">
          <Field label="任务标题" required>
            <Input
              required
              autoFocus
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="输入具体的开发或交付任务..."
            />
          </Field>
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="负责人">
              <Select
                value={isMember ? currentUser.id : taskAssigneeId}
                disabled={isMember}
                onChange={(e) => setTaskAssigneeId(e.target.value)}
              >
                {!isMember && <option value="">未指派</option>}
                {!hasCurrentUserInList && isMember && (
                  <option value={currentUser.id}>{currentUser.name}</option>
                )}
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="角色标签">
              <Input
                value={taskRoleTag}
                onChange={(e) => setTaskRoleTag(e.target.value)}
                placeholder="后端/前端/测试"
              />
            </Field>
            <Field label="预估工时(h)" required>
              <Input
                required
                type="number"
                min="0.5"
                max="10000"
                step="0.5"
                value={taskHours}
                onChange={(e) => setTaskHours(e.target.value)}
                className="font-mono-code"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={creatingTask}
              onClick={() => setQuickTaskTarget(null)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingTask}>
              创建任务
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(splitTarget)}
        onClose={() => {
          if (!splittingSubtasks) setSplitTarget(null);
        }}
        title={`一键按角色拆分子任务 · ${splitTarget?.key ?? ""}`}
        subtitle="将自动生成各角色子任务并按顺序串联前后置依赖（后端 → 前端 → 联调 → 测试）"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSplitSubtasks} className="space-y-3">
          <div className="space-y-2">
            {splitRows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-12 items-center gap-2 rounded-control border border-hairline bg-sidebar p-2"
              >
                <div className="col-span-2">
                  <Input
                    size="sm"
                    value={row.roleTag}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, roleTag: e.target.value } : r))
                      )
                    }
                  />
                </div>
                <div className="col-span-5">
                  <Input
                    size="sm"
                    value={row.title}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r))
                      )
                    }
                  />
                </div>
                <div className="col-span-3">
                  <Select
                    size="sm"
                    value={isMember ? currentUser.id : row.assigneeId}
                    disabled={isMember}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, assigneeId: e.target.value } : r))
                      )
                    }
                  >
                    {!isMember && <option value="">未指派</option>}
                    {!hasCurrentUserInList && isMember && (
                      <option value={currentUser.id}>{currentUser.name}</option>
                    )}
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    size="sm"
                    required
                    type="number"
                    min="0.5"
                    max="10000"
                    step="0.5"
                    value={row.estimatedHours}
                    onChange={(e) =>
                      setSplitRows((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, estimatedHours: e.target.value } : r
                        )
                      )
                    }
                    className="font-mono-code"
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-hairline pt-3.5">
            <span className="inline-flex items-center gap-1.5 text-caption text-fg-muted">
              <GitFork className="h-3.5 w-3.5 text-accent" />
              自动按序建立 FS 甘特依赖链
            </span>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                disabled={splittingSubtasks}
                onClick={() => setSplitTarget(null)}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" loading={splittingSubtasks}>
                确认一键拆分
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </FadeIn>
  );
}
