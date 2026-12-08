import {
  assertProjectAccess,
  assertScope,
  canAccessProject,
} from "@/server/auth/permissions";
import { ActorContext, AppError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { addDays, parseDateInput, startOfUtcDay } from "@/shared/utils";

export interface TimeReportSummary {
  totalEstimatedHours: number;
  totalLoggedHours: number;
  varianceHours: number;
  variancePercent: number | null;
  overBudgetTaskCount: number;
  completedLeafCount: number;
  totalLeafCount: number;
  logCount: number;
}

export interface ModuleTimeRow {
  moduleId: string;
  moduleName: string;
  projectKey: string;
  color: string;
  estimatedHours: number;
  loggedHours: number;
  varianceHours: number;
  variancePercent: number | null;
  leafTaskCount: number;
  completedTaskCount: number;
  overBudgetCount: number;
}

export interface MemberTimeRow {
  userId: string;
  name: string;
  title: string;
  avatarColor: string;
  avatarUrl?: string | null;
  estimatedHours: number;
  loggedHours: number;
  varianceHours: number;
  variancePercent: number | null;
  taskCount: number;
  overBudgetCount: number;
}

export interface TaskTimeRow {
  taskId: string;
  key: string;
  title: string;
  projectId: string;
  projectKey: string;
  moduleName: string;
  assigneeName: string;
  assigneeColor: string;
  statusName: string;
  statusColor: string;
  statusCategory: string;
  isLeaf: boolean;
  estimatedHours: number;
  loggedHours: number;
  varianceHours: number;
  variancePercent: number | null;
  isOverBudget: boolean;
}

export interface TimeReportData {
  scopeLabel: string;
  projectKey: string | null;
  startDate: string | null;
  endDate: string | null;
  generatedAt: string;
  summary: TimeReportSummary;
  byModule: ModuleTimeRow[];
  byMember: MemberTimeRow[];
  tasks: TaskTimeRow[];
}

export interface ReportTaskInput {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectKey: string;
  moduleId: string | null;
  parentId: string | null;
  hasSubtasks?: boolean;
  startDate?: Date | null;
  dueDate?: Date | null;
  assigneeId: string | null;
  estimatedHours: number;
  status: { name: string; color: string; category: string };
  timeLogs: { hours: number; userId: string }[];
}

export interface ReportModuleInput {
  id: string;
  projectId: string;
  projectKey: string;
  name: string;
  color: string;
}

export interface ReportUserInput {
  id: string;
  name: string;
  title: string;
  avatarColor: string;
  avatarUrl?: string | null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function calcVariancePercent(estimated: number, logged: number): number | null {
  if (estimated <= 0) return null;
  return Math.round(((logged - estimated) / estimated) * 100);
}

export function taskMatchesDateRange(
  task: {
    startDate?: Date | null;
    dueDate?: Date | null;
    timeLogs: { hours: number; userId: string }[];
  },
  rangeStart: Date | null,
  rangeEnd: Date | null
): boolean {
  if (!rangeStart && !rangeEnd) return true;
  if (task.timeLogs.length > 0) return true;

  const s = task.startDate ? startOfUtcDay(task.startDate) : task.dueDate ? startOfUtcDay(task.dueDate) : null;
  const e = task.dueDate ? startOfUtcDay(task.dueDate) : s;
  if (!s || !e) return false;

  if (rangeStart && e.getTime() < rangeStart.getTime()) return false;
  if (rangeEnd && s.getTime() > rangeEnd.getTime()) return false;
  return true;
}

/**
 * Pure analytics aggregator for time retrospective reports.
 * Avoids parent/subtask double counting by attributing estimated hours strictly to leaf tasks,
 * while crediting 100% of logged time entries (so no actual hours are ever lost).
 * When a date range is provided, filters tasks to those overlapping the range or containing logs in range.
 */
export function buildTimeReport(params: {
  scopeLabel: string;
  projectKey: string | null;
  startDate?: string | null;
  endDate?: string | null;
  tasks: ReportTaskInput[];
  modules: ReportModuleInput[];
  users: ReportUserInput[];
}): TimeReportData {
  const { scopeLabel, projectKey, modules, users } = params;
  const rangeStart = parseDateInput(params.startDate);
  const rangeEnd = parseDateInput(params.endDate);

  const parentIdsWithChildren = new Set<string>();
  for (const t of params.tasks) {
    if (t.parentId) parentIdsWithChildren.add(t.parentId);
    if (t.hasSubtasks) parentIdsWithChildren.add(t.id);
  }

  const tasks =
    rangeStart || rangeEnd
      ? params.tasks.filter((t) => taskMatchesDateRange(t, rangeStart, rangeEnd))
      : params.tasks;

  const moduleMap = new Map(modules.map((m) => [m.id, m]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  let totalEstimated = 0;
  let totalLogged = 0;
  let overBudgetTaskCount = 0;
  let completedLeafCount = 0;
  let totalLeafCount = 0;
  let logCount = 0;

  const moduleBuckets = new Map<
    string,
    {
      moduleId: string;
      moduleName: string;
      projectKey: string;
      color: string;
      estimated: number;
      logged: number;
      leafTaskCount: number;
      completedTaskCount: number;
      overBudgetCount: number;
    }
  >();

  // Pre-seed modules so even 0-hour modules remain visible in full-cycle mode
  if (!rangeStart && !rangeEnd) {
    for (const m of modules) {
      moduleBuckets.set(m.id, {
        moduleId: m.id,
        moduleName: m.name,
        projectKey: m.projectKey,
        color: m.color,
        estimated: 0,
        logged: 0,
        leafTaskCount: 0,
        completedTaskCount: 0,
        overBudgetCount: 0,
      });
    }
  }

  const memberBuckets = new Map<
    string,
    {
      userId: string;
      name: string;
      title: string;
      avatarColor: string;
      avatarUrl: string | null;
      estimated: number;
      logged: number;
      taskCount: number;
      overBudgetCount: number;
    }
  >();

  const ensureMemberBucket = (userId: string | null) => {
    const key = userId ?? "__unassigned__";
    let bucket = memberBuckets.get(key);
    if (!bucket) {
      const u = userId ? userMap.get(userId) : undefined;
      bucket = {
        userId: key,
        name: u ? u.name : "未指派",
        title: u ? u.title : "待分配成员",
        avatarColor: u ? u.avatarColor : "#94a3b8",
        avatarUrl: u?.avatarUrl ?? null,
        estimated: 0,
        logged: 0,
        taskCount: 0,
        overBudgetCount: 0,
      };
      memberBuckets.set(key, bucket);
    }
    return bucket;
  };

  const taskRows: TaskTimeRow[] = [];

  for (const task of tasks) {
    const isLeaf = !parentIdsWithChildren.has(task.id);
    const est = isLeaf ? Math.max(0, task.estimatedHours ?? 0) : 0;
    const taskLogged = task.timeLogs.reduce((sum, l) => sum + l.hours, 0);
    logCount += task.timeLogs.length;

    if (isLeaf) {
      totalLeafCount += 1;
      if (task.status.category === "DONE") completedLeafCount += 1;
    }

    totalEstimated += est;
    totalLogged += taskLogged;

    const isOverBudget = est > 0 && taskLogged > est;
    if (isOverBudget) overBudgetTaskCount += 1;

    // Module aggregation
    const modKey = task.moduleId ?? `__unassigned_${task.projectId}`;
    let modBucket = moduleBuckets.get(modKey);
    if (!modBucket) {
      const mod = task.moduleId ? moduleMap.get(task.moduleId) : undefined;
      modBucket = {
        moduleId: modKey,
        moduleName: mod ? mod.name : "未分配模块",
        projectKey: mod ? mod.projectKey : task.projectKey,
        color: mod ? mod.color : "#94a3b8",
        estimated: 0,
        logged: 0,
        leafTaskCount: 0,
        completedTaskCount: 0,
        overBudgetCount: 0,
      };
      moduleBuckets.set(modKey, modBucket);
    }
    modBucket.estimated += est;
    modBucket.logged += taskLogged;
    if (isLeaf) {
      modBucket.leafTaskCount += 1;
      if (task.status.category === "DONE") modBucket.completedTaskCount += 1;
    }
    if (isOverBudget) modBucket.overBudgetCount += 1;

    // Member aggregation: estimated -> task assignee (leaf tasks), logged -> actual logger
    if (isLeaf) {
      const assigneeBucket = ensureMemberBucket(task.assigneeId);
      assigneeBucket.estimated += est;
      assigneeBucket.taskCount += 1;
      if (isOverBudget) assigneeBucket.overBudgetCount += 1;
    }
    for (const log of task.timeLogs) {
      const loggerBucket = ensureMemberBucket(log.userId);
      loggerBucket.logged += log.hours;
    }

    // Include all leaf tasks, plus any parent task that has direct time logs
    if (isLeaf || taskLogged > 0) {
      const mod = task.moduleId ? moduleMap.get(task.moduleId) : undefined;
      const assignee = task.assigneeId ? userMap.get(task.assigneeId) : undefined;
      const roundedEst = round1(est);
      const roundedLogged = round1(taskLogged);
      const variance = round1(roundedLogged - roundedEst);
      taskRows.push({
        taskId: task.id,
        key: task.key,
        title: task.title,
        projectId: task.projectId,
        projectKey: task.projectKey,
        moduleName: mod ? mod.name : "未分配模块",
        assigneeName: assignee ? assignee.name : "未指派",
        assigneeColor: assignee ? assignee.avatarColor : "#94a3b8",
        statusName: task.status.name,
        statusColor: task.status.color,
        statusCategory: task.status.category,
        isLeaf,
        estimatedHours: roundedEst,
        loggedHours: roundedLogged,
        varianceHours: variance,
        variancePercent: calcVariancePercent(roundedEst, roundedLogged),
        isOverBudget,
      });
    }
  }

  const byModule: ModuleTimeRow[] = Array.from(moduleBuckets.values())
    .filter((m) => m.leafTaskCount > 0 || m.logged > 0 || !m.moduleId.startsWith("__unassigned_"))
    .map((m) => {
      const estimatedHours = round1(m.estimated);
      const loggedHours = round1(m.logged);
      return {
        moduleId: m.moduleId,
        moduleName: m.moduleName,
        projectKey: m.projectKey,
        color: m.color,
        estimatedHours,
        loggedHours,
        varianceHours: round1(loggedHours - estimatedHours),
        variancePercent: calcVariancePercent(estimatedHours, loggedHours),
        leafTaskCount: m.leafTaskCount,
        completedTaskCount: m.completedTaskCount,
        overBudgetCount: m.overBudgetCount,
      };
    })
    .sort((a, b) => b.varianceHours - a.varianceHours || b.loggedHours - a.loggedHours);

  const byMember: MemberTimeRow[] = Array.from(memberBuckets.values())
    .filter((u) => u.taskCount > 0 || u.logged > 0 || u.estimated > 0)
    .map((u) => {
      const estimatedHours = round1(u.estimated);
      const loggedHours = round1(u.logged);
      return {
        userId: u.userId,
        name: u.name,
        title: u.title,
        avatarColor: u.avatarColor,
        avatarUrl: u.avatarUrl,
        estimatedHours,
        loggedHours,
        varianceHours: round1(loggedHours - estimatedHours),
        variancePercent: calcVariancePercent(estimatedHours, loggedHours),
        taskCount: u.taskCount,
        overBudgetCount: u.overBudgetCount,
      };
    })
    .sort((a, b) => b.loggedHours - a.loggedHours || b.estimatedHours - a.estimatedHours);

  taskRows.sort(
    (a, b) =>
      Number(b.isOverBudget) - Number(a.isOverBudget) ||
      b.varianceHours - a.varianceHours ||
      b.loggedHours - a.loggedHours ||
      b.estimatedHours - a.estimatedHours
  );

  const summaryEstimated = round1(totalEstimated);
  const summaryLogged = round1(totalLogged);

  return {
    scopeLabel,
    projectKey,
    startDate: params.startDate ?? null,
    endDate: params.endDate ?? null,
    generatedAt: new Date().toISOString(),
    summary: {
      totalEstimatedHours: summaryEstimated,
      totalLoggedHours: summaryLogged,
      varianceHours: round1(summaryLogged - summaryEstimated),
      variancePercent: calcVariancePercent(summaryEstimated, summaryLogged),
      overBudgetTaskCount,
      completedLeafCount,
      totalLeafCount,
      logCount,
    },
    byModule,
    byMember,
    tasks: taskRows,
  };
}

/**
 * Escapes a CSV cell and neutralizes spreadsheet formula injection (=, +, -, @, tab, CR)
 * on text cells while keeping numeric values pure.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  let s = String(value);
  // Neutralize formula triggers even when preceded by spaces, tabs, CR, or LF
  if (/^[\t\r\n]/.test(s) || /^[=+\-@]/.test(s.trimStart())) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generates an Excel-ready UTF-8 BOM CSV export of the time retrospective report.
 */
export function formatTimeReportCsv(report: TimeReportData): string {
  const headers = [
    "项目",
    "任务编号",
    "任务标题",
    "所属模块",
    "负责人",
    "当前状态",
    "预估工时(h)",
    "实际工时(h)",
    "工时偏差(h)",
    "偏差率(%)",
    "是否超支",
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(",")];

  for (const row of report.tasks) {
    lines.push(
      [
        row.projectKey,
        row.key,
        row.title,
        row.moduleName,
        row.assigneeName,
        row.statusName,
        row.estimatedHours,
        row.loggedHours,
        row.varianceHours,
        row.variancePercent === null ? "" : row.variancePercent,
        row.isOverBudget ? "超支" : "正常",
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  lines.push(
    [
      report.projectKey ?? "ALL",
      "SUMMARY",
      `合计（${report.scopeLabel}）`,
      "",
      "",
      `完成 ${report.summary.completedLeafCount}/${report.summary.totalLeafCount}`,
      report.summary.totalEstimatedHours,
      report.summary.totalLoggedHours,
      report.summary.varianceHours,
      report.summary.variancePercent === null ? "" : report.summary.variancePercent,
      `超支 ${report.summary.overBudgetTaskCount} 项`,
    ]
      .map(escapeCsvCell)
      .join(",")
  );

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export async function getTimeReport(
  actor: ActorContext,
  options: {
    projectIdOrKey?: string;
    scopeAllProjects?: boolean;
    startDate?: string;
    endDate?: string;
  }
): Promise<TimeReportData> {
  assertScope(actor, "read", "查看工时复盘报表");

  if (options.startDate && !parseDateInput(options.startDate)) {
    throw new AppError("开始日期格式无效，请使用 YYYY-MM-DD。", 400, "INVALID_DATE");
  }
  if (options.endDate && !parseDateInput(options.endDate)) {
    throw new AppError("结束日期格式无效，请使用 YYYY-MM-DD。", 400, "INVALID_DATE");
  }

  const startParsed = parseDateInput(options.startDate);
  const endParsed = parseDateInput(options.endDate);
  if (startParsed && endParsed && startParsed.getTime() > endParsed.getTime()) {
    throw new AppError("开始日期不能晚于结束日期。", 400, "INVALID_DATE_RANGE");
  }

  let projectIds: string[] = [];
  let scopeLabel = "全部可见项目";
  let projectKey: string | null = null;

  if (!options.scopeAllProjects && options.projectIdOrKey) {
    const project = await prisma.project.findFirst({
      where: {
        OR: [
          { id: options.projectIdOrKey },
          { key: options.projectIdOrKey.toUpperCase() },
        ],
        ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
      },
      select: { id: true, key: true, name: true },
    });
    if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");
    assertProjectAccess(actor, project.id);
    projectIds = [project.id];
    scopeLabel = `${project.key} · ${project.name}`;
    projectKey = project.key;
  } else {
    const allProjects = await prisma.project.findMany({
      where: actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : undefined,
      select: { id: true },
    });
    projectIds = allProjects
      .filter((p) => canAccessProject(actor, p.id))
      .map((p) => p.id);
  }

  const timeLogWhere =
    startParsed || endParsed
      ? {
          loggedDate: {
            ...(startParsed ? { gte: startParsed } : {}),
            ...(endParsed ? { lt: addDays(endParsed, 1) } : {}),
          },
        }
      : undefined;

  const [tasks, modules, users] = await Promise.all([
    projectIds.length > 0
      ? prisma.task.findMany({
          where: { projectId: { in: projectIds } },
          include: {
            project: { select: { key: true } },
            status: { select: { name: true, color: true, category: true } },
            subtasks: { select: { id: true } },
            timeLogs: {
              where: timeLogWhere,
              select: { hours: true, userId: true },
            },
          },
        })
      : Promise.resolve([]),
    projectIds.length > 0
      ? prisma.module.findMany({
          where: { projectId: { in: projectIds } },
          orderBy: { position: "asc" },
          include: { project: { select: { key: true } } },
        })
      : Promise.resolve([]),
    prisma.user.findMany({
      select: { id: true, name: true, title: true, avatarColor: true, avatarUrl: true },
    }),
  ]);

  return buildTimeReport({
    scopeLabel,
    projectKey,
    startDate: options.startDate || null,
    endDate: options.endDate || null,
    tasks: tasks.map((t) => ({
      id: t.id,
      key: t.key,
      title: t.title,
      projectId: t.projectId,
      projectKey: t.project.key,
      moduleId: t.moduleId,
      parentId: t.parentId,
      hasSubtasks: t.subtasks.length > 0,
      startDate: t.startDate,
      dueDate: t.dueDate,
      assigneeId: t.assigneeId,
      estimatedHours: t.estimatedHours,
      status: t.status,
      timeLogs: t.timeLogs,
    })),
    modules: modules.map((m) => ({
      id: m.id,
      projectId: m.projectId,
      projectKey: m.project.key,
      name: m.name,
      color: m.color,
    })),
    users,
  });
}
