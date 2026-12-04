import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hasScope } from "@/server/auth/permissions";
import { ActorContext, AppError } from "@/server/auth/types";
import * as gitWebhookService from "@/server/services/git-webhook.service";
import * as projectService from "@/server/services/project.service";
import * as reportService from "@/server/services/report.service";
import * as taskService from "@/server/services/task.service";
import * as userService from "@/server/services/user.service";
import { getAppVersionInfo } from "@/server/version";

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
  let message: string;
  if (err instanceof AppError) {
    message = `[${err.code}] ${err.message}`;
  } else {
    console.error("[MCP Tool Error]", err);
    message = "[INTERNAL_ERROR] 服务端内部错误，请查看服务端日志。";
  }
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

export interface OrbitMcpServerOptions {
  origin?: string;
}

/**
 * Create a per-request MCP Server bound strictly to the authenticated ActorContext.
 * - Registers tools dynamically according to the token's effective permission scopes
 *   (read: 12 tools, write: +9 tools, admin: +9 tools; total 30 tools).
 * - Every tool calls the exact same unified Domain Services used by the Web UI,
 *   guaranteeing identical RBAC, onlyAssignedToSelf, allowedProjectIds, cascade shift,
 *   activity auditing (actorType = "AGENT"), and real-time SSE broadcasting.
 * - Ultra-sensitive credential operations (minting/revoking MCP tokens, resetting human passwords,
 *   physical user deletion, rotating/reading raw Git webhook secrets) remain Web-UI HUMAN only.
 */
