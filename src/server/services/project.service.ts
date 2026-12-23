import crypto from "crypto";
import {
  assertProjectAccess,
  assertScope,
  canAccessProject,
} from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { computeHierarchyProgress } from "@/server/domain/algorithms";
import { prisma } from "@/server/prisma";
import { formatIsoDate, parseDateInput, startOfUtcDay } from "@/shared/utils";
import { emitRealtime, recordActivity, writeActivityLog } from "./activity.service";
import { deleteGiteeRepoWebhook, getActiveGiteeTokenOrThrow } from "./gitee.service";
import { deleteGitHubRepoWebhook, getActiveGitHubTokenOrThrow } from "./github-oauth.service";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;

function normalizeHexColor(input: string | undefined, fallback: string): string {
  if (!input) return fallback;
  const trimmed = input.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new AppError("颜色格式无效，请使用 6 位十六进制颜色值（如 #6366f1）。", 400, "INVALID_COLOR");
  }
  return trimmed.toLowerCase();
}

async function assertProjectExists(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, key: true },
  });
  if (!project) {
    throw new AppError("目标项目不存在。", 404, "PROJECT_NOT_FOUND");
  }
  return project;
}

const DEFAULT_PROJECT_STATUSES = [
  { name: "待规划", category: "BACKLOG", color: "#64748b", position: 0, isDefault: false },
  { name: "待开始", category: "TODO", color: "#3b82f6", position: 1, isDefault: true },
  { name: "开发中", category: "IN_PROGRESS", color: "#f59e0b", position: 2, isDefault: false },
  { name: "联调/评审", category: "REVIEW", color: "#8b5cf6", position: 3, isDefault: false },
  { name: "测试中", category: "REVIEW", color: "#06b6d4", position: 4, isDefault: false },
  { name: "已完成", category: "DONE", color: "#10b981", position: 5, isDefault: false },
];

/**
 * Lightweight project ID/Key resolution respecting `allowedProjectIds` inside the SQL predicate
 * so restricted tokens cannot distinguish unauthorized keys from non-existent keys (uniform 404).
 */
