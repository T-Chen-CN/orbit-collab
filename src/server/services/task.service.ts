import { Prisma } from "@prisma/client";
import {
  assertCanAssignTo,
  assertProjectAccess,
  assertScope,
  assertTaskWriteAccess,
  canAccessProject,
} from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import {
  computeCascadeSchedule,
  computeWorkloadMatrix,
  ShiftedTaskRecord,
  wouldCreateCycle,
} from "@/server/domain/algorithms";
import { prisma } from "@/server/prisma";
import {
  addDays,
  formatIsoDate,
  generateRankBetween,
  parseDateInput,
  startOfUtcDay,
} from "@/shared/utils";
import { emitRealtime, recordActivity, writeActivityLog } from "./activity.service";

function assertPositiveEstimatedHours(value: number | null | undefined): number {
  const num = Number(value);
  if (value === null || value === undefined || !Number.isFinite(num) || num <= 0 || num > 10000) {
    throw new AppError(
      "预估工时为必填项，必须为大于 0 且不超过 10000 的有效数字（小时）。",
      400,
      "INVALID_ESTIMATED_HOURS"
    );
  }
  return Math.round(num * 10) / 10;
}

async function assertValidModule(projectId: string, moduleId: string | null | undefined) {
  if (!moduleId) return;
  const mod = await prisma.module.findFirst({
    where: { id: moduleId, projectId },
    select: { id: true },
  });
  if (!mod) {
    throw new AppError("指定的功能模块不存在或不属于当前项目。", 400, "INVALID_MODULE");
  }
}

async function assertValidAssignee(assigneeId: string | null | undefined) {
  if (!assigneeId) return;
  const user = await prisma.user.findUnique({
    where: { id: assigneeId },
    select: { id: true, disabledAt: true },
  });
  if (!user) {
    throw new AppError("指定的负责人不存在。", 400, "INVALID_ASSIGNEE");
  }
  if (user.disabledAt) {
    throw new AppError("该成员账号已被停用，无法指派新任务。", 400, "ASSIGNEE_DISABLED");
  }
}

async function resolveProjectByIdOrKey(actor: ActorContext, projectIdOrKey: string) {
  const project = await prisma.project.findFirst({
    where: {
      OR: [{ id: projectIdOrKey }, { key: projectIdOrKey.toUpperCase() }],
    },
    include: { statuses: { orderBy: { position: "asc" } } },
  });
  if (!project) {
    throw new AppError(`项目不存在（${projectIdOrKey}）。`, 404, "PROJECT_NOT_FOUND");
  }
  assertProjectAccess(actor, project.id);
  return project;
}