export function createOrbitMcpServer(
  actor: ActorContext,
  options?: OrbitMcpServerOptions
): McpServer {
  const { version } = getAppVersionInfo();
  const origin = (options?.origin || process.env.ORBIT_PUBLIC_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );

  const server = new McpServer({
    name: "orbit-collab",
    version,
  });

  // =========================================================================
  // READ TOOLS (12 tools — available to VIEWER / MEMBER / ADMIN with "read" scope)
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
    "列出研发团队成员及其角色、职位与每日标准工时产能（方便分工与指派任务）。",
    {
      includeDisabled: z
        .boolean()
        .optional()
        .describe("是否包含已停用成员（默认 false；管理员排查历史账号时可设为 true）"),
    },
    async ({ includeDisabled }) =>
      safeTool(() => userService.listTeamUsers(actor, { includeDisabled: Boolean(includeDisabled) }))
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
            color: s.color,
            position: s.position,
            isDefault: s.isDefault,
          })),
          milestones: ws.milestones,
          modules: ws.modules,
          riskSummary: {
            blockedCount: ws.risks.blockedCount,
            overdueCount: ws.risks.overdueCount,
            dueSoonCount: ws.risks.dueSoonCount,
            uniqueAlertCount: ws.risks.uniqueAlertCount,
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
      search: z.string().optional().describe("按任务编号或标题关键词搜索（忽略大小写）"),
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
    "查看单个任务的完整详情，包括子任务进度、前后置依赖、工时记录、Git 关联与人机操作审计日志。",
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

  server.tool(
    "get_time_report",
    "生成工时复盘分析报告（预估 vs 实际工时、偏差率、超支任务清单、按模块与成员汇总），便于 AI 自动撰写周报或迭代复盘。",
    {
      project: z.string().optional().describe("可选：限定单个项目 ID 或 Key；不传则汇总全部可见项目"),
      startDate: z.string().optional().describe("可选：统计起始日期 YYYY-MM-DD"),
      endDate: z.string().optional().describe("可选：统计截止日期 YYYY-MM-DD"),
    },
    async ({ project, startDate, endDate }) =>
      safeTool(() =>
        reportService.getTimeReport(actor, {
          projectIdOrKey: project,
          scopeAllProjects: !project,
          startDate,
          endDate,
        })
      )
  );

  server.tool(
    "get_git_integration",
    "查看指定项目的 Git Webhook 联动状态、自动流转规则及近期关联的 Commit / PR 记录（密钥自动脱敏）。",
    {
      project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
    },
    async ({ project }) =>
      safeTool(async () => {
        const proj = await projectService.resolveProjectId(actor, project);
        return gitWebhookService.getProjectGitIntegration(actor, proj.id, origin);
      })
  );

  // =========================================================================
  // WRITE TOOLS (+9 tools — exposed only when actor has "write" scope)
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
        estimatedHours: z.number().min(0.1).max(10000).describe("必填：预估工时（0.1~10000 小时）"),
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
              estimatedHours: z.number().min(0.1).max(10000).describe("必填：预估工时（小时）"),
            })
          )
          .min(1)
          .max(50),
      },
      async ({ parentTask, subtasks, chainDependencies }) =>
        safeTool(() =>
          taskService.splitSubtasks(actor, parentTask, subtasks, chainDependencies ?? true)
        )
    );

    server.tool(
      "update_task",
      "更新任务标题、描述、所属模块、状态、负责人、优先级、预估工时或起止排期。修改排期若影响下游前置依赖，会自动触发甘特级联顺延并返回顺延列表。",
      {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
        title: z.string().optional(),
        description: z.string().optional(),
        moduleId: z.string().nullable().optional().describe("所属功能模块 ID，传 null 表示移出模块"),
        statusName: z.string().optional().describe("目标状态名称（如 开发中 / 联调/评审 / 测试中 / 已完成）"),
        statusId: z.string().optional(),
        assigneeId: z.string().nullable().optional().describe("负责人 ID，可传 \"me\" 或 null"),
        priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
        roleTag: z.string().nullable().optional(),
        startDate: z.string().nullable().optional().describe("YYYY-MM-DD"),
        dueDate: z.string().nullable().optional().describe("YYYY-MM-DD"),
        estimatedHours: z.number().min(0.1).max(10000).optional(),
      },
      async ({ task, ...patch }) => safeTool(() => taskService.updateTask(actor, task, patch))
    );

    server.tool(
      "delete_task",
      "删除指定任务（受项目白名单、仅本人任务策略约束；若父任务下存在其他成员的子任务会被拦截）。",
      {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
      },
      async ({ task }) => safeTool(() => taskService.deleteTask(actor, task))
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
        hours: z.number().min(0.1).max(200).describe("实际投入小时数，例如 3.5"),
        note: z.string().optional().describe("简短工作说明"),
        loggedDate: z.string().optional().describe("记录日期 YYYY-MM-DD（默认今天）"),
      },
      async ({ task, hours, note, loggedDate }) =>
        safeTool(() => taskService.logTaskTime(actor, task, { hours, note, loggedDate }))
    );

    server.tool(
      "restore_schedule_batch",
      "批量恢复任务排期快照（可用于撤销刚触发的甘特级联顺延改动）。",
      {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
        items: z
          .array(
            z.object({
              taskId: z.string().describe("任务 ID"),
              startDate: z.string().nullable().describe("原开始日期 YYYY-MM-DD 或 null"),
              dueDate: z.string().nullable().describe("原截止日期 YYYY-MM-DD 或 null"),
              expectedUpdatedAt: z.string().nullable().optional().describe("可选：乐观并发校验时间戳"),
            })
          )
          .min(1)
          .max(200),
      },
      async ({ project, items }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return taskService.restoreTaskScheduleBatch(actor, proj.id, items);
        })
    );
  }

  // =========================================================================
  // ADMIN TOOLS (+9 tools — exposed only when actor has "admin" scope)
  // =========================================================================

  if (hasScope(actor, "admin")) {
    server.tool(
      "create_project",
      "【管理员】创建新的大型研发项目（自动初始化默认 6 状态工作流）。",
      {
        key: z.string().describe("项目唯一短标识（2~10 位大写字母/数字，如 PAY）"),
        name: z.string().describe("项目名称"),
        description: z.string().optional(),
        color: z.string().optional().describe("可选十六进制标识色，如 #6366f1"),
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
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.createMilestone(actor, proj.id, rest);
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
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.createModule(actor, proj.id, rest);
        })
    );

    server.tool(
      "create_team_member",
      "【管理员】创建新的团队成员账号并分配角色（ADMIN / MEMBER / VIEWER）与每日标准工时产能。",
      {
        email: z.string().email().describe("成员工作邮箱（唯一登录账号）"),
        name: z.string().min(1).max(60).describe("成员姓名"),
        title: z.string().max(60).optional().describe("职位/头衔，例如 后端工程师"),
        role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).describe("系统角色"),
        password: z
          .string()
          .min(8)
          .max(128)
          .describe("初始登录密码（至少 8 位字符，创建后建议提醒成员在网页端修改）"),
        dailyCapacityHours: z
          .number()
          .min(0.5)
          .max(24)
          .optional()
          .describe("每日标准工时产能（默认 8 小时）"),
        avatarColor: z.string().optional().describe("可选十六进制头像色，如 #0ea5e9"),
      },
      async (args) => safeTool(() => userService.createTeamUser(actor, args))
    );

    server.tool(
      "update_team_member",
      "【管理员】更新成员姓名、职位、角色、每日工时产能，或软停用/重新启用账号（停用会立即吊销其全部会话与 MCP 令牌）。",
      {
        userId: z.string().describe("目标成员用户 ID（可通过 list_team_members 获取）"),
        name: z.string().min(1).max(60).optional().describe("新姓名"),
        title: z.string().max(60).optional().describe("新职位/头衔"),
        role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).optional().describe("目标角色"),
        dailyCapacityHours: z.number().min(0.5).max(24).optional().describe("每日标准工时产能"),
        disabled: z
          .boolean()
          .optional()
          .describe("true 软停用账号并吊销所有会话/令牌，false 重新启用账号"),
      },
      async ({ userId, ...patch }) => safeTool(() => userService.updateTeamUser(actor, userId, patch))
    );

    server.tool(
      "create_workflow_status",
      "【管理员】为项目新增自定义看板工作流状态列。",
      {
        project: z.string().describe("项目 ID 或 Key"),
        name: z.string().min(1).max(40).describe("状态列名称，例如 灰度发布"),
        category: z
          .enum(["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"])
          .describe("状态所属语义类别（DONE 计入完成率）"),
        color: z.string().optional().describe("十六进制颜色，例如 #10b981"),
      },
      async ({ project, ...rest }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.createWorkflowStatus(actor, proj.id, rest);
        })
    );

    server.tool(
      "update_workflow_status",
      "【管理员】修改项目工作流状态列的名称、类别、颜色或排序位置。",
      {
        project: z.string().describe("项目 ID 或 Key"),
        statusId: z.string().describe("目标状态列 ID"),
        name: z.string().min(1).max(40).optional().describe("新名称"),
        category: z
          .enum(["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"])
          .optional()
          .describe("新语义类别"),
        color: z.string().optional().describe("新十六进制颜色"),
        position: z.number().int().min(0).optional().describe("新排序序号（从 0 开始）"),
      },
      async ({ project, statusId, ...patch }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.updateWorkflowStatus(actor, proj.id, statusId, patch);
        })
    );

    server.tool(
      "delete_workflow_status",
      "【管理员】删除项目下无任务的冗余工作流状态列（禁止删除最后一个状态列，并自动清理悬空 Git 规则引用）。",
      {
        project: z.string().describe("项目 ID 或 Key"),
        statusId: z.string().describe("目标状态列 ID"),
      },
      async ({ project, statusId }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.deleteWorkflowStatus(actor, proj.id, statusId);
        })
    );

    server.tool(
      "update_git_config",
      "【管理员】启停项目 Git Webhook 自动联动并配置 Commit / PR Open / PR Merge 对应的流转目标状态（不轮换或返回明文密钥）。",
      {
        project: z.string().describe("项目 ID 或 Key"),
        enabled: z.boolean().optional().describe("是否启用该项目的 Git Webhook 联动"),
        onCommitStatusId: z
          .string()
          .nullable()
          .optional()
          .describe("收到 Commit 时目标状态列 ID，传 null 关闭自动流转"),
        onPrOpenStatusId: z
          .string()
          .nullable()
          .optional()
          .describe("PR/MR 新建时目标状态列 ID，传 null 关闭自动流转"),
        onPrMergeStatusId: z
          .string()
          .nullable()
          .optional()
          .describe("PR/MR 合并时目标状态列 ID，传 null 关闭自动流转"),
      },
      async ({ project, ...patch }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          const updated = await gitWebhookService.updateProjectGitConfig(actor, proj.id, {
            ...patch,
            rotateSecret: false,
          });
          return {
            projectKey: proj.key,
            enabled: updated.enabled,
            onCommitStatusId: updated.onCommitStatusId,
            onPrOpenStatusId: updated.onPrOpenStatusId,
            onPrMergeStatusId: updated.onPrMergeStatusId,
          };
        })
    );
  }

  return server;
}
