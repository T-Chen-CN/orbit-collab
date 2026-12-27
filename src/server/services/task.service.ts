import crypto from "crypto";
import zlib from "zlib";
import { Prisma } from "@prisma/client";
import {
  assertCanAssignTo,
  assertProjectAccess,
  assertScope,
  assertTaskWriteAccess,
  canAccessProject,
  isSelfAssignedOnly,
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
  generateEvenRanks,
  generateRankBetween,
  isValidSortOrder,
  parseDateInput,
  RANK_REBALANCE_LENGTH,
  startOfUtcDay,
} from "@/shared/utils";
import { emitRealtime, recordActivity, writeActivityLog } from "./activity.service";
import { formatTaskGitLinkItem } from "./git-webhook.service";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";

const VALID_PRIORITIES = new Set(["URGENT", "HIGH", "MEDIUM", "LOW"]);
const MAX_SPLIT_SUBTASKS = 50;
const MAX_RESTORE_ITEMS = 200;
const DELETE_RESTORE_TOKEN_PURPOSE = "task-delete-restore-token";
const DELETE_RESTORE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_RESTORE_TOKEN_CHARS = 190_000;
const MAX_DECOMPRESSED_SNAPSHOT_BYTES = 4 * 1024 * 1024;
const MAX_CONSUMED_RESTORE_NONCES = 5000;

const globalForRestoreNonces = globalThis as unknown as {
  orbitConsumedRestoreNonces: Map<string, number> | undefined;
};

function getConsumedRestoreNonceStore(): Map<string, number> {
  if (!globalForRestoreNonces.orbitConsumedRestoreNonces) {
    globalForRestoreNonces.orbitConsumedRestoreNonces = new Map();
  }
  return globalForRestoreNonces.orbitConsumedRestoreNonces;
}