async function resolveTaskByIdOrKey(actor: ActorContext, taskIdOrKey: string) {
  const task = await prisma.task.findFirst({
    where: {
      OR: [{ id: taskIdOrKey }, { key: taskIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { projectId: { in: actor.allowedProjectIds } } : {}),
    },
    include: {
      status: true,
      assignee: { select: { id: true, name: true, email: true, avatarColor: true, title: true } },
      module: { select: { id: true, name: true, color: true, milestoneId: true } },
    },
  });
  if (!task) {
    throw new AppError(`任务不存在或无权访问（${taskIdOrKey}）。`, 404, "TASK_NOT_FOUND");
  }
  assertProjectAccess(actor, task.projectId);
  return task;
}

/**
 * Keeps a parent task's workflow status synchronized with its child subtasks:
 * - If all remaining subtasks are DONE, auto-advance parent to DONE.
 * - If any subtask is not DONE while parent is DONE, reopen parent to IN_PROGRESS / TODO.
 */
async function syncParentTaskStatus(
  tx: Prisma.TransactionClient,
  parentId: string,
  projectId: string
): Promise<string | null> {
  const [siblings, projectStatuses, parentTask] = await Promise.all([
    tx.task.findMany({
      where: { parentId },
      include: { status: { select: { category: true } } },
    }),
    tx.workflowStatus.findMany({
      where: { projectId },
      orderBy: { position: "asc" },
    }),
    tx.task.findUnique({
      where: { id: parentId },
      include: { status: { select: { category: true } } },
    }),
  ]);

  if (!parentTask || siblings.length === 0) return null;

  const allDone = siblings.every((s) => s.status.category === "DONE");
  if (allDone && parentTask.status.category !== "DONE") {
    const doneStatus = projectStatuses.find((s) => s.category === "DONE");
    if (doneStatus) {
      await tx.task.update({
        where: { id: parentTask.id },
        data: { statusId: doneStatus.id },
      });
      return `父任务 ${parentTask.key} 已随全部子任务完成自动归档`;
    }
  } else if (!allDone && parentTask.status.category === "DONE") {
    const reopenStatus =
      projectStatuses.find((s) => s.category === "IN_PROGRESS") ??
      projectStatuses.find((s) => s.category === "TODO") ??
      projectStatuses.find((s) => s.category !== "DONE");
    if (reopenStatus) {
      await tx.task.update({
        where: { id: parentTask.id },
        data: { statusId: reopenStatus.id },
      });
      return `父任务 ${parentTask.key} 已自动重新打开为「${reopenStatus.name}」`;
    }
  }
  return null;
}

export async function listTasks(
  actor: ActorContext,
  filters: {
    projectIdOrKey?: string;
    moduleId?: string;
    assigneeId?: string; // supports "me"
    statusId?: string;
    isBlocked?: boolean;
    onlyTopLevel?: boolean;
    search?: string;
  }
) {
  assertScope(actor, "read", "查询任务列表");

  let projectIdFilter: string | { in: string[] } | undefined;
  if (filters.projectIdOrKey) {
    const project = await resolveProjectByIdOrKey(actor, filters.projectIdOrKey);
    projectIdFilter = project.id;
  } else if (actor.allowedProjectIds) {
    projectIdFilter = { in: actor.allowedProjectIds };
  }

  const effectiveAssigneeId =
    filters.assigneeId === "me" ? actor.userId : filters.assigneeId || undefined;

  const trimmedSearch = filters.search?.trim();

  const tasks = await prisma.task.findMany({
    where: {
      projectId: projectIdFilter,
      moduleId: filters.moduleId || undefined,
      assigneeId: effectiveAssigneeId,
      statusId: filters.statusId || undefined,
      isBlocked: filters.isBlocked,
      parentId: filters.onlyTopLevel ? null : undefined,
      ...(trimmedSearch
        ? {
            OR: [
              { title: { contains: trimmedSearch, mode: "insensitive" } },
              { key: { contains: trimmedSearch, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: {
      project: { select: { id: true, key: true, name: true } },
      status: true,
      module: { select: { id: true, name: true, color: true } },
      assignee: { select: { id: true, name: true, avatarColor: true, title: true } },
      subtasks: {
        select: { id: true, status: { select: { category: true } } },
      },
      timeLogs: { select: { hours: true } },
    },
  });

  const today = startOfUtcDay(new Date());

  return tasks
    .filter((t) => canAccessProject(actor, t.projectId))
    .map((t) => {
      const doneSubs = t.subtasks.filter((s) => s.status.category === "DONE").length;
      const totalSubs = t.subtasks.length;
      const loggedHours =
        Math.round(t.timeLogs.reduce((acc, l) => acc + l.hours, 0) * 10) / 10;
      return {
        id: t.id,
        key: t.key,
        projectId: t.projectId,
        projectKey: t.project.key,
        projectName: t.project.name,
        moduleId: t.moduleId,
        moduleName: t.module?.name ?? null,
        parentId: t.parentId,
        title: t.title,
        priority: t.priority,
        roleTag: t.roleTag,
        statusId: t.statusId,
        statusName: t.status.name,
        statusCategory: t.status.category,
        statusColor: t.status.color,
        assigneeId: t.assigneeId,
        assigneeName: t.assignee?.name ?? null,
        startDate: formatIsoDate(t.startDate) || null,
        dueDate: formatIsoDate(t.dueDate) || null,
        estimatedHours: t.estimatedHours,
        loggedHours,
        isBlocked: t.isBlocked,
        blockReason: t.blockReason,
        isOverdue: Boolean(
          t.status.category !== "DONE" &&
            t.dueDate &&
            startOfUtcDay(t.dueDate).getTime() < today.getTime()
        ),
        subtaskCount: totalSubs,
        subtaskDoneCount: doneSubs,
        progressPercent:
          totalSubs > 0
            ? Math.round((doneSubs / totalSubs) * 100)
            : t.status.category === "DONE"
              ? 100
              : 0,
      };
    });
}

export async function getMyTasks(actor: ActorContext, includeDone = false) {
  const all = await listTasks(actor, { assigneeId: "me" });
  return includeDone ? all : all.filter((t) => t.statusCategory !== "DONE");
}

export async function getTaskDetail(actor: ActorContext, taskIdOrKey: string) {
  assertScope(actor, "read", "查看任务详情");

  const task = await prisma.task.findFirst({
    where: {
      OR: [{ id: taskIdOrKey }, { key: taskIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { projectId: { in: actor.allowedProjectIds } } : {}),
    },
    include: {
      project: {
        include: {
          statuses: { orderBy: { position: "asc" } },
          modules: { orderBy: { position: "asc" } },
          tasks: {
            select: { id: true, key: true, title: true },
            orderBy: { createdAt: "asc" },
          },
        },
      },
      status: true,
      module: true,
      parent: { select: { id: true, key: true, title: true } },
      assignee: {
        select: { id: true, name: true, email: true, title: true, avatarColor: true, role: true },
      },
      creator: { select: { id: true, name: true, avatarColor: true } },
      subtasks: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          status: true,
          assignee: { select: { id: true, name: true, avatarColor: true, title: true } },
        },
      },
      predecessors: {
        include: {
          predecessor: {
            select: {
              id: true,
              key: true,
              title: true,
              startDate: true,
              dueDate: true,
              status: { select: { name: true, category: true, color: true } },
            },
          },
        },
      },
      successors: {
        include: {
          successor: {
            select: {
              id: true,
              key: true,
              title: true,
              startDate: true,
              dueDate: true,
              status: { select: { name: true, category: true, color: true } },
            },
          },
        },
      },
      timeLogs: {
        orderBy: { createdAt: "desc" },
        include: {
          user: { select: { id: true, name: true, avatarColor: true } },
        },
      },
      gitLinks: {
        orderBy: { createdAt: "desc" },
        take: 20,
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          actorUser: { select: { id: true, name: true, avatarColor: true } },
        },
      },
    },
  });

  if (!task) {
    throw new AppError(`任务不存在或无权访问（${taskIdOrKey}）。`, 404, "TASK_NOT_FOUND");
  }
  assertProjectAccess(actor, task.projectId);

  const doneSubs = task.subtasks.filter((s) => s.status.category === "DONE").length;
  const totalSubs = task.subtasks.length;
  const loggedHours =
    Math.round(task.timeLogs.reduce((acc, l) => acc + l.hours, 0) * 10) / 10;

  return {
    id: task.id,
    key: task.key,
    projectId: task.projectId,
    projectKey: task.project.key,
    projectName: task.project.name,
    projectStatuses: task.project.statuses,
    projectModules: task.project.modules.map((m) => ({
      id: m.id,
      projectId: m.projectId,
      milestoneId: m.milestoneId,
      name: m.name,
      description: m.description,
      color: m.color,
      position: m.position,
    })),
    projectTasks: task.project.tasks,
    moduleId: task.moduleId,
    module: task.module,
    parentId: task.parentId,
    parent: task.parent,
    statusId: task.statusId,
    status: task.status,
    assigneeId: task.assigneeId,
    assignee: task.assignee,
    creatorId: task.creatorId,
    creator: task.creator,
    title: task.title,
    description: task.description,
    priority: task.priority,
    roleTag: task.roleTag,
    startDate: formatIsoDate(task.startDate) || null,
    dueDate: formatIsoDate(task.dueDate) || null,
    estimatedHours: task.estimatedHours,
    loggedHours,
    isBlocked: task.isBlocked,
    blockReason: task.blockReason,
    sortOrder: task.sortOrder,
    progress:
      totalSubs > 0
        ? {
            completed: doneSubs,
            total: totalSubs,
            percent: Math.round((doneSubs / totalSubs) * 100),
          }
        : {
            completed: task.status.category === "DONE" ? 1 : 0,
            total: 1,
            percent: task.status.category === "DONE" ? 100 : 0,
          },
    subtasks: task.subtasks.map((s) => ({
      id: s.id,
      key: s.key,
      title: s.title,
      roleTag: s.roleTag,
      priority: s.priority,
      statusId: s.statusId,
      status: s.status,
      assigneeId: s.assigneeId,
      assignee: s.assignee,
      startDate: formatIsoDate(s.startDate) || null,
      dueDate: formatIsoDate(s.dueDate) || null,
      estimatedHours: s.estimatedHours,
      isBlocked: s.isBlocked,
      blockReason: s.blockReason,
    })),
    predecessors: task.predecessors.map((d) => ({
      dependencyId: d.id,
      taskId: d.predecessor.id,
      key: d.predecessor.key,
      title: d.predecessor.title,
      startDate: formatIsoDate(d.predecessor.startDate) || null,
      dueDate: formatIsoDate(d.predecessor.dueDate) || null,
      status: d.predecessor.status,
    })),
    successors: task.successors.map((d) => ({
      dependencyId: d.id,
      taskId: d.successor.id,
      key: d.successor.key,
      title: d.successor.title,
      startDate: formatIsoDate(d.successor.startDate) || null,
      dueDate: formatIsoDate(d.successor.dueDate) || null,
      status: d.successor.status,
    })),
    timeLogs: task.timeLogs.map((l) => ({
      id: l.id,
      hours: l.hours,
      note: l.note,
      loggedDate: formatIsoDate(l.loggedDate),
      user: l.user,
      createdAt: l.createdAt.toISOString(),
    })),
    gitLinks: task.gitLinks.map((g) => ({
      id: g.id,
      provider: g.provider as "GITHUB" | "GITLAB" | "GITEE",
      kind: g.kind as "COMMIT" | "PR" | "BRANCH",
      ref: g.ref,
      title: g.title,
      url: g.url,
      state: g.state,
      author: g.author,
      createdAt: g.createdAt.toISOString(),
    })),
    activities: task.activities.map((a) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      actorType: a.actorType as "HUMAN" | "AGENT",
      mcpTokenName: a.mcpTokenName,
      actorUser: a.actorUser,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export async function createTask(
  actor: ActorContext,
  input: {
    projectIdOrKey: string;
    moduleId?: string | null;
    parentId?: string | null;
    statusId?: string | null;
    assigneeId?: string | null;
    title: string;
    description?: string;
    priority?: string;
    roleTag?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
    estimatedHours: number;
  }
) {
  assertScope(actor, "write", "创建任务");

  const project = await resolveProjectByIdOrKey(actor, input.projectIdOrKey);

  const title = input.title.trim();
  if (!title) throw new AppError("任务标题不能为空。", 400);

  const estimatedHours = assertPositiveEstimatedHours(input.estimatedHours);

  let effectiveAssigneeId = input.assigneeId === "me" ? actor.userId : input.assigneeId || null;
  if (actor.onlyAssignedToSelf) {
    assertCanAssignTo(actor, effectiveAssigneeId);
    if (!effectiveAssigneeId) effectiveAssigneeId = actor.userId;
  }
  await assertValidAssignee(effectiveAssigneeId);

  let inheritedModuleId = input.moduleId || null;
  if (input.parentId) {
    const parent = await prisma.task.findFirst({
      where: { id: input.parentId, projectId: project.id },
    });
    if (!parent) throw new AppError("指定的父任务不存在或不属于当前项目。", 404);
    if (parent.parentId) {
      throw new AppError("子任务不支持继续嵌套，请直接挂在父任务下。", 400);
    }
    // Always keep subtask aligned with its parent's module when parent has one
    inheritedModuleId = parent.moduleId ?? inheritedModuleId;
  }
  await assertValidModule(project.id, inheritedModuleId);

  let statusId = input.statusId || null;
  if (statusId) {
    if (!project.statuses.some((s) => s.id === statusId)) {
      throw new AppError("指定的工作流状态不存在或不属于当前项目。", 400, "INVALID_STATUS");
    }
  } else {
    const def = project.statuses.find((s) => s.isDefault) ?? project.statuses[0];
    if (!def) throw new AppError("项目尚未配置工作流状态列。", 400);
    statusId = def.id;
  }

  const startDate = parseDateInput(input.startDate);
  const dueDate = parseDateInput(input.dueDate);
  if (input.startDate && !startDate) throw new AppError("开始日期格式无效。", 400);
  if (input.dueDate && !dueDate) throw new AppError("截止日期格式无效。", 400);
  if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
    throw new AppError("截止日期不能早于开始日期。", 400);
  }

  const lastInCol = await prisma.task.findFirst({
    where: { projectId: project.id, statusId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const sortOrder = generateRankBetween(lastInCol?.sortOrder ?? null, null);

  const task = await prisma.$transaction(async (tx) => {
    const updatedProject = await tx.project.update({
      where: { id: project.id },
      data: { taskSeq: { increment: 1 } },
      select: { taskSeq: true, key: true },
    });

    const key = `${updatedProject.key}-${updatedProject.taskSeq}`;

    const created = await tx.task.create({
      data: {
        key,
        projectId: project.id,
        moduleId: inheritedModuleId,
        parentId: input.parentId || null,
        statusId,
        assigneeId: effectiveAssigneeId,
        creatorId: actor.userId,
        title,
        description: input.description?.trim() ?? "",
        priority: input.priority ?? "MEDIUM",
        roleTag: input.roleTag ?? null,
        startDate,
        dueDate,
        estimatedHours,
        sortOrder,
      },
      include: { status: true, assignee: { select: { id: true, name: true } } },
    });

    if (created.parentId) {
      await syncParentTaskStatus(tx, created.parentId, project.id);
    }

    await writeActivityLog(tx, actor, {
      projectId: project.id,
      taskId: created.id,
      action: "TASK_CREATED",
      summary: `创建了${created.parentId ? "子任务" : "任务"} ${created.key}「${created.title}」（预估 ${estimatedHours}h）`,
    });

    return created;
  });

  emitRealtime(actor, {
    projectId: project.id,
    taskId: task.id,
    summary: `创建了${task.parentId ? "子任务" : "任务"} ${task.key}「${task.title}」`,
    realtimeType: "TASK_CREATED",
  });

  return task;
}

export async function splitSubtasks(
  actor: ActorContext,
  parentTaskIdOrKey: string,
  subtasks: {
    title: string;
    roleTag?: string;
    assigneeId?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
    estimatedHours: number;
  }[],
  chainDependencies = true
) {
  const parent = await resolveTaskByIdOrKey(actor, parentTaskIdOrKey);
  assertTaskWriteAccess(actor, parent, "拆分任务子项");
  if (parent.parentId) {
    throw new AppError("无法在子任务下继续拆分子任务。", 400);
  }
  if (!subtasks.length) {
    throw new AppError("请至少提供 1 条子任务。", 400);
  }

  const statuses = await prisma.workflowStatus.findMany({
    where: { projectId: parent.projectId },
    orderBy: { position: "asc" },
  });
  const todoStatus = statuses.find((s) => s.isDefault) ?? statuses[0];
  if (!todoStatus) throw new AppError("项目缺少默认状态列。", 400);

  const normalizedSubs: Array<{
    title: string;
    roleTag: string | null;
    assigneeId: string | null;
    parsedStart: Date | null;
    parsedDue: Date | null;
    estimatedHours: number;
  }> = [];
  for (const s of subtasks) {
    const cleanTitle = s.title.trim();
    if (!cleanTitle) {
      throw new AppError("子任务标题不能为空。", 400);
    }
    const estHours = assertPositiveEstimatedHours(s.estimatedHours);
    const targetAssignee = s.assigneeId === "me" ? actor.userId : s.assigneeId || null;
    assertCanAssignTo(actor, targetAssignee);
    await assertValidAssignee(targetAssignee);

    const parsedStart = s.startDate ? parseDateInput(s.startDate) : null;
    const parsedDue = s.dueDate ? parseDateInput(s.dueDate) : null;
    if (s.startDate && !parsedStart) throw new AppError("子任务开始日期格式无效。", 400);
    if (s.dueDate && !parsedDue) throw new AppError("子任务截止日期格式无效。", 400);
    if (parsedStart && parsedDue && parsedDue.getTime() < parsedStart.getTime()) {
      throw new AppError(`子任务「${cleanTitle}」的截止日期不能早于开始日期。`, 400);
    }

    normalizedSubs.push({
      title: cleanTitle,
      roleTag: s.roleTag ?? null,
      assigneeId: targetAssignee || (actor.onlyAssignedToSelf ? actor.userId : null),
      parsedStart,
      parsedDue,
      estimatedHours: estHours,
    });
  }

  const baseStart = parent.startDate ? startOfUtcDay(parent.startDate) : startOfUtcDay(new Date());

  const created = await prisma.$transaction(async (tx) => {
    // Atomically reserve a contiguous key range to prevent concurrent duplicate keys
    const updatedProject = await tx.project.update({
      where: { id: parent.projectId },
      data: { taskSeq: { increment: normalizedSubs.length } },
      select: { taskSeq: true, key: true },
    });

    const lastInCol = await tx.task.findFirst({
      where: { projectId: parent.projectId, statusId: todoStatus.id },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });

    let seq = updatedProject.taskSeq - normalizedSubs.length;
    let prevRank = lastInCol?.sortOrder ?? null;
    const results = [];
    let cursorDay = baseStart;

    for (const item of normalizedSubs) {
      seq += 1;
      const key = `${updatedProject.key}-${seq}`;
      const sDate = item.parsedStart ?? cursorDay;
      const dDate = item.parsedDue ?? addDays(sDate, 3);
      if (dDate.getTime() < sDate.getTime()) {
        throw new AppError(`子任务「${item.title}」的截止日期不能早于开始日期。`, 400);
      }
      cursorDay = addDays(dDate, 1);

      const rank = generateRankBetween(prevRank, null);
      prevRank = rank;

      const sub = await tx.task.create({
        data: {
          key,
          projectId: parent.projectId,
          moduleId: parent.moduleId,
          parentId: parent.id,
          statusId: todoStatus.id,
          assigneeId: item.assigneeId,
          creatorId: actor.userId,
          title: item.title,
          roleTag: item.roleTag,
          priority: parent.priority,
          startDate: sDate,
          dueDate: dDate,
          estimatedHours: item.estimatedHours,
          sortOrder: rank,
        },
        include: { status: true, assignee: { select: { id: true, name: true } } },
      });
      results.push(sub);
    }

    // Optionally chain subtasks sequentially (e.g., Backend -> Frontend -> Integration -> QA)
    if (chainDependencies && results.length > 1) {
      for (let i = 0; i < results.length - 1; i++) {
        await tx.taskDependency.create({
          data: {
            predecessorId: results[i].id,
            successorId: results[i + 1].id,
            type: "FS",
          },
        });
      }
    }

    await syncParentTaskStatus(tx, parent.id, parent.projectId);

    await writeActivityLog(tx, actor, {
      projectId: parent.projectId,
      taskId: parent.id,
      action: "SUBTASKS_SPLIT",
      summary: `为 ${parent.key} 拆分了 ${results.length} 条子任务（${results
        .map((r) => r.roleTag || r.title)
        .join(" → ")}）`,
    });

    return results;
  });

  emitRealtime(actor, {
    projectId: parent.projectId,
    taskId: parent.id,
    summary: `为 ${parent.key} 拆分了 ${created.length} 条子任务`,
    realtimeType: "TASK_CREATED",
  });

  return created;
}

export async function updateTask(
  actor: ActorContext,
  taskIdOrKey: string,
  input: {
    title?: string;
    description?: string;
    moduleId?: string | null;
    statusId?: string;
    statusName?: string;
    assigneeId?: string | null;
    priority?: string;
    roleTag?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
    estimatedHours?: number;
    isBlocked?: boolean;
    blockReason?: string;
    sortOrder?: string;
    prevSortOrder?: string | null;
    nextSortOrder?: string | null;
  }
): Promise<{
  task: Awaited<ReturnType<typeof getTaskDetail>>;
  cascaded: ShiftedTaskRecord[];
  undoSnapshot: { taskId: string; startDate: string | null; dueDate: string | null }[];
}> {
  const existing = await resolveTaskByIdOrKey(actor, taskIdOrKey);
  assertTaskWriteAccess(actor, existing, "更新任务");

  if (input.title !== undefined && !input.title.trim()) {
    throw new AppError("任务标题不能为空。", 400);
  }

  let nextEstimatedHours = existing.estimatedHours;
  if (input.estimatedHours !== undefined) {
    nextEstimatedHours = assertPositiveEstimatedHours(input.estimatedHours);
  }

  let nextStatusId = existing.statusId;
  let nextStatusName = existing.status.name;
  if (input.statusId || input.statusName) {
    const statuses = await prisma.workflowStatus.findMany({
      where: { projectId: existing.projectId },
    });
    const matched = input.statusId
      ? statuses.find((s) => s.id === input.statusId)
      : statuses.find(
          (s) =>
            s.name === input.statusName?.trim() ||
            s.category.toLowerCase() === input.statusName?.trim().toLowerCase()
        );
    if (!matched) {
      throw new AppError(
        `未找到目标状态（${input.statusId ?? input.statusName}）。`,
        400,
        "INVALID_STATUS"
      );
    }
    nextStatusId = matched.id;
    nextStatusName = matched.name;
  }

  let nextAssigneeId = existing.assigneeId;
  if (input.assigneeId !== undefined) {
    const resolved = input.assigneeId === "me" ? actor.userId : input.assigneeId || null;
    assertCanAssignTo(actor, resolved);
    await assertValidAssignee(resolved);
    nextAssigneeId = resolved;
  }

  let nextModuleId = existing.moduleId;
  if (input.moduleId !== undefined) {
    if (existing.parentId && input.moduleId !== existing.moduleId) {
      throw new AppError("子任务的功能模块跟随父任务，请修改父任务的所属模块。", 400);
    }
    await assertValidModule(existing.projectId, input.moduleId);
    nextModuleId = input.moduleId || null;
  }

  const nextStartDate =
    input.startDate !== undefined ? parseDateInput(input.startDate) : existing.startDate;
  const nextDueDate =
    input.dueDate !== undefined ? parseDateInput(input.dueDate) : existing.dueDate;

  if (input.startDate && !nextStartDate) throw new AppError("开始日期格式无效。", 400);
  if (input.dueDate && !nextDueDate) throw new AppError("截止日期格式无效。", 400);
  if (nextStartDate && nextDueDate && nextDueDate.getTime() < nextStartDate.getTime()) {
    throw new AppError("截止日期不能早于开始日期。", 400);
  }

  let nextSortOrder = existing.sortOrder;
  if (input.sortOrder !== undefined) {
    nextSortOrder = input.sortOrder;
  } else if (input.prevSortOrder !== undefined || input.nextSortOrder !== undefined) {
    nextSortOrder = generateRankBetween(input.prevSortOrder ?? null, input.nextSortOrder ?? null);
  }

  // Compute automatic cascading shift when dates change
  const datesChanged =
    (input.startDate !== undefined &&
      formatIsoDate(nextStartDate) !== formatIsoDate(existing.startDate)) ||
    (input.dueDate !== undefined &&
      formatIsoDate(nextDueDate) !== formatIsoDate(existing.dueDate));

  let cascaded: ShiftedTaskRecord[] = [];
  const undoSnapshot: { taskId: string; startDate: string | null; dueDate: string | null }[] = [];

  if (datesChanged && nextDueDate) {
    const [projectTasks, projectDeps] = await Promise.all([
      prisma.task.findMany({
        where: { projectId: existing.projectId },
        select: {
          id: true,
          key: true,
          title: true,
          startDate: true,
          dueDate: true,
          assigneeId: true,
          creatorId: true,
          status: { select: { category: true } },
        },
      }),
      prisma.taskDependency.findMany({
        where: { predecessor: { projectId: existing.projectId } },
        select: { predecessorId: true, successorId: true },
      }),
    ]);

    cascaded = computeCascadeSchedule(
      projectTasks.map((t) => ({
        id: t.id,
        key: t.key,
        title: t.title,
        startDate: t.startDate,
        dueDate: t.dueDate,
        statusCategory: t.status.category,
      })),
      projectDeps,
      existing.id,
      nextStartDate,
      nextDueDate
    );

    // Prevent onlyAssignedToSelf MCP tokens from silently shifting teammates' downstream schedules
    if (actor.onlyAssignedToSelf && cascaded.length > 0) {
      const taskById = new Map(projectTasks.map((t) => [t.id, t]));
      const blockedDownstream = cascaded.filter((s) => {
        const dt = taskById.get(s.taskId);
        return dt && dt.assigneeId !== actor.userId && dt.creatorId !== actor.userId;
      });
      if (blockedDownstream.length > 0) {
        throw new PermissionError(
          `排期顺延受限：当前 MCP Token 开启了「仅限本人任务」约束，延期将影响同事名下的下游任务（${blockedDownstream
            .map((d) => d.key)
            .join("、")}），请联系负责人人工调整排期。`,
          403,
          "ONLY_ASSIGNED_TO_SELF_CASCADE"
        );
      }
    }

    if (cascaded.length > 0) {
      undoSnapshot.push({
        taskId: existing.id,
        startDate: formatIsoDate(existing.startDate) || null,
        dueDate: formatIsoDate(existing.dueDate) || null,
      });
      for (const s of cascaded) {
        undoSnapshot.push({
          taskId: s.taskId,
          startDate: s.oldStartDate,
          dueDate: s.oldDueDate,
        });
      }
    }
  }

  const summaries: string[] = [];
  if (nextStatusId !== existing.statusId) {
    summaries.push(`状态「${existing.status.name} → ${nextStatusName}」`);
  }
  if (input.isBlocked !== undefined && input.isBlocked !== existing.isBlocked) {
    summaries.push(
      input.isBlocked
        ? `标记阻塞${input.blockReason ? `（${input.blockReason}）` : ""}`
        : "解除阻塞"
    );
  }
  if (nextAssigneeId !== existing.assigneeId) {
    summaries.push("调整了负责人");
  }
  if (nextModuleId !== existing.moduleId) {
    summaries.push("调整了所属功能模块");
  }
  if (datesChanged) {
    summaries.push(
      `排期调整为 ${formatIsoDate(nextStartDate) || "未定"} ~ ${formatIsoDate(nextDueDate) || "未定"}`
    );
    if (cascaded.length > 0) {
      summaries.push(`自动级联顺延 ${cascaded.length} 条下游任务`);
    }
  }
  if (summaries.length === 0) {
    summaries.push("更新了任务信息");
  }

  await prisma.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: existing.id },
      data: {
        title: input.title !== undefined ? input.title.trim() : existing.title,
        description: input.description !== undefined ? input.description : existing.description,
        moduleId: nextModuleId,
        statusId: nextStatusId,
        assigneeId: nextAssigneeId,
        priority: input.priority ?? existing.priority,
        roleTag: input.roleTag !== undefined ? input.roleTag || null : existing.roleTag,
        startDate: nextStartDate,
        dueDate: nextDueDate,
        estimatedHours: nextEstimatedHours,
        isBlocked: input.isBlocked !== undefined ? input.isBlocked : existing.isBlocked,
        blockReason:
          input.blockReason !== undefined
            ? input.blockReason
            : input.isBlocked === false
              ? ""
              : existing.blockReason,
        sortOrder: nextSortOrder,
      },
    });

    // Keep child subtasks' moduleId synchronized when a parent task moves to another module
    if (!existing.parentId && nextModuleId !== existing.moduleId) {
      await tx.task.updateMany({
        where: { parentId: existing.id },
        data: { moduleId: nextModuleId },
      });
    }

    for (const shift of cascaded) {
      await tx.task.update({
        where: { id: shift.taskId },
        data: {
          startDate: parseDateInput(shift.newStartDate),
          dueDate: parseDateInput(shift.newDueDate),
        },
      });
    }

    if (existing.parentId && nextStatusId !== existing.statusId) {
      const parentNote = await syncParentTaskStatus(tx, existing.parentId, existing.projectId);
      if (parentNote) summaries.push(parentNote);
    }

    await writeActivityLog(tx, actor, {
      projectId: existing.projectId,
      taskId: existing.id,
      action: cascaded.length > 0 ? "GANTT_CASCADED" : "TASK_UPDATED",
      summary: `${existing.key}：${summaries.join("，")}`,
      metadata: cascaded.length > 0 ? { cascadedKeys: cascaded.map((c) => c.key) } : undefined,
    });
  });

  emitRealtime(actor, {
    projectId: existing.projectId,
    taskId: existing.id,
    summary: `${existing.key}：${summaries.join("，")}`,
    realtimeType: cascaded.length > 0 ? "GANTT_CASCADED" : "TASK_UPDATED",
  });

  const detail = await getTaskDetail(actor, existing.id);
  return { task: detail, cascaded, undoSnapshot };
}

export async function restoreTaskScheduleBatch(
  actor: ActorContext,
  projectId: string,
  items: { taskId: string; startDate: string | null; dueDate: string | null }[]
) {
  assertScope(actor, "write", "撤销排期顺延");
  assertProjectAccess(actor, projectId);
  if (!items.length) return { restored: 0 };

  // Validate all dates upfront
  const parsedItems = items.map((item) => {
    const s = parseDateInput(item.startDate);
    const d = parseDateInput(item.dueDate);
    if (item.startDate && !s) throw new AppError("撤销快照中的开始日期格式无效。", 400);
    if (item.dueDate && !d) throw new AppError("撤销快照中的截止日期格式无效。", 400);
    if (s && d && d.getTime() < s.getTime()) {
      throw new AppError("截止日期不能早于开始日期。", 400);
    }
    return { taskId: item.taskId, startDate: s, dueDate: d };
  });

  const uniqueIds = Array.from(new Set(parsedItems.map((i) => i.taskId)));
  const tasks = await prisma.task.findMany({
    where: { id: { in: uniqueIds }, projectId },
  });

  // Strictly block cross-project or non-existent task IDs
  if (tasks.length !== uniqueIds.length) {
    throw new PermissionError(
      "存在无效或不属于目标项目的任务 ID，已拒绝批量撤销排期。",
      403,
      "CROSS_PROJECT_TASK_DENIED"
    );
  }
  for (const t of tasks) {
    assertTaskWriteAccess(actor, t, "撤销任务排期");
  }

  await prisma.$transaction(async (tx) => {
    for (const item of parsedItems) {
      await tx.task.updateMany({
        where: { id: item.taskId, projectId },
        data: {
          startDate: item.startDate,
          dueDate: item.dueDate,
        },
      });
    }

    await writeActivityLog(tx, actor, {
      projectId,
      action: "GANTT_UNDO",
      summary: `撤销了甘特级联顺延，恢复 ${parsedItems.length} 条任务原排期`,
    });
  });

  emitRealtime(actor, {
    projectId,
    summary: `撤销了甘特级联顺延，恢复 ${parsedItems.length} 条任务原排期`,
    realtimeType: "GANTT_CASCADED",
  });

  return { restored: parsedItems.length };
}

export async function deleteTask(actor: ActorContext, taskIdOrKey: string) {
  const existing = await resolveTaskByIdOrKey(actor, taskIdOrKey);
  assertTaskWriteAccess(actor, existing, "删除任务");

  if (actor.onlyAssignedToSelf) {
    const childTasks = await prisma.task.findMany({
      where: { parentId: existing.id },
      select: { id: true, key: true, assigneeId: true, creatorId: true },
    });
    const teammatesChildren = childTasks.filter(
      (sub) => sub.assigneeId !== actor.userId && sub.creatorId !== actor.userId
    );
    if (teammatesChildren.length > 0) {
      throw new PermissionError(
        `权限受限：当前令牌开启了「仅限本人任务」约束，父任务下存在同事名下的子任务（${teammatesChildren
          .map((c) => c.key)
          .join("、")}），禁止级联删除。`,
        403,
        "ONLY_ASSIGNED_TO_SELF_SUBTASKS"
      );
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.task.delete({ where: { id: existing.id } });
    if (existing.parentId) {
      await syncParentTaskStatus(tx, existing.parentId, existing.projectId);
    }
    await writeActivityLog(tx, actor, {
      projectId: existing.projectId,
      action: "TASK_DELETED",
      summary: `删除了任务 ${existing.key}「${existing.title}」`,
    });
  });

  emitRealtime(actor, {
    projectId: existing.projectId,
    summary: `删除了任务 ${existing.key}「${existing.title}」`,
    realtimeType: "TASK_DELETED",
  });

  return { deleted: true, key: existing.key };
}

export async function addTaskDependency(
  actor: ActorContext,
  predecessorIdOrKey: string,
  successorIdOrKey: string
) {
  const [pred, succ] = await Promise.all([
    resolveTaskByIdOrKey(actor, predecessorIdOrKey),
    resolveTaskByIdOrKey(actor, successorIdOrKey),
  ]);

  if (pred.projectId !== succ.projectId) {
    throw new AppError("前后置依赖必须位于同一个项目内。", 400);
  }
  assertTaskWriteAccess(actor, succ, "建立任务依赖");

  let created;
  try {
    created = await prisma.$transaction(
      async (tx) => {
        const edges = await tx.taskDependency.findMany({
          where: { predecessor: { projectId: pred.projectId } },
          select: { predecessorId: true, successorId: true },
        });

        if (edges.some((e) => e.predecessorId === pred.id && e.successorId === succ.id)) {
          throw new AppError("该前后置依赖关系已存在。", 409, "DEPENDENCY_EXISTS");
        }
        if (wouldCreateCycle(edges, pred.id, succ.id)) {
          throw new AppError(
            `无法建立依赖：${pred.key} → ${succ.key} 会导致循环依赖（DAG 闭环）。`,
            400,
            "CYCLIC_DEPENDENCY"
          );
        }

        const dep = await tx.taskDependency.create({
          data: { predecessorId: pred.id, successorId: succ.id, type: "FS" },
        });

        await writeActivityLog(tx, actor, {
          projectId: pred.projectId,
          taskId: succ.id,
          action: "DEPENDENCY_ADDED",
          summary: `建立依赖：${pred.key} 先于 ${succ.key}`,
        });

        return dep;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === "P2002") {
        throw new AppError("该前后置依赖关系已存在。", 409, "DEPENDENCY_EXISTS");
      }
      if (err.code === "P2034") {
        throw new AppError("检测到并发依赖修改冲突，请重试。", 409, "CONCURRENT_DEPENDENCY_CONFLICT");
      }
    }
    throw err;
  }

  emitRealtime(actor, {
    projectId: pred.projectId,
    taskId: succ.id,
    summary: `建立依赖：${pred.key} 先于 ${succ.key}`,
    realtimeType: "TASK_UPDATED",
  });

  return created;
}

export async function removeTaskDependency(actor: ActorContext, dependencyId: string) {
  const dep = await prisma.taskDependency.findUnique({
    where: { id: dependencyId },
    include: {
      predecessor: true,
      successor: true,
    },
  });
  if (!dep) throw new AppError("依赖关系不存在。", 404);
  assertTaskWriteAccess(actor, dep.successor, "移除任务依赖");

  await prisma.taskDependency.delete({ where: { id: dependencyId } });

  await recordActivity(prisma, actor, {
    projectId: dep.successor.projectId,
    taskId: dep.successorId,
    action: "DEPENDENCY_REMOVED",
    summary: `移除依赖：${dep.predecessor.key} → ${dep.successor.key}`,
    realtimeType: "TASK_UPDATED",
  });

  return { deleted: true };
}

export async function logTaskTime(
  actor: ActorContext,
  taskIdOrKey: string,
  input: { hours: number; note?: string; loggedDate?: string | null }
) {
  const task = await resolveTaskByIdOrKey(actor, taskIdOrKey);
  assertTaskWriteAccess(actor, task, "记录任务耗时");

  const hours = Number(input.hours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 200) {
    throw new AppError("耗时必须为大于 0 且不超过 200 的有效数字（小时）。", 400);
  }
  const loggedDate = input.loggedDate ? parseDateInput(input.loggedDate) : startOfUtcDay(new Date());
  if (input.loggedDate && !loggedDate) {
    throw new AppError("记录日期格式无效，请使用 YYYY-MM-DD。", 400);
  }

  const log = await prisma.timeLog.create({
    data: {
      taskId: task.id,
      userId: actor.userId,
      hours: Math.round(hours * 10) / 10,
      note: input.note?.trim() ?? "",
      loggedDate: loggedDate ?? startOfUtcDay(new Date()),
    },
    include: {
      user: { select: { id: true, name: true, avatarColor: true } },
    },
  });

  await recordActivity(prisma, actor, {
    projectId: task.projectId,
    taskId: task.id,
    action: "TIME_LOGGED",
    summary: `为 ${task.key} 记录实际耗时 ${log.hours}h${log.note ? `（${log.note}）` : ""}`,
    realtimeType: "TASK_UPDATED",
  });

  return {
    id: log.id,
    hours: log.hours,
    note: log.note,
    loggedDate: formatIsoDate(log.loggedDate),
    user: log.user,
    createdAt: log.createdAt.toISOString(),
  };
}

export async function listBlockersAndRisks(actor: ActorContext, projectIdOrKey?: string) {
  const all = await listTasks(actor, { projectIdOrKey });
  const active = all.filter((t) => t.statusCategory !== "DONE");
  const blocked = active.filter((t) => t.isBlocked);
  const overdue = active.filter((t) => t.isOverdue);
  return {
    blockedCount: blocked.length,
    overdueCount: overdue.length,
    blocked,
    overdue,
  };
}

export async function getTeamWorkload(
  actor: ActorContext,
  options: {
    projectIdOrKey?: string;
    startDate?: string;
    days?: number;
  }
) {
  assertScope(actor, "read", "查看人员负载矩阵");

  let projectIdFilter: string | { in: string[] } | undefined;
  if (options.projectIdOrKey) {
    const project = await resolveProjectByIdOrKey(actor, options.projectIdOrKey);
    projectIdFilter = project.id;
  } else if (actor.allowedProjectIds) {
    projectIdFilter = { in: actor.allowedProjectIds };
  }

  let rangeStart: Date;
  if (options.startDate) {
    const parsed = parseDateInput(options.startDate);
    if (!parsed) {
      throw new AppError("startDate 参数格式无效，请使用 YYYY-MM-DD。", 400, "INVALID_DATE");
    }
    rangeStart = parsed;
  } else {
    rangeStart = addDays(new Date(), -3);
  }

  let span = 21;
  if (options.days !== undefined) {
    if (!Number.isFinite(options.days) || !Number.isInteger(options.days)) {
      throw new AppError("days 参数必须为整数（7~60）。", 400, "INVALID_DAYS");
    }
    span = Math.min(Math.max(options.days, 7), 60);
  }
  const rangeEnd = addDays(rangeStart, span - 1);

  const [users, tasks] = await Promise.all([
    prisma.user.findMany({
      where: { role: { in: ["ADMIN", "MEMBER"] }, disabledAt: null },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        title: true,
        avatarColor: true,
        role: true,
        dailyCapacityHours: true,
      },
    }),
    prisma.task.findMany({
      where: { projectId: projectIdFilter },
      include: {
        status: true,
        module: { select: { name: true } },
        subtasks: { select: { id: true } },
      },
    }),
  ]);

  const visibleTasks = tasks.filter((t) => canAccessProject(actor, t.projectId));

  const matrix = computeWorkloadMatrix(
    users,
    visibleTasks.map((t) => ({
      id: t.id,
      key: t.key,
      projectId: t.projectId,
      title: t.title,
      assigneeId: t.assigneeId,
      statusName: t.status.name,
      statusCategory: t.status.category,
      statusColor: t.status.color,
      priority: t.priority,
      moduleName: t.module?.name ?? null,
      startDate: t.startDate,
      dueDate: t.dueDate,
      estimatedHours: t.estimatedHours,
      isBlocked: t.isBlocked,
      hasSubtasks: t.subtasks.length > 0,
    })),
    rangeStart,
    rangeEnd
  );

  return {
    rangeStart: formatIsoDate(rangeStart),
    rangeEnd: formatIsoDate(rangeEnd),
    ...matrix,
  };
}
