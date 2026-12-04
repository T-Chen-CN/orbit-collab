import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "@/lib/auth/permissions";
import { ActorContext, AppError } from "@/lib/auth/types";
import * as projectService from "@/lib/services/project.service";
import * as taskService from "@/lib/services/task.service";
import * as userService from "@/lib/services/user.service";

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(err: unknown) {
  const message =
    err instanceof AppError
      ? `[${err.code}] ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: message,
      },
    ],
  };
}

async function safeTool<T>(fn: () => Promise<T>) {
  try {
    const data = await fn();
    return jsonResult(data);
  } catch (err) {
    return errorResult(err);
  }
}

/**
 * Create a per-request MCP Server bound strictly to the authenticated ActorContext.
 * - Registers tools dynamically according to the token's effective permission scopes.
 * - Every tool calls the exact same unified Domain Services used by the Web UI,
 *   guaranteeing identical RBAC, onlyAssignedToSelf, allowedProjectIds, cascade shift,
 *   activity auditing (actorType = "AGENT"), and real-time SSE broadcasting.
 */
export function createOrbitMcpServer(actor: ActorContext): McpServer {
  const server = new McpServer({
    name: "orbit-collab",
    version: "1.0.0",
  });

  // =========================================================================
  // READ TOOLS (available to VIEWER / MEMBER / ADMIN with "read" scope)
  // =========================================================================

  server.tool(
    "whoami",
    "查看当前 MCP Token 绑定的成员身份、角色、权限范围与受限约束（如仅本人任务、限定项目）。",
    {},
    async () =>
      safeTool(async () => ({
        userId: actor.userId,
        name: actor.name,
        email: actor.email,
        title: actor.title,
        role: actor.role,
        actorType: actor.actorType,
        tokenName: actor.tokenName ?? null,
        scopes: actor.scopes,
        onlyAssignedToSelf: actor.onlyAssignedToSelf,
        allowedProjectIds: actor.allowedProjectIds,
      }))
  );

  server.tool(
    "list_projects",
    "列出当前权限可见的所有研发项目及其总完成率、里程碑数、阻塞与超期任务数。",
    {},
    async () => safeTool(() => projectService.listProjects(actor))
  );

  server.tool(
    "list_team_members",
    "列出研发团队所有成员及其角色与每日标准工时产能（方便分工与指派任务）。",
    {},
    async () => safeTool(() => userService.listTeamUsers(actor))
  );

  server.tool(
    "get_project_overview",
    "获取单个项目的完整大盘概览：总进度、各里程碑与功能模块进度汇总、工作流状态列、风险阻塞摘要及近期动态。",
    {
      project: z.string().describe("项目 ID 或项目标识 Key（例如 CORE）"),
    },
    async ({ project }) =>
      safeTool(async () => {
        const ws = await projectService.getProjectWorkspace(actor, project);
        return {
          project: ws.project,
          statuses: ws.statuses.map((s) => ({
            id: s.id,
            name: s.name,
            category: s.category,
          })),
          milestones: ws.milestones,
          modules: ws.modules,
          riskSummary: {
            blockedCount: ws.risks.blockedCount,
            overdueCount: ws.risks.overdueCount,
            dueSoonCount: ws.risks.dueSoonCount,
          },
          recentActivities: ws.activities.slice(0, 10),
        };
      })
  );

  server.tool(
    "get_my_tasks",
    "一键获取指派给当前 Token 所属成员的任务列表（默认不含已完成任务）。",
    {
      includeDone: z.boolean().optional().describe("是否包含已完成任务，默认 false"),
    },
    async ({ includeDone }) => safeTool(() => taskService.getMyTasks(actor, Boolean(includeDone)))
  );

  server.tool(
    "list_tasks",
    "按项目、模块、负责人、状态或阻塞标记筛选任务列表。",
    {
      project: z.string().optional().describe("项目 ID 或 Key（例如 CORE）"),
      moduleId: z.string().optional().describe("功能模块 ID"),
      assigneeId: z
        .string()
        .optional()
        .describe("负责人用户 ID，传 \"me\" 表示筛选当前 Token 所属成员"),
      statusId: z.string().optional().describe("工作流状态 ID"),
      isBlocked: z.boolean().optional().describe("是否仅查看阻塞任务"),
      search: z.string().optional().describe("按任务编号或标题关键词搜索"),
    },
    async (args) =>
      safeTool(() =>
        taskService.listTasks(actor, {
          projectIdOrKey: args.project,
          moduleId: args.moduleId,
          assigneeId: args.assigneeId,
          statusId: args.statusId,
          isBlocked: args.isBlocked,
          search: args.search,
        })
      )
  );

  server.tool(
    "get_task_detail",
    "查看单个任务的完整详情，包括子任务进度、前后置依赖、工时记录与人机操作审计日志。",
    {
      task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
    },
    async ({ task }) => safeTool(() => taskService.getTaskDetail(actor, task))
  );

  server.tool(
    "get_gantt_schedule",
    "获取项目的甘特图排期数据与任务间前后置依赖关系（FS 依赖链）。",
    {
      project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
    },
    async ({ project }) =>
      safeTool(async () => {
        const ws = await projectService.getProjectWorkspace(actor, project);
        return {
          project: ws.project,
          milestones: ws.milestones,
          modules: ws.modules,
          tasks: ws.tasks.map((t) => ({
            id: t.id,
            key: t.key,
            title: t.title,
            moduleId: t.moduleId,
            parentId: t.parentId,
            statusName: t.status.name,
            statusCategory: t.status.category,
            assigneeName: t.assignee?.name ?? null,
            startDate: t.startDate,
            dueDate: t.dueDate,
            estimatedHours: t.estimatedHours,
            isBlocked: t.isBlocked,
            isOverdue: t.isOverdue,
            predecessorIds: t.predecessorIds,
            successorIds: t.successorIds,
          })),
          dependencies: ws.dependencies,
        };
      })
  );

  server.tool(
    "get_team_workload",
    "查看指定日期范围内团队各成员的任务排期与每日负荷热力状态（空闲/正常/饱和/超载）。",
    {
      project: z.string().optional().describe("可选：按单个项目 ID 或 Key 过滤"),
      startDate: z.string().optional().describe("起始日期 YYYY-MM-DD（默认近 3 天前）"),
      days: z.number().int().min(7).max(60).optional().describe("查看天数，默认 14"),
    },
    async ({ project, startDate, days }) =>
      safeTool(async () => {
        const result = await taskService.getTeamWorkload(actor, {
          projectIdOrKey: project,
          startDate,
          days: days ?? 14,
        });
        return {
          rangeStart: result.rangeStart,
          rangeEnd: result.rangeEnd,
          members: result.rows.map((r) => ({
            userId: r.user.id,
            name: r.user.name,
            title: r.user.title,
            dailyCapacityHours: r.user.dailyCapacityHours,
            activeTaskCount: r.activeTaskCount,
            totalEstimatedHours: r.totalEstimatedHours,
            overloadedDays: r.overloadedDays,
            peakDays: Object.values(r.dailyLoad)
              .filter((c) => c.level === "saturated" || c.level === "overloaded")
              .map((c) => ({ date: c.date, hours: c.hours, level: c.level })),
          })),
        };
      })
  );

  server.tool(
    "list_blockers",
    "列出当前所有已阻塞或已超期的风险任务，便于定位卡点。",
    {
      project: z.string().optional().describe("可选：限定项目 ID 或 Key"),
    },
    async ({ project }) => safeTool(() => taskService.listBlockersAndRisks(actor, project))
  );

  // =========================================================================
  // WRITE TOOLS (exposed only when actor has "write" scope)
  // =========================================================================

  if (hasScope(actor, "write")) {
    server.tool(
      "create_task",
      "在项目中创建新任务或子任务（受当前 Token 的项目白名单和仅本人任务策略约束）。",
      {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
        title: z.string().describe("任务标题"),
        description: z.string().optional().describe("任务详细说明"),
        moduleId: z.string().optional().describe("所属功能模块 ID"),
        parentId: z.string().optional().describe("若创建子任务，传入父任务 ID"),
        assigneeId: z.string().optional().describe("负责人 ID，可传 \"me\" 指派给当前成员"),
        priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
        roleTag: z.string().optional().describe("角色标签，如 后端 / 前端 / 联调 / 测试"),
        startDate: z.string().optional().describe("开始日期 YYYY-MM-DD"),
        dueDate: z.string().optional().describe("截止日期 YYYY-MM-DD"),
        estimatedHours: z.number().positive().max(10000).describe("必填：预估工时（大于 0 的小时数）"),
      },
      async (args) =>
        safeTool(() =>
          taskService.createTask(actor, {
            projectIdOrKey: args.project,
            title: args.title,
            description: args.description,
            moduleId: args.moduleId,
            parentId: args.parentId,
            assigneeId: args.assigneeId,
            priority: args.priority,
            roleTag: args.roleTag,
            startDate: args.startDate,
            dueDate: args.dueDate,
            estimatedHours: args.estimatedHours,
          })
        )
    );

    server.tool(
      "split_subtasks",
      "将一个父任务按研发环节拆分为多条子任务并分配负责人，默认自动串联先后置依赖链。",
      {
        parentTask: z.string().describe("父任务 ID 或编号（例如 CORE-6）"),
        chainDependencies: z
          .boolean()
          .optional()
          .describe("是否自动将子任务按顺序串联 FS 依赖，默认 true"),
        subtasks: z
          .array(
            z.object({
              title: z.string(),
              roleTag: z.string().optional(),
              assigneeId: z.string().optional(),
              startDate: z.string().optional(),
              dueDate: z.string().optional(),
              estimatedHours: z.number().positive().max(10000).describe("必填：预估工时（小时）"),
            })
          )
          .min(1),
      },
      async ({ parentTask, subtasks, chainDependencies }) =>
        safeTool(() =>
          taskService.splitSubtasks(actor, parentTask, subtasks, chainDependencies ?? true)
        )
    );

    server.tool(
      "update_task",
      "更新任务标题、描述、状态、负责人、优先级、预估工时或起止排期。修改排期若影响下游前置依赖，会自动触发甘特级联顺延并返回顺延列表。",
      {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
        title: z.string().optional(),
        description: z.string().optional(),
        statusName: z.string().optional().describe("目标状态名称（如 开发中 / 联调/评审 / 测试中 / 已完成）"),
        statusId: z.string().optional(),
        assigneeId: z.string().nullable().optional().describe("负责人 ID，可传 \"me\" 或 null"),
        priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
        roleTag: z.string().nullable().optional(),
        startDate: z.string().nullable().optional().describe("YYYY-MM-DD"),
        dueDate: z.string().nullable().optional().describe("YYYY-MM-DD"),
        estimatedHours: z.number().positive().max(10000).optional(),
      },
      async ({ task, ...patch }) => safeTool(() => taskService.updateTask(actor, task, patch))
    );

    server.tool(
      "transition_task_status",
      "快捷推进任务工作流状态（如从「开发中」推进到「联调/评审」或「已完成」）。",
      {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
        statusName: z.string().describe("目标状态名称，例如：待开始 / 开发中 / 联调/评审 / 测试中 / 已完成"),
      },
      async ({ task, statusName }) =>
        safeTool(async () => {
          const res = await taskService.updateTask(actor, task, { statusName });
          return {
            key: res.task.key,
            title: res.task.title,
            newStatus: res.task.status.name,
            progress: res.task.progress,
          };
        })
    );

    server.tool(
      "toggle_task_blocker",
      "标记任务为「已阻塞」并填写阻塞原因，或解除阻塞状态（将实时同步到风险阻塞面板）。",
      {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
        isBlocked: z.boolean().describe("true 标记阻塞，false 解除阻塞"),
        blockReason: z.string().optional().describe("阻塞原因说明"),
      },
      async ({ task, isBlocked, blockReason }) =>
        safeTool(async () => {
          const res = await taskService.updateTask(actor, task, {
            isBlocked,
            blockReason: blockReason ?? "",
          });
          return {
            key: res.task.key,
            isBlocked: res.task.isBlocked,
            blockReason: res.task.blockReason,
          };
        })
    );

    server.tool(
      "manage_task_dependency",
      "为两条任务建立或移除 Finish-to-Start 前后置依赖（建边自动执行 DAG 环检测）。",
      {
        action: z.enum(["add", "remove"]),
        predecessorTask: z.string().optional().describe("action=add 时必填：前置任务 ID 或编号"),
        successorTask: z.string().optional().describe("action=add 时必填：后置任务 ID 或编号"),
        dependencyId: z.string().optional().describe("action=remove 时必填：依赖记录 ID"),
      },
      async ({ action, predecessorTask, successorTask, dependencyId }) =>
        safeTool(async () => {
          if (action === "add") {
            if (!predecessorTask || !successorTask) {
              throw new AppError("添加依赖需要提供 predecessorTask 和 successorTask。", 400);
            }
            return taskService.addTaskDependency(actor, predecessorTask, successorTask);
          }
          if (!dependencyId) {
            throw new AppError("移除依赖需要提供 dependencyId。", 400);
          }
          return taskService.removeTaskDependency(actor, dependencyId);
        })
    );

    server.tool(
      "log_time",
      "为指定任务补录实际耗时（小时）及工作说明。",
      {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
        hours: z.number().positive().max(200).describe("实际投入小时数，例如 3.5"),
        note: z.string().optional().describe("简短工作说明"),
        loggedDate: z.string().optional().describe("记录日期 YYYY-MM-DD（默认今天）"),
      },
      async ({ task, hours, note, loggedDate }) =>
        safeTool(() => taskService.logTaskTime(actor, task, { hours, note, loggedDate }))
    );
  }

  // =========================================================================
  // ADMIN TOOLS (exposed only when actor has "admin" scope)
  // =========================================================================

  if (hasScope(actor, "admin")) {
    server.tool(
      "create_project",
      "【管理员】创建新的大型研发项目（自动初始化默认 6 状态工作流）。",
      {
        key: z.string().describe("项目唯一短标识（2~10 位大写字母/数字，如 PAY）"),
        name: z.string().describe("项目名称"),
        description: z.string().optional(),
        startDate: z.string().optional(),
        targetDate: z.string().optional(),
      },
      async (args) => safeTool(() => projectService.createProject(actor, args))
    );

    server.tool(
      "create_milestone",
      "【管理员】在项目下创建阶段/里程碑节点。",
      {
        project: z.string().describe("项目 ID 或 Key"),
        name: z.string().describe("里程碑名称"),
        description: z.string().optional(),
        startDate: z.string().optional(),
        dueDate: z.string().optional(),
      },
      async ({ project, ...rest }) =>
        safeTool(async () => {
          const ws = await projectService.getProjectWorkspace(actor, project);
          return projectService.createMilestone(actor, ws.project.id, rest);
        })
    );

    server.tool(
      "create_module",
      "【管理员】在项目（及可选里程碑）下创建功能模块。",
      {
        project: z.string().describe("项目 ID 或 Key"),
        name: z.string().describe("模块名称"),
        milestoneId: z.string().optional().describe("归属里程碑 ID"),
        description: z.string().optional(),
        color: z.string().optional(),
      },
      async ({ project, ...rest }) =>
        safeTool(async () => {
          const ws = await projectService.getProjectWorkspace(actor, project);
          return projectService.createModule(actor, ws.project.id, rest);
        })
    );
  }

  return server;
}