function pruneConsumedRestoreNonces(store: Map<string, number>, now: number): void {
  for (const [nonce, expiresAt] of store.entries()) {
    if (expiresAt <= now) {
      store.delete(nonce);
    }
  }
  while (store.size >= MAX_CONSUMED_RESTORE_NONCES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function encodeRestoreSnapshotPayload(
  payload: DeletedTaskSnapshotPayload,
  maxTokenChars = MAX_RESTORE_TOKEN_CHARS
): string {
  const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
  const compressed = zlib.deflateSync(jsonBytes, { level: 6 });
  const packed = `z1.${compressed.toString("base64url")}`;
  const token = encryptSecret(packed, DELETE_RESTORE_TOKEN_PURPOSE);
  return token.length <= maxTokenChars ? token : "";
}

function decodeRestoreSnapshotPayload(restoreToken: string): DeletedTaskSnapshotPayload {
  const decrypted = decryptSecret(restoreToken, DELETE_RESTORE_TOKEN_PURPOSE);
  const rawJson = decrypted.startsWith("z1.")
    ? zlib
        .inflateSync(Buffer.from(decrypted.slice(3), "base64url"), {
          maxOutputLength: MAX_DECOMPRESSED_SNAPSHOT_BYTES,
        })
        .toString("utf8")
    : decrypted;
  return JSON.parse(rawJson) as DeletedTaskSnapshotPayload;
}

interface DeletedTaskSnapshotPayload {
  v: 1;
  nonce: string;
  expiresAt: number;
  projectId: string;
  rootTaskId: string;
  rootTaskKey: string;
  rootTaskTitle: string;
  tasks: {
    id: string;
    key: string;
    projectId: string;
    moduleId: string | null;
    parentId: string | null;
    statusId: string;
    assigneeId: string | null;
    creatorId: string | null;
    title: string;
    description: string;
    priority: string;
    roleTag: string | null;
    startDate: string | null;
    dueDate: string | null;
    estimatedHours: number;
    isBlocked: boolean;
    blockReason: string;
    sortOrder: string;
  }[];
  dependencies: {
    predecessorId: string;
    successorId: string;
    type: string;
  }[];
  gitLinks: {
    taskId: string;
    gitEventId: string;
    linkedByUserId: string | null;
    actorType: string;
  }[];
  timeLogs: {
    taskId: string;
    userId: string;
    hours: number;
    note: string;
    loggedDate: string;
  }[];
}

function assertValidPriority(priority: string | undefined, fallback: string): string {
  if (priority === undefined) return fallback;
  if (!VALID_PRIORITIES.has(priority)) {
    throw new AppError("无效的优先级（须为 URGENT / HIGH / MEDIUM / LOW）。", 400, "INVALID_PRIORITY");
  }
  return priority;
}

function assertPositiveEstimatedHours(value: number | null | undefined): number {
  const num = Number(value);
  if (value === null || value === undefined || !Number.isFinite(num) || num <= 0 || num > 10000) {
    throw new AppError(
      "预估工时为必填项，必须为 0.1 ~ 10000 之间的有效数字（小时）。",
      400,
      "INVALID_ESTIMATED_HOURS"
    );
  }
  const rounded = Math.round(num * 10) / 10;
  if (rounded < 0.1) {
    throw new AppError(
      "预估工时至少需要 0.1 小时（四舍五入至 0.1 后不可为 0）。",
      400,
      "INVALID_ESTIMATED_HOURS"
    );
  }
  return rounded;
}

async function assertValidModule(
  db: Prisma.TransactionClient | typeof prisma,
  projectId: string,
  moduleId: string | null | undefined
) {
  if (!moduleId) return;
  const mod = await db.module.findFirst({
    where: { id: moduleId, projectId },
    select: { id: true },
  });
  if (!mod) {
    throw new AppError("指定的功能模块不存在或不属于当前项目。", 400, "INVALID_MODULE");
  }
}

async function assertValidAssignee(
  db: Prisma.TransactionClient | typeof prisma,
  assigneeId: string | null | undefined
) {
  if (!assigneeId) return;
  const user = await db.user.findUnique({
    where: { id: assigneeId },
    select: { id: true, role: true, disabledAt: true },
  });
  if (!user) {
    throw new AppError("指定的负责人不存在。", 400, "INVALID_ASSIGNEE");
  }
  if (user.disabledAt) {
    throw new AppError("该成员账号已被停用，无法指派新任务。", 400, "ASSIGNEE_DISABLED");
  }
  if (user.role === "VIEWER") {
    throw new AppError("只读观察者（VIEWER）无法作为任务负责人，请指派给研发成员或管理员。", 400, "ASSIGNEE_VIEWER_DENIED");
  }
}

async function assertValidAssigneesBatch(assigneeIds: string[]) {
  const uniqueIds = Array.from(new Set(assigneeIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;
  const users = await prisma.user.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, role: true, disabledAt: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  for (const id of uniqueIds) {
    const user = byId.get(id);
    if (!user) throw new AppError("指定的负责人不存在。", 400, "INVALID_ASSIGNEE");
    if (user.disabledAt) {
      throw new AppError("该成员账号已被停用，无法指派新任务。", 400, "ASSIGNEE_DISABLED");
    }
    if (user.role === "VIEWER") {
      throw new AppError("只读观察者（VIEWER）无法作为任务负责人，请指派给研发成员或管理员。", 400, "ASSIGNEE_VIEWER_DENIED");
    }
  }
}

async function resolveProjectByIdOrKey(actor: ActorContext, projectIdOrKey: string) {
  const project = await prisma.project.findFirst({
    where: {
      OR: [{ id: projectIdOrKey }, { key: projectIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    include: { statuses: { orderBy: { position: "asc" } } },
  });
  if (!project) {
    throw new AppError(`项目不存在或无权访问（${projectIdOrKey}）。`, 404, "PROJECT_NOT_FOUND");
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

async function rebalanceColumnSortOrders(
  tx: Prisma.TransactionClient,
  projectId: string,
  statusId: string
): Promise<void> {
  const colTasks = await tx.task.findMany({
    where: { projectId, statusId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  const ranks = generateEvenRanks(colTasks.length);
  for (let i = 0; i < colTasks.length; i++) {
    await tx.task.update({
      where: { id: colTasks[i].id },
      data: { sortOrder: ranks[i] },
    });
  }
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
  const anyStarted = siblings.some((s) =>
    s.status.category === "IN_PROGRESS" ||
    s.status.category === "REVIEW" ||
    s.status.category === "DONE"
  );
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
  } else if (
    !allDone &&
    anyStarted &&
    (parentTask.status.category === "TODO" || parentTask.status.category === "BACKLOG")
  ) {
    const inProgressStatus = projectStatuses.find((s) => s.category === "IN_PROGRESS");
    if (inProgressStatus) {
      await tx.task.update({
        where: { id: parentTask.id },
        data: { statusId: inProgressStatus.id },
      });
      return `父任务 ${parentTask.key} 已随子任务推进自动切换为「${inProgressStatus.name}」`;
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
    limit?: number;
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
  const take =
    filters.limit && Number.isInteger(filters.limit)
      ? Math.min(Math.max(filters.limit, 1), 1000)
      : 500;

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
    take,
    include: {
      project: { select: { id: true, key: true, name: true } },
      status: true,
      module: { select: { id: true, name: true, color: true } },
      assignee: { select: { id: true, name: true, avatarColor: true, title: true } },
      subtasks: {
        select: { id: true, status: { select: { category: true } } },
      },
    },
  });

  const taskIds = tasks.map((t) => t.id);
  const [timeSums, gitCounts] =
    taskIds.length > 0
      ? await Promise.all([
          prisma.timeLog.groupBy({
            by: ["taskId"],
            where: { taskId: { in: taskIds } },
            _sum: { hours: true },
          }),
          prisma.taskGitLink.groupBy({
            by: ["taskId"],
            where: { taskId: { in: taskIds } },
            _count: { _all: true },
          }),
        ])
      : [[], []];
  const loggedMap = new Map(
    timeSums.map((r) => [r.taskId, Math.round((r._sum.hours ?? 0) * 10) / 10])
  );
  const gitCountMap = new Map(gitCounts.map((r) => [r.taskId, r._count._all]));

  const today = startOfUtcDay(new Date());

  return tasks
    .filter((t) => canAccessProject(actor, t.projectId))
    .map((t) => {
      const doneSubs = t.subtasks.filter((s) => s.status.category === "DONE").length;
      const totalSubs = t.subtasks.length;
      const loggedHours = loggedMap.get(t.id) ?? 0;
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
        gitEventCount: gitCountMap.get(t.id) ?? 0,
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
            take: 500,
          },
        },
      },
      status: true,
      module: true,
      parent: { select: { id: true, key: true, title: true } },
      assignee: {
        select: {
          id: true,
          name: true,
          email: true,
          title: true,
          avatarColor: true,
          avatarUrl: true,
          role: true,
        },
      },
      creator: { select: { id: true, name: true, avatarColor: true, avatarUrl: true } },
      subtasks: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          status: true,
          assignee: {
            select: { id: true, name: true, avatarColor: true, avatarUrl: true, title: true },
          },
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
        take: 100,
        include: {
          user: { select: { id: true, name: true, avatarColor: true, avatarUrl: true } },
        },
      },
      gitLinks: {
        orderBy: [{ gitEvent: { occurredAt: "desc" } }, { createdAt: "desc" }],
        include: {
          linkedByUser: { select: { id: true, name: true } },
          gitEvent: true,
        },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          actorUser: { select: { id: true, name: true, avatarColor: true, avatarUrl: true } },
        },
      },
    },
  });

  if (!task) {
    throw new AppError(`任务不存在或无权访问（${taskIdOrKey}）。`, 404, "TASK_NOT_FOUND");
  }
  assertProjectAccess(actor, task.projectId);

  const timeAgg = await prisma.timeLog.aggregate({
    where: { taskId: task.id },
    _sum: { hours: true },
  });

  const doneSubs = task.subtasks.filter((s) => s.status.category === "DONE").length;
  const totalSubs = task.subtasks.length;
  const loggedHours = Math.round((timeAgg._sum.hours ?? 0) * 10) / 10;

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
    gitLinks: task.gitLinks.map(formatTaskGitLinkItem),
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
  if (!title || title.length > 200) throw new AppError("任务标题不能为空且不超过 200 字符。", 400);

  const priority = assertValidPriority(input.priority, "MEDIUM");
  const estimatedHours = assertPositiveEstimatedHours(input.estimatedHours);

  let effectiveAssigneeId = input.assigneeId === "me" ? actor.userId : input.assigneeId || null;
  if (isSelfAssignedOnly(actor)) {
    assertCanAssignTo(actor, effectiveAssigneeId);
    if (!effectiveAssigneeId) effectiveAssigneeId = actor.userId;
  }
  await assertValidAssignee(prisma, effectiveAssigneeId);

  const startDate = parseDateInput(input.startDate);
  const dueDate = parseDateInput(input.dueDate);
  if (input.startDate && !startDate) throw new AppError("开始日期格式无效。", 400);
  if (input.dueDate && !dueDate) throw new AppError("截止日期格式无效。", 400);
  if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
    throw new AppError("截止日期不能早于开始日期。", 400);
  }

  const task = await prisma.$transaction(async (tx) => {
    // Atomically increment taskSeq (also takes row lock on Project, serializing sortOrder allocation)
    const updatedProject = await tx.project.update({
      where: { id: project.id },
      data: { taskSeq: { increment: 1 } },
      select: { taskSeq: true, key: true },
    });

    let inheritedModuleId = input.moduleId || null;
    if (input.parentId) {
      const parent = await tx.task.findFirst({
        where: { id: input.parentId, projectId: project.id },
      });
      if (!parent) throw new AppError("指定的父任务不存在或不属于当前项目。", 404);
      // Policy 2A: non-ADMIN cannot attach subtasks to teammates'/unassigned parent tasks
      assertTaskWriteAccess(actor, parent, "在父任务下创建子任务");
      if (parent.parentId) {
        throw new AppError("子任务不支持继续嵌套，请直接挂在父任务下。", 400);
      }
      // Unconditionally keep subtask aligned with parent's moduleId (even when parent.moduleId is null)
      inheritedModuleId = parent.moduleId;
    }
    await assertValidModule(tx, project.id, inheritedModuleId);

    const projectStatuses = await tx.workflowStatus.findMany({
      where: { projectId: project.id },
      orderBy: { position: "asc" },
    });

    let statusId = input.statusId || null;
    if (statusId) {
      if (!projectStatuses.some((s) => s.id === statusId)) {
        throw new AppError("指定的工作流状态不存在或不属于当前项目。", 400, "INVALID_STATUS");
      }
    } else {
      const def = projectStatuses.find((s) => s.isDefault) ?? projectStatuses[0];
      if (!def) throw new AppError("项目尚未配置工作流状态列。", 400);
      statusId = def.id;
    }

    const lastInCol = await tx.task.findFirst({
      where: { projectId: project.id, statusId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const sortOrder = generateRankBetween(lastInCol?.sortOrder ?? null, null);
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
        description: (input.description?.trim() ?? "").slice(0, 10000),
        priority,
        roleTag: input.roleTag ? input.roleTag.trim().slice(0, 40) : null,
        startDate,
        dueDate,
        estimatedHours,
        sortOrder,
      },
      include: { status: true, assignee: { select: { id: true, name: true } } },
    });

    if (sortOrder.length > RANK_REBALANCE_LENGTH) {
      await rebalanceColumnSortOrders(tx, project.id, statusId);
    }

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
    description?: string;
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
  if (subtasks.length > MAX_SPLIT_SUBTASKS) {
    throw new AppError(`单次最多拆分 ${MAX_SPLIT_SUBTASKS} 条子任务。`, 400);
  }

  const normalizedSubs: Array<{
    title: string;
    description: string;
    roleTag: string | null;
    assigneeId: string | null;
    parsedStart: Date | null;
    parsedDue: Date | null;
    estimatedHours: number;
  }> = [];

  const assigneeIdsToCheck: string[] = [];
  for (const s of subtasks) {
    const cleanTitle = s.title.trim();
    if (!cleanTitle || cleanTitle.length > 200) {
      throw new AppError("子任务标题不能为空且不超过 200 字符。", 400);
    }
    const estHours = assertPositiveEstimatedHours(s.estimatedHours);
    let targetAssignee = s.assigneeId === "me" ? actor.userId : s.assigneeId || null;
    if (isSelfAssignedOnly(actor)) {
      assertCanAssignTo(actor, targetAssignee);
      if (!targetAssignee) targetAssignee = actor.userId;
    }
    if (targetAssignee) assigneeIdsToCheck.push(targetAssignee);

    const parsedStart = s.startDate ? parseDateInput(s.startDate) : null;
    const parsedDue = s.dueDate ? parseDateInput(s.dueDate) : null;
    if (s.startDate && !parsedStart) throw new AppError("子任务开始日期格式无效。", 400);
    if (s.dueDate && !parsedDue) throw new AppError("子任务截止日期格式无效。", 400);
    if (parsedStart && parsedDue && parsedDue.getTime() < parsedStart.getTime()) {
      throw new AppError(`子任务「${cleanTitle}」的截止日期不能早于开始日期。`, 400);
    }

    normalizedSubs.push({
      title: cleanTitle,
      description: (s.description?.trim() ?? "").slice(0, 10000),
      roleTag: s.roleTag ? s.roleTag.trim().slice(0, 40) : null,
      assigneeId: targetAssignee,
      parsedStart,
      parsedDue,
      estimatedHours: estHours,
    });
  }

  await assertValidAssigneesBatch(assigneeIdsToCheck);

  const baseStart = parent.startDate ? startOfUtcDay(parent.startDate) : startOfUtcDay(new Date());

  const created = await prisma.$transaction(async (tx) => {
    const updatedProject = await tx.project.update({
      where: { id: parent.projectId },
      data: { taskSeq: { increment: normalizedSubs.length } },
      select: { taskSeq: true, key: true },
    });

    const freshParent = await tx.task.findUnique({ where: { id: parent.id } });
    if (!freshParent) throw new AppError("父任务不存在或已被删除。", 404);
    assertTaskWriteAccess(actor, freshParent, "拆分任务子项");

    const statuses = await tx.workflowStatus.findMany({
      where: { projectId: parent.projectId },
      orderBy: { position: "asc" },
    });
    const todoStatus = statuses.find((s) => s.isDefault) ?? statuses[0];
    if (!todoStatus) throw new AppError("项目缺少默认状态列。", 400);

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
          moduleId: freshParent.moduleId,
          parentId: freshParent.id,
          statusId: todoStatus.id,
          assigneeId: item.assigneeId,
          creatorId: actor.userId,
          title: item.title,
          description: item.description,
          roleTag: item.roleTag,
          priority: freshParent.priority,
          startDate: sDate,
          dueDate: dDate,
          estimatedHours: item.estimatedHours,
          sortOrder: rank,
        },
        include: { status: true, assignee: { select: { id: true, name: true } } },
      });
      results.push(sub);
    }

    if (prevRank && prevRank.length > RANK_REBALANCE_LENGTH) {
      await rebalanceColumnSortOrders(tx, parent.projectId, todoStatus.id);
    }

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

    await syncParentTaskStatus(tx, freshParent.id, parent.projectId);

    await writeActivityLog(tx, actor, {
      projectId: parent.projectId,
      taskId: freshParent.id,
      action: "SUBTASKS_SPLIT",
      summary: `为 ${freshParent.key} 拆分了 ${results.length} 条子任务（${results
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
  undoSnapshot: {
    taskId: string;
    startDate: string | null;
    dueDate: string | null;
    expectedUpdatedAt: string;
  }[];
}> {
  const initialTask = await resolveTaskByIdOrKey(actor, taskIdOrKey);
  assertTaskWriteAccess(actor, initialTask, "更新任务");

  if (input.title !== undefined && (!input.title.trim() || input.title.trim().length > 200)) {
    throw new AppError("任务标题不能为空且不超过 200 字符。", 400);
  }
  if (input.priority !== undefined) {
    assertValidPriority(input.priority, initialTask.priority);
  }
  const validatedEstimatedHours =
    input.estimatedHours !== undefined
      ? assertPositiveEstimatedHours(input.estimatedHours)
      : undefined;

  if (input.sortOrder !== undefined && !isValidSortOrder(input.sortOrder)) {
    throw new AppError("sortOrder 排序键格式无效。", 400, "INVALID_SORT_ORDER");
  }
  if (input.prevSortOrder && !isValidSortOrder(input.prevSortOrder)) {
    throw new AppError("prevSortOrder 排序键格式无效。", 400, "INVALID_SORT_ORDER");
  }
  if (input.nextSortOrder && !isValidSortOrder(input.nextSortOrder)) {
    throw new AppError("nextSortOrder 排序键格式无效。", 400, "INVALID_SORT_ORDER");
  }

  let resolvedAssigneeId: string | null | undefined = undefined;
  if (input.assigneeId !== undefined) {
    resolvedAssigneeId = input.assigneeId === "me" ? actor.userId : input.assigneeId || null;
    assertCanAssignTo(actor, resolvedAssigneeId, { requireAssignedToSelf: true });
    await assertValidAssignee(prisma, resolvedAssigneeId);
  }

  const parsedStartInput =
    input.startDate !== undefined ? parseDateInput(input.startDate) : undefined;
  const parsedDueInput = input.dueDate !== undefined ? parseDateInput(input.dueDate) : undefined;
  if (input.startDate && !parsedStartInput) throw new AppError("开始日期格式无效。", 400);
  if (input.dueDate && !parsedDueInput) throw new AppError("截止日期格式无效。", 400);

  let cascaded: ShiftedTaskRecord[] = [];
  const undoSnapshot: {
    taskId: string;
    startDate: string | null;
    dueDate: string | null;
    expectedUpdatedAt: string;
  }[] = [];
  let finalSummaries: string[] = [];

  await prisma.$transaction(async (tx) => {
    // Serialize schedule cascades, sortOrder updates, and ownership checks within the project
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${initialTask.projectId} FOR UPDATE`;

    const existing = await tx.task.findUnique({
      where: { id: initialTask.id },
      include: { status: true },
    });
    if (!existing) throw new AppError("任务不存在或已被删除。", 404, "TASK_NOT_FOUND");
    assertTaskWriteAccess(actor, existing, "更新任务");

    // Sparse update object: ONLY writes columns explicitly provided in `input` (prevents lost updates!)
    const updateData: Prisma.TaskUpdateInput = {};

    if (input.title !== undefined) {
      updateData.title = input.title.trim();
    }
    if (input.description !== undefined) {
      updateData.description = input.description.slice(0, 10000);
    }
    if (validatedEstimatedHours !== undefined) {
      updateData.estimatedHours = validatedEstimatedHours;
    }
    if (input.priority !== undefined) {
      updateData.priority = input.priority;
    }
    if (input.roleTag !== undefined) {
      updateData.roleTag = input.roleTag ? input.roleTag.trim().slice(0, 40) : null;
    }
    if (input.isBlocked !== undefined) {
      updateData.isBlocked = input.isBlocked;
    }
    if (input.blockReason !== undefined) {
      updateData.blockReason = input.blockReason.slice(0, 1000);
    } else if (input.isBlocked === false) {
      updateData.blockReason = "";
    }

    let nextStatusId = existing.statusId;
    let nextStatusName = existing.status.name;
    if (input.statusId || input.statusName) {
      const statuses = await tx.workflowStatus.findMany({
        where: { projectId: existing.projectId },
        orderBy: { position: "asc" },
      });
      const trimmedName = input.statusName?.trim();
      const matched = input.statusId
        ? statuses.find((s) => s.id === input.statusId)
        : statuses.find((s) => s.name === trimmedName) ??
          statuses.find((s) => s.category.toLowerCase() === trimmedName?.toLowerCase());
      if (!matched) {
        throw new AppError(
          `未找到目标状态（${input.statusId ?? input.statusName}）。`,
          400,
          "INVALID_STATUS"
        );
      }
      nextStatusId = matched.id;
      nextStatusName = matched.name;
      updateData.status = { connect: { id: matched.id } };
    }

    if (resolvedAssigneeId !== undefined) {
      updateData.assignee = resolvedAssigneeId
        ? { connect: { id: resolvedAssigneeId } }
        : { disconnect: true };
    }

    let nextModuleId = existing.moduleId;
    if (input.moduleId !== undefined) {
      if (existing.parentId && input.moduleId !== existing.moduleId) {
        throw new AppError("子任务的功能模块跟随父任务，请修改父任务的所属模块。", 400);
      }
      await assertValidModule(tx, existing.projectId, input.moduleId);
      nextModuleId = input.moduleId || null;

      // Policy 2A: non-ADMIN cannot silently move teammates' subtasks to a different module
      if (!existing.parentId && nextModuleId !== existing.moduleId && isSelfAssignedOnly(actor)) {
        const childTasks = await tx.task.findMany({
          where: { parentId: existing.id },
          select: { key: true, assigneeId: true },
        });
        const others = childTasks.filter((sub) => sub.assigneeId !== actor.userId);
        if (others.length > 0) {
          throw new PermissionError(
            `权限受限：父任务下存在非本人负责的子任务（${others.map((c) => c.key).join("、")}），无法切换所属模块。`,
            403,
            "ONLY_ASSIGNED_TO_SELF_SUBTASKS"
          );
        }
      }

      updateData.module = nextModuleId
        ? { connect: { id: nextModuleId } }
        : { disconnect: true };
    }

    const nextStartDate =
      input.startDate !== undefined ? (parsedStartInput ?? null) : existing.startDate;
    const nextDueDate = input.dueDate !== undefined ? (parsedDueInput ?? null) : existing.dueDate;
    if (nextStartDate && nextDueDate && nextDueDate.getTime() < nextStartDate.getTime()) {
      throw new AppError("截止日期不能早于开始日期。", 400);
    }
    if (input.startDate !== undefined) {
      updateData.startDate = nextStartDate;
    }
    if (input.dueDate !== undefined) {
      updateData.dueDate = nextDueDate;
    }

    let needsRebalance = false;
    if (input.sortOrder !== undefined) {
      updateData.sortOrder = input.sortOrder;
      needsRebalance = input.sortOrder.length > RANK_REBALANCE_LENGTH;
    } else if (input.prevSortOrder !== undefined || input.nextSortOrder !== undefined) {
      const computedRank = generateRankBetween(
        input.prevSortOrder ?? null,
        input.nextSortOrder ?? null
      );
      updateData.sortOrder = computedRank;
      needsRebalance = computedRank.length > RANK_REBALANCE_LENGTH;
    }

    const datesChanged =
      (input.startDate !== undefined &&
        formatIsoDate(nextStartDate) !== formatIsoDate(existing.startDate)) ||
      (input.dueDate !== undefined &&
        formatIsoDate(nextDueDate) !== formatIsoDate(existing.dueDate));

    if (datesChanged && nextDueDate) {
      const [projectTasks, projectDeps] = await Promise.all([
        tx.task.findMany({
          where: { projectId: existing.projectId },
          select: {
            id: true,
            key: true,
            title: true,
            startDate: true,
            dueDate: true,
            assigneeId: true,
            updatedAt: true,
            status: { select: { category: true } },
          },
        }),
        tx.taskDependency.findMany({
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

      // Policy 2A: non-ADMIN cannot silently shift teammates'/unassigned downstream schedules
      if (isSelfAssignedOnly(actor) && cascaded.length > 0) {
        const taskById = new Map(projectTasks.map((t) => [t.id, t]));
        const blockedDownstream = cascaded.filter((s) => {
          const dt = taskById.get(s.taskId);
          return dt && dt.assigneeId !== actor.userId;
        });
        if (blockedDownstream.length > 0) {
          throw new PermissionError(
            `排期顺延受限：延期将影响非本人负责的下游任务（${blockedDownstream
              .map((d) => d.key)
              .join("、")}），请联系管理员调整排期。`,
            403,
            "ONLY_ASSIGNED_TO_SELF_CASCADE"
          );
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
    if (resolvedAssigneeId !== undefined && resolvedAssigneeId !== existing.assigneeId) {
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

    const updatedMain = await tx.task.update({
      where: { id: existing.id },
      data: updateData,
      select: { id: true, updatedAt: true },
    });

    if (needsRebalance) {
      await rebalanceColumnSortOrders(tx, existing.projectId, nextStatusId);
    }

    if (!existing.parentId && nextModuleId !== existing.moduleId) {
      await tx.task.updateMany({
        where: { parentId: existing.id },
        data: { moduleId: nextModuleId },
      });
    }

    if (cascaded.length > 0) {
      undoSnapshot.push({
        taskId: existing.id,
        startDate: formatIsoDate(existing.startDate) || null,
        dueDate: formatIsoDate(existing.dueDate) || null,
        expectedUpdatedAt: updatedMain.updatedAt.toISOString(),
      });
      for (const shift of cascaded) {
        const updatedDownstream = await tx.task.update({
          where: { id: shift.taskId },
          data: {
            startDate: parseDateInput(shift.newStartDate),
            dueDate: parseDateInput(shift.newDueDate),
          },
          select: { updatedAt: true },
        });
        undoSnapshot.push({
          taskId: shift.taskId,
          startDate: shift.oldStartDate,
          dueDate: shift.oldDueDate,
          expectedUpdatedAt: updatedDownstream.updatedAt.toISOString(),
        });
      }
    }

    if (existing.parentId && nextStatusId !== existing.statusId) {
      const parentNote = await syncParentTaskStatus(tx, existing.parentId, existing.projectId);
      if (parentNote) summaries.push(parentNote);
    }

    finalSummaries = summaries;

    await writeActivityLog(tx, actor, {
      projectId: existing.projectId,
      taskId: existing.id,
      action: cascaded.length > 0 ? "GANTT_CASCADED" : "TASK_UPDATED",
      summary: `${existing.key}：${summaries.join("，")}`,
      metadata: cascaded.length > 0 ? { cascadedKeys: cascaded.map((c) => c.key) } : undefined,
    });
  });

  emitRealtime(actor, {
    projectId: initialTask.projectId,
    taskId: initialTask.id,
    summary: `${initialTask.key}：${finalSummaries.join("，")}`,
    realtimeType: cascaded.length > 0 ? "GANTT_CASCADED" : "TASK_UPDATED",
  });

  const detail = await getTaskDetail(actor, initialTask.id);
  return { task: detail, cascaded, undoSnapshot };
}

export async function restoreTaskScheduleBatch(
  actor: ActorContext,
  projectId: string,
  items: {
    taskId: string;
    startDate: string | null;
    dueDate: string | null;
    expectedUpdatedAt?: string | null;
  }[]
) {
  assertScope(actor, "write", "撤销排期顺延");
  assertProjectAccess(actor, projectId);
  if (!items.length) return { restored: 0 };
  if (items.length > MAX_RESTORE_ITEMS) {
    throw new AppError(`单次最多恢复 ${MAX_RESTORE_ITEMS} 条任务排期。`, 400);
  }

  const seenIds = new Set<string>();
  const parsedItems = items.map((item) => {
    if (seenIds.has(item.taskId)) {
      throw new AppError(`撤销快照中包含重复任务 ID：${item.taskId}。`, 400, "DUPLICATE_TASK_ID");
    }
    seenIds.add(item.taskId);

    const s = parseDateInput(item.startDate);
    const d = parseDateInput(item.dueDate);
    if (item.startDate && !s) throw new AppError("撤销快照中的开始日期格式无效。", 400);
    if (item.dueDate && !d) throw new AppError("撤销快照中的截止日期格式无效。", 400);
    if (s && d && d.getTime() < s.getTime()) {
      throw new AppError("截止日期不能早于开始日期。", 400);
    }
    return {
      taskId: item.taskId,
      startDate: s,
      dueDate: d,
      expectedUpdatedAt: item.expectedUpdatedAt ?? null,
    };
  });

  const uniqueIds = Array.from(seenIds);

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;

    const tasks = await tx.task.findMany({
      where: { id: { in: uniqueIds }, projectId },
      include: { status: { select: { category: true } } },
    });

    if (tasks.length !== uniqueIds.length) {
      throw new PermissionError(
        "存在无效或不属于目标项目的任务 ID，已拒绝批量撤销排期。",
        403,
        "CROSS_PROJECT_TASK_DENIED"
      );
    }

    const taskById = new Map(tasks.map((t) => [t.id, t]));
    for (const item of parsedItems) {
      const t = taskById.get(item.taskId)!;
      assertTaskWriteAccess(actor, t, "撤销任务排期");

      if (t.status.category === "DONE") {
        throw new AppError(
          `任务 ${t.key} 已完成，无法再通过撤销快照覆盖其历史排期。`,
          409,
          "SCHEDULE_STALE_DONE"
        );
      }

      if (item.expectedUpdatedAt && t.updatedAt.toISOString() !== item.expectedUpdatedAt) {
        throw new AppError(
          `任务 ${t.key} 在顺延后已被其他人修改，撤销操作已中止以避免覆盖最新变更。`,
          409,
          "SCHEDULE_CONFLICT"
        );
      }
    }

    for (const item of parsedItems) {
      await tx.task.update({
        where: { id: item.taskId },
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
  const initialTask = await resolveTaskByIdOrKey(actor, taskIdOrKey);
  assertTaskWriteAccess(actor, initialTask, "删除任务");

  let restoreToken = "";

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${initialTask.projectId} FOR UPDATE`;

    const existing = await tx.task.findUnique({ where: { id: initialTask.id } });
    if (!existing) throw new AppError("任务不存在或已被删除。", 404, "TASK_NOT_FOUND");
    assertTaskWriteAccess(actor, existing, "删除任务");

    // Collect full descendant subtree in topological parent-before-child order (cycle-guarded)
    const subtree = [existing];
    const visitedSubtreeIds = new Set<string>([existing.id]);
    let frontier = [existing.id];
    while (frontier.length > 0) {
      const children = await tx.task.findMany({
        where: { projectId: existing.projectId, parentId: { in: frontier } },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
      const freshChildren = children.filter((c) => !visitedSubtreeIds.has(c.id));
      if (freshChildren.length === 0) break;
      for (const c of freshChildren) {
        visitedSubtreeIds.add(c.id);
      }
      subtree.push(...freshChildren);
      frontier = freshChildren.map((c) => c.id);
    }

    if (isSelfAssignedOnly(actor)) {
      const teammatesChildren = subtree
        .slice(1)
        .filter((sub) => sub.assigneeId !== actor.userId);
      if (teammatesChildren.length > 0) {
        throw new PermissionError(
          `权限受限：父任务下存在非本人负责的子任务（${teammatesChildren
            .map((c) => c.key)
            .join("、")}），禁止级联删除。`,
          403,
          "ONLY_ASSIGNED_TO_SELF_SUBTASKS"
        );
      }
    }

    // Only issue encrypted UI undo snapshot tokens for interactive HUMAN sessions (never pollute MCP AGENT context)
    if (actor.actorType === "HUMAN") {
      const allDeletedIds = subtree.map((t) => t.id);
      const [deps, gitLinks, timeLogs] = await Promise.all([
        tx.taskDependency.findMany({
          where: {
            OR: [
              { predecessorId: { in: allDeletedIds } },
              { successorId: { in: allDeletedIds } },
            ],
          },
          select: { predecessorId: true, successorId: true, type: true },
        }),
        tx.taskGitLink.findMany({
          where: { taskId: { in: allDeletedIds } },
          select: { taskId: true, gitEventId: true, linkedByUserId: true, actorType: true },
        }),
        tx.timeLog.findMany({
          where: { taskId: { in: allDeletedIds } },
          select: { taskId: true, userId: true, hours: true, note: true, loggedDate: true },
        }),
      ]);

      const snapshotPayload: DeletedTaskSnapshotPayload = {
        v: 1,
        nonce: crypto.randomBytes(16).toString("hex"),
        expiresAt: Date.now() + DELETE_RESTORE_TTL_MS,
        projectId: existing.projectId,
        rootTaskId: existing.id,
        rootTaskKey: existing.key,
        rootTaskTitle: existing.title,
        tasks: subtree.map((t) => ({
          id: t.id,
          key: t.key,
          projectId: t.projectId,
          moduleId: t.moduleId,
          parentId: t.parentId,
          statusId: t.statusId,
          assigneeId: t.assigneeId,
          creatorId: t.creatorId,
          title: t.title,
          description: t.description,
          priority: t.priority,
          roleTag: t.roleTag,
          startDate: t.startDate ? formatIsoDate(t.startDate) : null,
          dueDate: t.dueDate ? formatIsoDate(t.dueDate) : null,
          estimatedHours: t.estimatedHours,
          isBlocked: t.isBlocked,
          blockReason: t.blockReason,
          sortOrder: t.sortOrder,
        })),
        dependencies: deps,
        gitLinks,
        timeLogs: timeLogs.map((l) => ({
          taskId: l.taskId,
          userId: l.userId,
          hours: l.hours,
          note: l.note,
          loggedDate: formatIsoDate(l.loggedDate),
        })),
      };
      restoreToken = encodeRestoreSnapshotPayload(snapshotPayload);
    }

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
    projectId: initialTask.projectId,
    summary: `删除了任务 ${initialTask.key}「${initialTask.title}」`,
    realtimeType: "TASK_DELETED",
  });

  return {
    deleted: true,
    id: initialTask.id,
    key: initialTask.key,
    title: initialTask.title,
    ...(restoreToken ? { restoreToken } : {}),
  };
}

export async function restoreDeletedTask(actor: ActorContext, restoreToken: string) {
  assertScope(actor, "write", "撤回删除任务");

  let payload: DeletedTaskSnapshotPayload;
  try {
    payload = decodeRestoreSnapshotPayload(restoreToken);
  } catch {
    throw new AppError("任务撤回凭证无效或已损坏。", 400, "INVALID_RESTORE_TOKEN");
  }

  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.nonce !== "string" ||
    payload.nonce.length < 16 ||
    !payload.projectId ||
    !payload.rootTaskId ||
    !Array.isArray(payload.tasks) ||
    payload.tasks.length === 0
  ) {
    throw new AppError("任务撤回凭证格式无效。", 400, "INVALID_RESTORE_TOKEN");
  }

  const now = Date.now();
  if (now > payload.expiresAt) {
    throw new AppError(
      "任务撤回凭证已超过有效期，无法自动恢复。",
      410,
      "RESTORE_TOKEN_EXPIRED"
    );
  }

  const nonceStore = getConsumedRestoreNonceStore();
  pruneConsumedRestoreNonces(nonceStore, now);
  if (nonceStore.has(payload.nonce)) {
    throw new AppError(
      "该任务撤回凭证已被使用，无法重复恢复。",
      409,
      "RESTORE_TOKEN_ALREADY_USED"
    );
  }

  const project = await resolveProjectByIdOrKey(actor, payload.projectId);
  for (const t of payload.tasks) {
    if (t.projectId !== project.id) {
      throw new AppError("任务撤回凭证项目归属不一致。", 400, "INVALID_RESTORE_TOKEN");
    }
    assertTaskWriteAccess(
      actor,
      { projectId: project.id, assigneeId: t.assigneeId },
      "撤回删除任务"
    );
  }

  let restoredRootKey = payload.rootTaskKey;
  let actualRestoredTaskCount = 0;
  let restoredDependencyCount = 0;

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${project.id} FOR UPDATE`;

    pruneConsumedRestoreNonces(nonceStore, Date.now());
    if (nonceStore.has(payload.nonce)) {
      throw new AppError(
        "该任务撤回凭证已被使用，无法重复恢复。",
        409,
        "RESTORE_TOKEN_ALREADY_USED"
      );
    }

    const existingRoot = await tx.task.findUnique({
      where: { id: payload.rootTaskId },
      select: { id: true, key: true },
    });
    if (existingRoot) {
      throw new AppError(
        `任务 ${existingRoot.key} 已恢复，无需重复撤回。`,
        409,
        "TASK_ALREADY_RESTORED"
      );
    }

    const [
      lockedProject,
      statuses,
      modules,
      existingProjectTasks,
      collidingKeys,
      validUsers,
      validGitEvents,
    ] = await Promise.all([
      tx.project.findUnique({ where: { id: project.id }, select: { id: true, key: true, taskSeq: true } }),
      tx.workflowStatus.findMany({ where: { projectId: project.id }, orderBy: { position: "asc" } }),
      tx.module.findMany({ where: { projectId: project.id }, select: { id: true } }),
      tx.task.findMany({ where: { projectId: project.id }, select: { id: true } }),
      tx.task.findMany({
        where: { key: { in: payload.tasks.map((t) => t.key) } },
        select: { key: true },
      }),
      tx.user.findMany({
        where: {
          id: {
            in: Array.from(
              new Set(
                [
                  ...payload.tasks.flatMap((t) => [t.assigneeId, t.creatorId]),
                  ...payload.gitLinks.map((g) => g.linkedByUserId),
                  ...payload.timeLogs.map((l) => l.userId),
                ].filter((id): id is string => Boolean(id))
              )
            ),
          },
        },
        select: { id: true, role: true, disabledAt: true },
      }),
      payload.gitLinks.length > 0
        ? tx.gitEvent.findMany({
            where: {
              projectId: project.id,
              id: { in: Array.from(new Set(payload.gitLinks.map((g) => g.gitEventId))) },
            },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);

    if (!lockedProject || statuses.length === 0) {
      throw new AppError("目标项目或工作流状态不存在，无法恢复任务。", 404, "PROJECT_NOT_FOUND");
    }

    const fallbackStatusId = (statuses.find((s) => s.isDefault) ?? statuses[0]).id;
    const validStatusIds = new Set(statuses.map((s) => s.id));
    const validModuleIds = new Set(modules.map((m) => m.id));
    const existingTaskIds = new Set(existingProjectTasks.map((t) => t.id));
    const usedKeys = new Set(collidingKeys.map((t) => t.key));
    const userById = new Map(validUsers.map((u) => [u.id, u]));
    const validGitEventIds = new Set(validGitEvents.map((e) => e.id));

    let nextSeq = lockedProject.taskSeq;
    const restoredIds = new Set<string>();
    let rootParentIdToSync: string | null = null;

    for (const t of payload.tasks) {
      if (existingTaskIds.has(t.id)) continue;

      let resolvedKey = t.key;
      if (usedKeys.has(resolvedKey)) {
        do {
          nextSeq += 1;
          resolvedKey = `${lockedProject.key}-${nextSeq}`;
        } while (usedKeys.has(resolvedKey));
      }
      usedKeys.add(resolvedKey);
      if (t.id === payload.rootTaskId) {
        restoredRootKey = resolvedKey;
      }

      const resolvedParentId =
        t.parentId && (restoredIds.has(t.parentId) || existingTaskIds.has(t.parentId))
          ? t.parentId
          : null;
      if (t.id === payload.rootTaskId && resolvedParentId) {
        rootParentIdToSync = resolvedParentId;
      }

      const assigneeUser = t.assigneeId ? userById.get(t.assigneeId) : undefined;
      const resolvedAssigneeId =
        assigneeUser && !assigneeUser.disabledAt && assigneeUser.role !== "VIEWER"
          ? assigneeUser.id
          : isSelfAssignedOnly(actor)
            ? actor.userId
            : null;
      const resolvedCreatorId = t.creatorId && userById.has(t.creatorId) ? t.creatorId : null;

      await tx.task.create({
        data: {
          id: t.id,
          key: resolvedKey,
          projectId: project.id,
          moduleId: t.moduleId && validModuleIds.has(t.moduleId) ? t.moduleId : null,
          parentId: resolvedParentId,
          statusId: validStatusIds.has(t.statusId) ? t.statusId : fallbackStatusId,
          assigneeId: resolvedAssigneeId,
          creatorId: resolvedCreatorId,
          title: t.title,
          description: t.description,
          priority: assertValidPriority(t.priority, "MEDIUM"),
          roleTag: t.roleTag,
          startDate: t.startDate ? parseDateInput(t.startDate) : null,
          dueDate: t.dueDate ? parseDateInput(t.dueDate) : null,
          estimatedHours: t.estimatedHours,
          isBlocked: t.isBlocked,
          blockReason: t.blockReason,
          sortOrder: isValidSortOrder(t.sortOrder) ? t.sortOrder : "V",
        },
      });
      restoredIds.add(t.id);
    }

    if (nextSeq !== lockedProject.taskSeq) {
      await tx.project.update({
        where: { id: project.id },
        data: { taskSeq: nextSeq },
      });
    }

    const allValidTaskIds = new Set([...existingTaskIds, ...restoredIds]);
    if (payload.dependencies.length > 0) {
      const currentEdges = await tx.taskDependency.findMany({
        where: { predecessor: { projectId: project.id } },
        select: { predecessorId: true, successorId: true },
      });

      for (const dep of payload.dependencies) {
        if (
          dep.predecessorId === dep.successorId ||
          !allValidTaskIds.has(dep.predecessorId) ||
          !allValidTaskIds.has(dep.successorId)
        ) {
          continue;
        }
        if (
          currentEdges.some(
            (e) => e.predecessorId === dep.predecessorId && e.successorId === dep.successorId
          )
        ) {
          continue;
        }
        if (wouldCreateCycle(currentEdges, dep.predecessorId, dep.successorId)) {
          continue;
        }
        await tx.taskDependency.create({
          data: {
            predecessorId: dep.predecessorId,
            successorId: dep.successorId,
            type: dep.type || "FS",
          },
        });
        currentEdges.push({
          predecessorId: dep.predecessorId,
          successorId: dep.successorId,
        });
        restoredDependencyCount += 1;
      }
    }

    const validGitLinksToRestore = payload.gitLinks
      .filter((g) => restoredIds.has(g.taskId) && validGitEventIds.has(g.gitEventId))
      .map((g) => ({
        taskId: g.taskId,
        gitEventId: g.gitEventId,
        linkedByUserId: g.linkedByUserId && userById.has(g.linkedByUserId) ? g.linkedByUserId : null,
        actorType: g.actorType || "HUMAN",
      }));
    if (validGitLinksToRestore.length > 0) {
      await tx.taskGitLink.createMany({
        data: validGitLinksToRestore,
        skipDuplicates: true,
      });
    }

    const validTimeLogsToRestore = payload.timeLogs
      .filter((l) => restoredIds.has(l.taskId) && userById.has(l.userId))
      .map((l) => ({
        taskId: l.taskId,
        userId: l.userId,
        hours: l.hours,
        note: l.note,
        loggedDate: parseDateInput(l.loggedDate) ?? startOfUtcDay(new Date()),
      }));
    if (validTimeLogsToRestore.length > 0) {
      await tx.timeLog.createMany({
        data: validTimeLogsToRestore,
        skipDuplicates: true,
      });
    }

    if (rootParentIdToSync) {
      await syncParentTaskStatus(tx, rootParentIdToSync, project.id);
    }

    actualRestoredTaskCount = restoredIds.size;

    await writeActivityLog(tx, actor, {
      projectId: project.id,
      taskId: payload.rootTaskId,
      action: "TASK_RESTORED",
      summary: `撤回删除并恢复了任务 ${restoredRootKey}「${payload.rootTaskTitle}」`,
    });
  });

  nonceStore.set(payload.nonce, payload.expiresAt);

  emitRealtime(actor, {
    projectId: project.id,
    taskId: payload.rootTaskId,
    summary: `撤回删除并恢复了任务 ${restoredRootKey}「${payload.rootTaskTitle}」`,
    realtimeType: "TASK_CREATED",
  });

  return {
    restored: true,
    taskId: payload.rootTaskId,
    key: restoredRootKey,
    title: payload.rootTaskTitle,
    restoredTaskCount: actualRestoredTaskCount,
    restoredDependencyCount,
  };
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
    throw new AppError("耗时必须为 0.1 ~ 200 之间的有效数字（小时）。", 400);
  }
  const roundedHours = Math.round(hours * 10) / 10;
  if (roundedHours < 0.1) {
    throw new AppError("耗时至少需要 0.1 小时（四舍五入至 0.1 后不可为 0）。", 400);
  }
  const loggedDate = input.loggedDate ? parseDateInput(input.loggedDate) : startOfUtcDay(new Date());
  if (input.loggedDate && !loggedDate) {
    throw new AppError("记录日期格式无效，请使用 YYYY-MM-DD。", 400);
  }

  const log = await prisma.timeLog.create({
    data: {
      taskId: task.id,
      userId: actor.userId,
      hours: roundedHours,
      note: (input.note?.trim() ?? "").slice(0, 500),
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
  assertScope(actor, "read", "查看风险与阻塞任务");

  let projectIdFilter: string | { in: string[] } | undefined;
  if (projectIdOrKey) {
    const project = await resolveProjectByIdOrKey(actor, projectIdOrKey);
    projectIdFilter = project.id;
  } else if (actor.allowedProjectIds) {
    projectIdFilter = { in: actor.allowedProjectIds };
  }

  const today = startOfUtcDay(new Date());
  const tasks = await prisma.task.findMany({
    where: {
      projectId: projectIdFilter,
      status: { category: { not: "DONE" } },
      OR: [{ isBlocked: true }, { dueDate: { lt: today } }],
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: {
      project: { select: { id: true, key: true, name: true } },
      status: true,
      module: { select: { id: true, name: true, color: true } },
      assignee: { select: { id: true, name: true, avatarColor: true, title: true } },
      subtasks: { select: { id: true, status: { select: { category: true } } } },
    },
  });

  const taskIds = tasks.map((t) => t.id);
  const [timeSums, gitCounts] =
    taskIds.length > 0
      ? await Promise.all([
          prisma.timeLog.groupBy({
            by: ["taskId"],
            where: { taskId: { in: taskIds } },
            _sum: { hours: true },
          }),
          prisma.taskGitLink.groupBy({
            by: ["taskId"],
            where: { taskId: { in: taskIds } },
            _count: { _all: true },
          }),
        ])
      : [[], []];
  const loggedMap = new Map(
    timeSums.map((r) => [r.taskId, Math.round((r._sum.hours ?? 0) * 10) / 10])
  );
  const gitCountMap = new Map(gitCounts.map((r) => [r.taskId, r._count._all]));

  const normalized = tasks
    .filter((t) => canAccessProject(actor, t.projectId))
    .map((t) => {
      const doneSubs = t.subtasks.filter((s) => s.status.category === "DONE").length;
      const totalSubs = t.subtasks.length;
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
        loggedHours: loggedMap.get(t.id) ?? 0,
        isBlocked: t.isBlocked,
        blockReason: t.blockReason,
        isOverdue: Boolean(t.dueDate && startOfUtcDay(t.dueDate).getTime() < today.getTime()),
        subtaskCount: totalSubs,
        subtaskDoneCount: doneSubs,
        gitEventCount: gitCountMap.get(t.id) ?? 0,
        progressPercent: totalSubs > 0 ? Math.round((doneSubs / totalSubs) * 100) : 0,
      };
    });

  const blocked = normalized.filter((t) => t.isBlocked);
  const overdue = normalized.filter((t) => t.isOverdue);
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
    if (
      !Number.isFinite(options.days) ||
      !Number.isInteger(options.days) ||
      options.days < 7 ||
      options.days > 60
    ) {
      throw new AppError("days 参数必须为 7~60 之间的整数。", 400, "INVALID_DAYS");
    }
    span = options.days;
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
        avatarUrl: true,
        role: true,
        dailyCapacityHours: true,
      },
    }),
    prisma.task.findMany({
      where: {
        projectId: projectIdFilter,
        assigneeId: { not: null },
        status: { category: { not: "DONE" } },
      },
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