export async function resolveProjectId(
  actor: ActorContext,
  projectIdOrKey: string
): Promise<{ id: string; key: string; name: string }> {
  assertScope(actor, "read", "查询项目");

  const project = await prisma.project.findFirst({
    where: {
      OR: [{ id: projectIdOrKey }, { key: projectIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true, key: true, name: true },
  });

  if (!project) {
    throw new AppError(`未找到目标项目或无权访问（${projectIdOrKey}）。`, 404, "PROJECT_NOT_FOUND");
  }
  assertProjectAccess(actor, project.id);
  return project;
}

export async function listProjects(actor: ActorContext) {
  assertScope(actor, "read", "查看项目列表");

  const projects = await prisma.project.findMany({
    where: actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : undefined,
    orderBy: { createdAt: "asc" },
    include: {
      milestones: { select: { id: true } },
      modules: { select: { id: true, milestoneId: true } },
      tasks: {
        select: {
          id: true,
          moduleId: true,
          parentId: true,
          isBlocked: true,
          dueDate: true,
          status: { select: { category: true } },
        },
      },
    },
  });

  const today = startOfUtcDay(new Date());

  return projects
    .filter((p) => canAccessProject(actor, p.id))
    .map((p) => {
      const progress = computeHierarchyProgress(
        p.tasks.map((t) => ({
          id: t.id,
          moduleId: t.moduleId,
          parentId: t.parentId,
          statusCategory: t.status.category,
        })),
        p.modules,
        p.milestones
      );

      const blockedCount = p.tasks.filter(
        (t) => t.isBlocked && t.status.category !== "DONE"
      ).length;
      const overdueCount = p.tasks.filter(
        (t) =>
          t.status.category !== "DONE" &&
          t.dueDate &&
          startOfUtcDay(t.dueDate).getTime() < today.getTime()
      ).length;

      return {
        id: p.id,
        key: p.key,
        name: p.name,
        description: p.description,
        color: p.color,
        startDate: formatIsoDate(p.startDate),
        targetDate: formatIsoDate(p.targetDate),
        progress: progress.project,
        milestoneCount: p.milestones.length,
        moduleCount: p.modules.length,
        blockedCount,
        overdueCount,
      };
    });
}

export async function getProjectWorkspace(actor: ActorContext, projectIdOrKey: string) {
  assertScope(actor, "read", "查看项目详情");

  const project = await prisma.project.findFirst({
    where: {
      OR: [{ id: projectIdOrKey }, { key: projectIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    include: {
      statuses: { orderBy: { position: "asc" } },
      milestones: { orderBy: { position: "asc" } },
      modules: { orderBy: { position: "asc" } },
      tasks: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          status: true,
          assignee: {
            select: {
              id: true,
              name: true,
              email: true,
              title: true,
              avatarColor: true,
              avatarUrl: true,
              role: true,
              dailyCapacityHours: true,
            },
          },
          creator: {
            select: { id: true, name: true, avatarColor: true, avatarUrl: true },
          },
          predecessors: {
            select: { id: true, predecessorId: true, successorId: true, type: true },
          },
          successors: {
            select: { id: true, predecessorId: true, successorId: true, type: true },
          },
        },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 25,
        include: {
          actorUser: {
            select: { id: true, name: true, avatarColor: true, avatarUrl: true, role: true },
          },
          task: { select: { id: true, key: true, title: true } },
        },
      },
    },
  });

  if (!project) {
    throw new AppError(`未找到目标项目或无权访问（${projectIdOrKey}）。`, 404, "PROJECT_NOT_FOUND");
  }
  assertProjectAccess(actor, project.id);

  // Aggregate TimeLog hours & TaskGitLink counts in PostgreSQL via groupBy
  const taskIds = project.tasks.map((t) => t.id);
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
  const loggedHoursByTaskId = new Map<string, number>();
  for (const row of timeSums) {
    loggedHoursByTaskId.set(row.taskId, Math.round((row._sum.hours ?? 0) * 10) / 10);
  }
  const gitEventCountByTaskId = new Map<string, number>();
  for (const row of gitCounts) {
    gitEventCountByTaskId.set(row.taskId, row._count._all);
  }

  const progress = computeHierarchyProgress(
    project.tasks.map((t) => ({
      id: t.id,
      moduleId: t.moduleId,
      parentId: t.parentId,
      statusCategory: t.status.category,
    })),
    project.modules.map((m) => ({ id: m.id, milestoneId: m.milestoneId })),
    project.milestones.map((ms) => ({ id: ms.id }))
  );

  const today = startOfUtcDay(new Date());
  const subtaskIdsByParent = new Map<string, string[]>();
  for (const t of project.tasks) {
    if (t.parentId) {
      const list = subtaskIdsByParent.get(t.parentId) ?? [];
      list.push(t.id);
      subtaskIdsByParent.set(t.parentId, list);
    }
  }

  const dependencies = project.tasks.flatMap((t) =>
    t.successors.map((d) => ({
      id: d.id,
      predecessorId: d.predecessorId,
      successorId: d.successorId,
      type: d.type,
    }))
  );

  const tasks = project.tasks.map((t) => {
    const loggedHours = loggedHoursByTaskId.get(t.id) ?? 0;
    const isOverdue = Boolean(
      t.status.category !== "DONE" &&
        t.dueDate &&
        startOfUtcDay(t.dueDate).getTime() < today.getTime()
    );
    const subtaskIds = subtaskIdsByParent.get(t.id) ?? [];

    return {
      id: t.id,
      key: t.key,
      projectId: t.projectId,
      moduleId: t.moduleId,
      parentId: t.parentId,
      statusId: t.statusId,
      status: t.status,
      assigneeId: t.assigneeId,
      assignee: t.assignee,
      creatorId: t.creatorId,
      creator: t.creator,
      title: t.title,
      description: t.description,
      priority: t.priority,
      roleTag: t.roleTag,
      startDate: formatIsoDate(t.startDate) || null,
      dueDate: formatIsoDate(t.dueDate) || null,
      estimatedHours: t.estimatedHours,
      loggedHours,
      isBlocked: t.isBlocked,
      blockReason: t.blockReason,
      isOverdue,
      sortOrder: t.sortOrder,
      subtaskCount: subtaskIds.length,
      gitEventCount: gitEventCountByTaskId.get(t.id) ?? 0,
      progress: progress.tasks[t.id] ?? { completed: 0, total: 1, percent: 0 },
      predecessorIds: t.predecessors.map((p) => p.predecessorId),
      successorIds: t.successors.map((s) => s.successorId),
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  });

  const milestones = project.milestones.map((ms) => ({
    id: ms.id,
    projectId: ms.projectId,
    name: ms.name,
    description: ms.description,
    startDate: formatIsoDate(ms.startDate) || null,
    dueDate: formatIsoDate(ms.dueDate) || null,
    position: ms.position,
    progress: progress.milestones[ms.id] ?? { completed: 0, total: 0, percent: 0 },
  }));

  const modules = project.modules.map((m) => ({
    id: m.id,
    projectId: m.projectId,
    milestoneId: m.milestoneId,
    name: m.name,
    description: m.description,
    color: m.color,
    position: m.position,
    progress: progress.modules[m.id] ?? { completed: 0, total: 0, percent: 0 },
  }));

  const blockedTasks = tasks.filter((t) => t.isBlocked && t.status.category !== "DONE");
  const overdueTasks = tasks.filter((t) => t.isOverdue);
  const dueSoonTasks = tasks.filter((t) => {
    if (t.status.category === "DONE" || !t.dueDate || t.isOverdue) return false;
    const diff = (startOfUtcDay(t.dueDate).getTime() - today.getTime()) / (24 * 60 * 60 * 1000);
    return diff >= 0 && diff <= 4;
  });

  const uniqueRiskIds = new Set([...blockedTasks.map((t) => t.id), ...overdueTasks.map((t) => t.id)]);

  return {
    project: {
      id: project.id,
      key: project.key,
      name: project.name,
      description: project.description,
      color: project.color,
      startDate: formatIsoDate(project.startDate) || null,
      targetDate: formatIsoDate(project.targetDate) || null,
      progress: progress.project,
    },
    statuses: project.statuses,
    milestones,
    modules,
    tasks,
    dependencies,
    risks: {
      blockedCount: blockedTasks.length,
      overdueCount: overdueTasks.length,
      dueSoonCount: dueSoonTasks.length,
      uniqueAlertCount: uniqueRiskIds.size,
      blockedTasks,
      overdueTasks,
      dueSoonTasks,
    },
    activities: project.activities.map((a) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      actorType: a.actorType as "HUMAN" | "AGENT",
      mcpTokenName: a.mcpTokenName,
      actorUser: a.actorUser,
      task: a.task,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export async function createProject(
  actor: ActorContext,
  input: {
    key: string;
    name: string;
    description?: string;
    color?: string;
    startDate?: string | null;
    targetDate?: string | null;
  }
) {
  assertScope(actor, "admin", "创建项目");
  if (actor.allowedProjectIds !== null) {
    throw new PermissionError(
      "限定了项目白名单的令牌无法创建新项目。",
      403,
      "PROJECT_SCOPE_DENIED"
    );
  }

  const key = input.key.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!PROJECT_KEY_RE.test(key)) {
    throw new AppError("项目标识 Key 需以大写字母开头，共 2~10 位大写字母或数字（如 CORE）。", 400);
  }
  const name = input.name.trim();
  if (!name || name.length > 100) throw new AppError("项目名称不能为空且不超过 100 字符。", 400);

  const color = normalizeHexColor(input.color, "#6366f1");
  const startDate = parseDateInput(input.startDate);
  const targetDate = parseDateInput(input.targetDate);
  if (input.startDate && !startDate) throw new AppError("项目开始日期格式无效。", 400);
  if (input.targetDate && !targetDate) throw new AppError("项目目标日期格式无效。", 400);
  if (startDate && targetDate && targetDate.getTime() < startDate.getTime()) {
    throw new AppError("项目目标日期不能早于开始日期。", 400);
  }

  const existing = await prisma.project.findUnique({ where: { key } });
  if (existing) {
    throw new AppError(`项目标识 ${key} 已存在，请换一个标识。`, 409, "CONFLICT");
  }

  const created = await prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        key,
        name,
        description: (input.description?.trim() ?? "").slice(0, 2000),
        color,
        startDate,
        targetDate,
      },
    });

    const createdStatuses = await Promise.all(
      DEFAULT_PROJECT_STATUSES.map((s) =>
        tx.workflowStatus.create({
          data: { ...s, projectId: project.id },
        })
      )
    );
    createdStatuses.sort((a, b) => a.position - b.position);

    // Pre-initialize GitWebhookConfig on project creation so GET/Webhook never need to write on read
    await tx.gitWebhookConfig.create({
      data: {
        projectId: project.id,
        enabled: true,
        webhookSecret: `orb_wh_${crypto.randomBytes(16).toString("hex")}`,
      },
    });

    await writeActivityLog(tx, actor, {
      projectId: project.id,
      action: "PROJECT_CREATED",
      summary: `创建了项目「${project.name} (${project.key})」`,
    });

    return project;
  });

  emitRealtime(actor, {
    projectId: created.id,
    summary: `创建了项目「${created.name} (${created.key})」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return created;
}

export async function updateProject(
  actor: ActorContext,
  projectIdOrKey: string,
  input: {
    name?: string;
    description?: string;
    color?: string;
    startDate?: string | null;
    targetDate?: string | null;
  }
) {
  assertScope(actor, "admin", "修改项目设置");
  const resolved = await resolveProjectId(actor, projectIdOrKey);

  const existing = await prisma.project.findUnique({
    where: { id: resolved.id },
  });
  if (!existing) {
    throw new AppError("目标项目不存在。", 404, "PROJECT_NOT_FOUND");
  }

  let nextName = existing.name;
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed || trimmed.length > 100) {
      throw new AppError("项目名称不能为空且不超过 100 字符。", 400, "INVALID_PROJECT_NAME");
    }
    nextName = trimmed;
  }

  const nextDescription =
    input.description !== undefined
      ? input.description.trim().slice(0, 2000)
      : existing.description;

  const nextColor =
    input.color !== undefined
      ? normalizeHexColor(input.color, existing.color)
      : existing.color;

  let nextStartDate = existing.startDate;
  if (input.startDate !== undefined) {
    if (input.startDate === null || input.startDate === "") {
      nextStartDate = null;
    } else {
      const parsed = parseDateInput(input.startDate);
      if (!parsed) throw new AppError("项目开始日期格式无效（应为 YYYY-MM-DD）。", 400);
      nextStartDate = parsed;
    }
  }

  let nextTargetDate = existing.targetDate;
  if (input.targetDate !== undefined) {
    if (input.targetDate === null || input.targetDate === "") {
      nextTargetDate = null;
    } else {
      const parsed = parseDateInput(input.targetDate);
      if (!parsed) throw new AppError("项目目标日期格式无效（应为 YYYY-MM-DD）。", 400);
      nextTargetDate = parsed;
    }
  }

  if (nextStartDate && nextTargetDate && nextTargetDate.getTime() < nextStartDate.getTime()) {
    throw new AppError("项目目标日期不能早于开始日期。", 400, "INVALID_DATE_RANGE");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.project.update({
      where: { id: existing.id },
      data: {
        name: nextName,
        description: nextDescription,
        color: nextColor,
        startDate: nextStartDate,
        targetDate: nextTargetDate,
      },
    });

    await writeActivityLog(tx, actor, {
      projectId: row.id,
      action: "PROJECT_UPDATED",
      summary: `更新了项目「${row.name} (${row.key})」的基本设置`,
    });

    return row;
  });

  emitRealtime(actor, {
    projectId: updated.id,
    summary: `更新了项目「${updated.name} (${updated.key})」的基本设置`,
    realtimeType: "PROJECT_UPDATED",
  });

  return {
    id: updated.id,
    key: updated.key,
    name: updated.name,
    description: updated.description,
    color: updated.color,
    startDate: formatIsoDate(updated.startDate) || null,
    targetDate: formatIsoDate(updated.targetDate) || null,
  };
}

/**
 * Permanently deletes a project and all its tasks, milestones, modules, statuses, and Git events.
 * Anti-misdeletion safeguards:
 * 1. Strictly Web-UI HUMAN ADMIN only (MCP / Agent tokens are unconditionally blocked).
 * 2. Requires both exact case-sensitive `confirmKey === project.key` and `confirmPhrase === "DELETE <KEY>"`.
 * 3. Best-effort removes managed remote GitHub / Gitee Webhooks before deleting database rows.
 * 4. Atomically deletes tasks before project cascade, prunes deleted projectId from restricted MCP tokens
 *    without ever widening scope to null, and records a permanent workspace-level audit log.
 */
export async function deleteProject(
  actor: ActorContext,
  projectIdOrKey: string,
  input: {
    confirmKey: string;
    confirmPhrase: string;
  }
): Promise<{
  deleted: boolean;
  projectId: string;
  projectKey: string;
  projectName: string;
  deletedTaskCount: number;
  remoteWebhooksRemoved: number;
  webhookWarnings: string[];
}> {
  assertScope(actor, "admin", "删除项目");
  if (actor.role !== "ADMIN" || actor.actorType !== "HUMAN") {
    throw new PermissionError(
      "为防止误删整库业务数据，永久删除项目仅支持系统管理员在网页端人工二次确认执行。",
      403,
      "HUMAN_ONLY_OPERATION"
    );
  }
  if (actor.allowedProjectIds !== null) {
    throw new PermissionError(
      "受限项目范围的上下文无权执行删除项目操作。",
      403,
      "PROJECT_SCOPE_DENIED"
    );
  }

  const project = await resolveProjectId(actor, projectIdOrKey);
  const expectedPhrase = `DELETE ${project.key}`;
  if (
    input.confirmKey.trim() !== project.key ||
    input.confirmPhrase.trim() !== expectedPhrase
  ) {
    throw new AppError(
      `删除确认校验未通过：请准确输入「${expectedPhrase}」以确认永久删除项目 ${project.name}。`,
      400,
      "PROJECT_DELETE_CONFIRMATION_MISMATCH"
    );
  }

  // Best-effort cleanup of managed remote GitHub / Gitee webhooks prior to local cascade
  const boundRepos = await prisma.projectGitHubRepo.findMany({
    where: { projectId: project.id, remoteWebhookId: { not: null } },
  });
  let remoteWebhooksRemoved = 0;
  const webhookWarnings: string[] = [];

  if (boundRepos.length > 0) {
    let ghToken: string | null = null;
    let giteeToken: string | null = null;
    if (boundRepos.some((r) => r.provider !== "GITEE")) {
      try {
        ghToken = (await getActiveGitHubTokenOrThrow()).token;
      } catch {
        ghToken = null;
      }
    }
    if (boundRepos.some((r) => r.provider === "GITEE")) {
      try {
        giteeToken = (await getActiveGiteeTokenOrThrow()).token;
      } catch {
        giteeToken = null;
      }
    }

    for (const repo of boundRepos) {
      if (!repo.remoteWebhookId) continue;
      const isGitee = repo.provider === "GITEE";
      const platformLabel = isGitee ? "Gitee" : "GitHub";
      const token = isGitee ? giteeToken : ghToken;
      if (!token) {
        webhookWarnings.push(
          `未连接 ${platformLabel} 令牌，未能自动移除仓库 ${repo.repoFullName} 上的远端 Webhook`
        );
        continue;
      }
      try {
        if (isGitee) {
          await deleteGiteeRepoWebhook(token, repo.repoFullName, repo.remoteWebhookId);
        } else {
          await deleteGitHubRepoWebhook(token, repo.repoFullName, repo.remoteWebhookId);
        }
        remoteWebhooksRemoved += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "远端接口异常";
        webhookWarnings.push(`清理 ${platformLabel} 仓库 ${repo.repoFullName} Webhook 未成功：${msg}`);
      }
    }
  }

  const deletedTaskCount = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${project.id} FOR UPDATE`;

    const taskCount = await tx.task.count({ where: { projectId: project.id } });

    // Delete tasks first because Task.statusId -> WorkflowStatus uses ON DELETE NO ACTION
    await tx.task.deleteMany({ where: { projectId: project.id } });
    await tx.project.delete({ where: { id: project.id } });

    // Prune deleted project ID from any project-scoped MCP tokens (never widen [] to null!)
    const scopedTokens = await tx.mcpToken.findMany({
      where: { allowedProjectIdsJson: { not: null } },
      select: { id: true, allowedProjectIdsJson: true },
    });
    for (const tok of scopedTokens) {
      if (!tok.allowedProjectIdsJson) continue;
      try {
        const parsed: unknown = JSON.parse(tok.allowedProjectIdsJson);
        if (Array.isArray(parsed) && parsed.includes(project.id)) {
          const nextIds = parsed.filter((id): id is string => typeof id === "string" && id !== project.id);
          await tx.mcpToken.update({
            where: { id: tok.id },
            data: { allowedProjectIdsJson: JSON.stringify(nextIds) },
          });
        }
      } catch {
        // ignore malformed legacy JSON
      }
    }

    // Record workspace-level (projectId = null) audit log so project deletion is permanently traceable
    await tx.activityLog.create({
      data: {
        projectId: null,
        taskId: null,
        actorUserId: actor.userId,
        actorType: "HUMAN",
        action: "PROJECT_DELETED",
        summary: `${actor.name} 永久删除了项目「${project.name} (${project.key})」（共清理 ${taskCount} 条任务）`,
      },
    });

    return taskCount;
  });

  emitRealtime(actor, {
    summary: `${actor.name} 删除了项目「${project.name} (${project.key})」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return {
    deleted: true,
    projectId: project.id,
    projectKey: project.key,
    projectName: project.name,
    deletedTaskCount,
    remoteWebhooksRemoved,
    webhookWarnings,
  };
}

export async function createMilestone(
  actor: ActorContext,
  projectId: string,
  input: { name: string; description?: string; startDate?: string | null; dueDate?: string | null }
) {
  assertScope(actor, "admin", "创建里程碑");
  assertProjectAccess(actor, projectId);
  await assertProjectExists(projectId);

  const name = input.name.trim();
  if (!name || name.length > 100) throw new AppError("里程碑名称不能为空且不超过 100 字符。", 400);

  const startDate = parseDateInput(input.startDate);
  const dueDate = parseDateInput(input.dueDate);
  if (input.startDate && !startDate) throw new AppError("开始日期格式无效。", 400);
  if (input.dueDate && !dueDate) throw new AppError("截止日期格式无效。", 400);
  if (startDate && dueDate && dueDate.getTime() < startDate.getTime()) {
    throw new AppError("里程碑截止日期不能早于开始日期。", 400);
  }

  const maxPos = await prisma.milestone.aggregate({
    where: { projectId },
    _max: { position: true },
  });
  const milestone = await prisma.milestone.create({
    data: {
      projectId,
      name,
      description: (input.description?.trim() ?? "").slice(0, 2000),
      startDate,
      dueDate,
      position: (maxPos._max.position ?? -1) + 1,
    },
  });

  await recordActivity(prisma, actor, {
    projectId,
    action: "MILESTONE_CREATED",
    summary: `新建里程碑「${milestone.name}」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return milestone;
}

export async function createModule(
  actor: ActorContext,
  projectId: string,
  input: { name: string; milestoneId?: string | null; description?: string; color?: string }
) {
  assertScope(actor, "admin", "创建功能模块");
  assertProjectAccess(actor, projectId);
  await assertProjectExists(projectId);

  const name = input.name.trim();
  if (!name || name.length > 100) throw new AppError("模块名称不能为空且不超过 100 字符。", 400);
  const color = normalizeHexColor(input.color, "#6366f1");

  if (input.milestoneId) {
    const ms = await prisma.milestone.findFirst({
      where: { id: input.milestoneId, projectId },
      select: { id: true },
    });
    if (!ms) {
      throw new AppError("指定的里程碑不存在或不属于当前项目。", 400, "INVALID_MILESTONE");
    }
  }

  const maxPos = await prisma.module.aggregate({
    where: { projectId },
    _max: { position: true },
  });
  const mod = await prisma.module.create({
    data: {
      projectId,
      milestoneId: input.milestoneId || null,
      name,
      description: (input.description?.trim() ?? "").slice(0, 2000),
      color,
      position: (maxPos._max.position ?? -1) + 1,
    },
  });

  await recordActivity(prisma, actor, {
    projectId,
    action: "MODULE_CREATED",
    summary: `新建功能模块「${mod.name}」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return mod;
}

export async function createWorkflowStatus(
  actor: ActorContext,
  projectId: string,
  input: { name: string; category: string; color?: string }
) {
  assertScope(actor, "admin", "自定义看板状态列");
  assertProjectAccess(actor, projectId);
  await assertProjectExists(projectId);

  const name = input.name.trim();
  if (!name || name.length > 40) throw new AppError("状态名称不能为空且不超过 40 字符。", 400);
  const validCategories = ["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"];
  if (!validCategories.includes(input.category)) {
    throw new AppError("无效的状态类别。", 400);
  }
  const color = normalizeHexColor(input.color, "#6366f1");

  const maxPos = await prisma.workflowStatus.aggregate({
    where: { projectId },
    _max: { position: true },
  });
  const nextPosition = (maxPos._max.position ?? -1) + 1;

  const status = await prisma.workflowStatus.create({
    data: {
      projectId,
      name,
      category: input.category,
      color,
      position: nextPosition,
    },
  });

  await recordActivity(prisma, actor, {
    projectId,
    action: "STATUS_COLUMN_ADDED",
    summary: `新增看板状态列「${status.name}」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return status;
}

export async function updateWorkflowStatus(
  actor: ActorContext,
  projectId: string,
  statusId: string,
  input: { name?: string; color?: string; category?: string; position?: number }
) {
  assertScope(actor, "admin", "修改看板状态列");
  assertProjectAccess(actor, projectId);

  const existing = await prisma.workflowStatus.findFirst({
    where: { id: statusId, projectId },
  });
  if (!existing) throw new AppError("状态列不存在。", 404);

  if (input.name !== undefined && (!input.name.trim() || input.name.trim().length > 40)) {
    throw new AppError("状态名称不能为空且不超过 40 字符。", 400);
  }
  const validCategories = ["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"];
  if (input.category !== undefined && !validCategories.includes(input.category)) {
    throw new AppError("无效的状态类别。", 400);
  }
  if (
    input.position !== undefined &&
    (!Number.isInteger(input.position) || input.position < 0 || input.position > 1000)
  ) {
    throw new AppError("排序序号须为 0 ~ 1000 的非负整数。", 400);
  }
  const color =
    input.color !== undefined ? normalizeHexColor(input.color, existing.color) : existing.color;

  const updated = await prisma.workflowStatus.update({
    where: { id: statusId },
    data: {
      name: input.name !== undefined ? input.name.trim() : existing.name,
      color,
      category: input.category ?? existing.category,
      position: input.position ?? existing.position,
    },
  });

  await recordActivity(prisma, actor, {
    projectId,
    action: "STATUS_COLUMN_UPDATED",
    summary: `更新看板状态列「${updated.name}」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return updated;
}

/**
 * Atomically reorders all workflow statuses in a project inside a single transaction,
 * eliminating duplicate-position corruption from concurrent double-PATCH swaps.
 */
export async function reorderWorkflowStatuses(
  actor: ActorContext,
  projectId: string,
  orderedStatusIds: string[]
) {
  assertScope(actor, "admin", "调整看板状态列顺序");
  assertProjectAccess(actor, projectId);

  const uniqueIds = Array.from(new Set(orderedStatusIds));
  if (uniqueIds.length !== orderedStatusIds.length) {
    throw new AppError("状态列排序列表中包含重复 ID。", 400);
  }

  const statuses = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;

    const existing = await tx.workflowStatus.findMany({
      where: { projectId },
      orderBy: { position: "asc" },
    });
    if (existing.length === 0) throw new AppError("项目不存在或无工作流状态列。", 404);

    const existingIds = new Set(existing.map((s) => s.id));
    if (uniqueIds.length !== existing.length || uniqueIds.some((id) => !existingIds.has(id))) {
      throw new AppError("状态列排序列表必须完整包含当前项目的全部状态列 ID。", 400);
    }

    for (let idx = 0; idx < uniqueIds.length; idx++) {
      await tx.workflowStatus.update({
        where: { id: uniqueIds[idx] },
        data: { position: idx },
      });
    }

    await writeActivityLog(tx, actor, {
      projectId,
      action: "STATUS_COLUMNS_REORDERED",
      summary: "调整了看板工作流状态列顺序",
    });

    return tx.workflowStatus.findMany({
      where: { projectId },
      orderBy: { position: "asc" },
    });
  });

  emitRealtime(actor, {
    projectId,
    summary: "调整了看板工作流状态列顺序",
    realtimeType: "PROJECT_UPDATED",
  });

  return statuses;
}

export async function deleteWorkflowStatus(
  actor: ActorContext,
  projectId: string,
  statusId: string
) {
  assertScope(actor, "admin", "删除看板状态列");
  assertProjectAccess(actor, projectId);

  const deletedName = await prisma.$transaction(async (tx) => {
    // Serialize status deletion against concurrent task creations and status deletions
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;

    const existing = await tx.workflowStatus.findFirst({
      where: { id: statusId, projectId },
    });
    if (!existing) throw new AppError("状态列不存在。", 404);

    const totalStatuses = await tx.workflowStatus.count({ where: { projectId } });
    if (totalStatuses <= 1) {
      throw new AppError(
        "项目至少必须保留 1 个工作流状态列，无法删除最后一个状态。",
        409,
        "LAST_STATUS_REQUIRED"
      );
    }

    const taskCount = await tx.task.count({ where: { statusId } });
    if (taskCount > 0) {
      throw new AppError(
        `该状态列下仍有 ${taskCount} 条任务，请先迁移任务后再删除状态列。`,
        409,
        "STATUS_IN_USE"
      );
    }

    await tx.workflowStatus.delete({ where: { id: statusId } });

    if (existing.isDefault) {
      const nextDefault = await tx.workflowStatus.findFirst({
        where: { projectId },
        orderBy: { position: "asc" },
      });
      if (nextDefault) {
        await tx.workflowStatus.update({
          where: { id: nextDefault.id },
          data: { isDefault: true },
        });
      }
    }

    await writeActivityLog(tx, actor, {
      projectId,
      action: "STATUS_COLUMN_DELETED",
      summary: `删除看板状态列「${existing.name}」`,
    });

    return existing.name;
  });

  emitRealtime(actor, {
    projectId,
    summary: `删除看板状态列「${deletedName}」`,
    realtimeType: "PROJECT_UPDATED",
  });

  return { deleted: true };
}
