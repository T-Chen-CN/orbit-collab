import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { hasScope } from "@/server/auth/permissions";
import { ActorContext, AppError } from "@/server/auth/types";
import * as gitWebhookService from "@/server/services/git-webhook.service";
import * as projectService from "@/server/services/project.service";
import * as reportService from "@/server/services/report.service";
import * as taskService from "@/server/services/task.service";
import * as userService from "@/server/services/user.service";
import { getAppVersionInfo } from "@/server/version";
import {
  ORBIT_REMOTE_MCP_INSTRUCTIONS,
  ORBIT_SKILL_RESOURCES,
} from "@/shared/generated/orbit-skill";
import { evaluateTaskQualityHints } from "@/shared/task-spec";

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const IDEMPOTENT_WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const DESTRUCTIVE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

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
 *   (read: 13 tools, write: +11 tools, admin: +10 tools; total 34 tools), with full
 *   MCP ToolAnnotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
 * - Registers 3 workflow prompts (`daily_standup`, `attribute_git_events`, `sprint_health_check`),
 *   protocol-level MCP `instructions`, and the full official Skill resource (`orbit://docs/skill`)
 *   so every MCP integration method receives core behavioral rules and on-demand full SOPs.
 * - Every tool calls the exact same unified Domain Services used by the Web UI,
 *   guaranteeing identical RBAC, onlyAssignedToSelf, allowedProjectIds, cascade shift,
 *   explicit Git event attribution, activity auditing (actorType = "AGENT"), and real-time SSE broadcasting.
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

  const server = new McpServer(
    {
      name: "orbit-collab",
      version,
    },
    {
      instructions: ORBIT_REMOTE_MCP_INSTRUCTIONS,
    }
  );

  // =========================================================================
  // READ TOOLS (13 tools — available to VIEWER / MEMBER / ADMIN with "read" scope)
  // =========================================================================

  server.registerTool(
    "whoami",
    {
      title: "查看当前身份与权限",
      description:
        "查看当前 MCP Token 绑定的成员身份、角色、权限范围与受限约束（如仅本人任务、限定项目）。",
      annotations: READ_ANNOTATIONS,
    },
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
        serverVersion: version,
      }))
  );

  server.registerTool(
    "list_projects",
    {
      title: "列出研发项目",
      description: "列出当前权限可见的所有研发项目及其总完成率、里程碑数、阻塞与超期任务数。",
      annotations: READ_ANNOTATIONS,
    },
    async () => safeTool(() => projectService.listProjects(actor))
  );

  server.registerTool(
    "list_team_members",
    {
      title: "列出团队成员",
      description: "列出研发团队成员及其角色、职位与每日标准工时产能（方便分工与指派任务）。",
      inputSchema: {
        includeDisabled: z
          .boolean()
          .optional()
          .describe("是否包含已停用成员（默认 false；管理员排查历史账号时可设为 true）"),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ includeDisabled }) =>
      safeTool(() => userService.listTeamUsers(actor, { includeDisabled: Boolean(includeDisabled) }))
  );

  server.registerTool(
    "get_project_overview",
    {
      title: "获取项目大盘概览",
      description:
        "获取单个项目的完整大盘概览：总进度、各里程碑与功能模块进度汇总、工作流状态列、风险阻塞摘要及近期动态。",
      inputSchema: {
        project: z.string().describe("项目 ID 或项目标识 Key（例如 CORE）"),
      },
      annotations: READ_ANNOTATIONS,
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

  server.registerTool(
    "get_my_tasks",
    {
      title: "获取指派给我的任务",
      description: "一键获取指派给当前 Token 所属成员的任务列表（默认不含已完成任务）。",
      inputSchema: {
        includeDone: z.boolean().optional().describe("是否包含已完成任务，默认 false"),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ includeDone }) => safeTool(() => taskService.getMyTasks(actor, Boolean(includeDone)))
  );

  server.registerTool(
    "list_tasks",
    {
      title: "按条件筛选任务",
      description: "按项目、模块、负责人、状态或阻塞标记筛选任务列表。",
      inputSchema: {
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
      annotations: READ_ANNOTATIONS,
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

  server.registerTool(
    "get_task_detail",
    {
      title: "查看任务完整详情",
      description:
        "查看单个任务的完整详情，包括子任务进度、前后置依赖、工时记录、全量已关联的 Git 动作（Commit/PR/Branch/Tag/Release 等）与人机操作审计日志。",
      inputSchema: {
        task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ task }) => safeTool(() => taskService.getTaskDetail(actor, task))
  );

  server.registerTool(
    "get_gantt_schedule",
    {
      title: "获取甘特图排期与依赖",
      description: "获取项目的甘特图排期数据与任务间前后置依赖关系（FS 依赖链）。",
      inputSchema: {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
      },
      annotations: READ_ANNOTATIONS,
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

  server.registerTool(
    "get_team_workload",
    {
      title: "查看团队工时负荷",
      description:
        "查看指定日期范围内团队各成员的任务排期与每日负荷热力状态（空闲/正常/饱和/超载）。",
      inputSchema: {
        project: z.string().optional().describe("可选：按单个项目 ID 或 Key 过滤"),
        startDate: z.string().optional().describe("起始日期 YYYY-MM-DD（默认近 3 天前）"),
        days: z.number().int().min(7).max(60).optional().describe("查看天数，默认 14"),
      },
      annotations: READ_ANNOTATIONS,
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

  server.registerTool(
    "list_blockers",
    {
      title: "列出阻塞与超期风险",
      description: "列出当前所有已阻塞或已超期的风险任务，便于定位卡点。",
      inputSchema: {
        project: z.string().optional().describe("可选：限定项目 ID 或 Key"),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ project }) => safeTool(() => taskService.listBlockersAndRisks(actor, project))
  );

  server.registerTool(
    "get_time_report",
    {
      title: "生成工时复盘报告",
      description:
        "生成工时复盘分析报告（预估 vs 实际工时、偏差率、超支任务清单、按模块与成员汇总），便于 AI 自动撰写周报或迭代复盘。",
      inputSchema: {
        project: z
          .string()
          .optional()
          .describe("可选：限定单个项目 ID 或 Key；不传则汇总全部可见项目"),
        startDate: z.string().optional().describe("可选：统计起始日期 YYYY-MM-DD"),
        endDate: z.string().optional().describe("可选：统计截止日期 YYYY-MM-DD"),
      },
      annotations: READ_ANNOTATIONS,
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

  server.registerTool(
    "get_git_integration",
    {
      title: "查看项目 Git 联动配置",
      description:
        "查看指定项目的 GitHub / Gitee 代码仓绑定状态、Webhook 接收配置、未归属统计及最新 Git 动作记录（密钥自动脱敏）。",
      inputSchema: {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("可选：返回最新 Git 动作条数上限，默认 500"),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ project, limit }) =>
      safeTool(async () => {
        const proj = await projectService.resolveProjectId(actor, project);
        return gitWebhookService.getProjectGitIntegration(actor, proj.id, origin, { limit });
      })
  );

  server.registerTool(
    "list_project_git_events",
    {
      title: "查询项目全量 Git 动作",
      description:
        "查询项目下的 Git 动作（Commit / PR / Branch / Tag / Release / Merge / Revert 等），支持按平台（GITHUB / GITEE / GIT）与归属状态筛选（例如 attribution=\"unlinked\" 查出所有尚未归属任务的 Git 动作）。",
      inputSchema: {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
        attribution: z
          .enum(["all", "unlinked", "linked"])
          .optional()
          .describe("按任务归属状态筛选：all（全部，默认）、unlinked（仅未归属）、linked（仅已归属）"),
        provider: z
          .enum(["GITHUB", "GITEE", "GIT"])
          .optional()
          .describe("可选：按代码平台来源筛选"),
        kind: z
          .enum(["COMMIT", "PR", "BRANCH", "TAG", "RELEASE", "MERGE", "REVERT", "OTHER"])
          .optional()
          .describe("可选：按 Git 动作类型筛选"),
        repoFullName: z.string().optional().describe("可选：按仓库全名筛选，如 owner/repo"),
        task: z.string().optional().describe("可选：仅看归属到指定任务 ID 或编号（如 CORE-8）的动作"),
        search: z.string().optional().describe("可选：按 ref / 标题 / 作者 / 仓库名关键词搜索"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("可选：返回条数上限（1~2000）"),
      },
      annotations: READ_ANNOTATIONS,
    },
    async ({ project, attribution, provider, kind, repoFullName, task, search, limit }) =>
      safeTool(() =>
        gitWebhookService.listProjectGitEvents(actor, project, {
          attribution,
          provider,
          kind,
          repoFullName,
          taskIdOrKey: task,
          search,
          limit,
        })
      )
  );

  // =========================================================================
  // WRITE TOOLS (+11 tools — exposed only when actor has "write" scope)
  // =========================================================================

  if (hasScope(actor, "write")) {
    server.registerTool(
      "create_task",
      {
        title: "创建任务或子任务",
        description:
          "在项目中创建新任务或子任务（受当前 Token 的项目白名单和仅本人任务策略约束）。Web UI 面向人类阅读与勾选验收：请为较大任务编写结构化 Markdown 正文与 - [ ] 验收清单（详见 orbit://docs/task-authoring）；创建前后请先审视现有任务主线，按是否影响主线交付决定是否调用 manage_task_dependency 接入主线（详见 orbit://docs/planning-and-gantt）。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
          title: z
            .string()
            .describe("精炼的任务标题（建议动宾结构 <= 30 字，勿混入工时/负责人/编号）"),
          description: z
            .string()
            .optional()
            .describe(
              "面向人读的结构化 Markdown 正文（支持 ### 小标题、列表、表格、代码块、任务 Key 自动跳转与可勾选 - [ ] 验收清单；父任务/独立需求建议包含「背景与目标 / 范围与关键约定 / 验收标准」）"
            ),
          moduleId: z.string().optional().describe("所属功能模块 ID"),
          parentId: z.string().optional().describe("若创建子任务，传入父任务 ID"),
          assigneeId: z.string().optional().describe("负责人 ID，可传 \"me\" 指派给当前成员"),
          priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
          roleTag: z.string().optional().describe("角色标签，如 后端 / 前端 / 联调 / 测试"),
          startDate: z.string().optional().describe("开始日期 YYYY-MM-DD"),
          dueDate: z.string().optional().describe("截止日期 YYYY-MM-DD"),
          estimatedHours: z.number().min(0.1).max(10000).describe("必填：预估工时（0.1~10000 小时）"),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async (args) =>
        safeTool(async () => {
          const created = await taskService.createTask(actor, {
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
          });
          const qualityHints = evaluateTaskQualityHints({
            title: created.title,
            description: created.description,
            estimatedHours: created.estimatedHours,
            parentId: created.parentId,
          });
          return qualityHints.length > 0 ? { ...created, qualityHints } : created;
        })
    );

    server.registerTool(
      "split_subtasks",
      {
        title: "拆分父任务为子任务链",
        description:
          "将一个父任务按研发环节拆分为多条子任务并分配负责人，默认自动串联先后置依赖链（并行/汇聚场景可传 chainDependencies=false 再手动建边）。每条子任务支持传入精简 Markdown description（核心交付 + 2-3 条 - [ ] 验收点）；拆解后按 orbit://docs/planning-and-gantt 研判起止执行任务是否需接入项目主线。",
        inputSchema: {
          parentTask: z.string().describe("父任务 ID 或编号（例如 CORE-6）"),
          chainDependencies: z
            .boolean()
            .optional()
            .describe("是否自动将子任务按顺序串联 FS 依赖，默认 true"),
          subtasks: z
            .array(
              z.object({
                title: z.string().describe("精炼子任务标题（动宾结构）"),
                description: z
                  .string()
                  .optional()
                  .describe("可选：子任务精简说明（核心交付物 + 2-3 条 - [ ] 验收点，无需重复父任务背景）"),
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
        annotations: WRITE_ANNOTATIONS,
      },
      async ({ parentTask, subtasks, chainDependencies }) =>
        safeTool(() =>
          taskService.splitSubtasks(actor, parentTask, subtasks, chainDependencies ?? true)
        )
    );

    server.registerTool(
      "update_task",
      {
        title: "更新任务属性与排期",
        description:
          "更新任务标题、描述、所属模块、状态、负责人、优先级、预估工时或起止排期。修改排期若影响下游前置依赖，会自动触发甘特级联顺延并返回顺延列表。",
        inputSchema: {
          task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
          title: z.string().optional().describe("精炼任务标题"),
          description: z
            .string()
            .optional()
            .describe("面向人读的结构化 Markdown 正文（支持 ### 小标题、表格、代码块、任务 Key 引用与可勾选 - [ ] 验收清单）"),
          moduleId: z.string().nullable().optional().describe("所属功能模块 ID，传 null 表示移出模块"),
          statusName: z
            .string()
            .optional()
            .describe("目标状态名称（如 开发中 / 联调/评审 / 测试中 / 已完成）"),
          statusId: z.string().optional(),
          assigneeId: z.string().nullable().optional().describe("负责人 ID，可传 \"me\" 或 null"),
          priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
          roleTag: z.string().nullable().optional(),
          startDate: z.string().nullable().optional().describe("YYYY-MM-DD"),
          dueDate: z.string().nullable().optional().describe("YYYY-MM-DD"),
          estimatedHours: z.number().min(0.1).max(10000).optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async ({ task, ...patch }) => safeTool(() => taskService.updateTask(actor, task, patch))
    );

    server.registerTool(
      "delete_task",
      {
        title: "删除任务",
        description:
          "删除指定任务（受项目白名单、仅本人任务策略约束；若父任务下存在其他成员的子任务会被拦截）。",
        inputSchema: {
          task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
        },
        annotations: DESTRUCTIVE_ANNOTATIONS,
      },
      async ({ task }) => safeTool(() => taskService.deleteTask(actor, task))
    );

    server.registerTool(
      "transition_task_status",
      {
        title: "推进任务状态",
        description: "快捷推进任务工作流状态（如从「开发中」推进到「联调/评审」或「已完成」）。",
        inputSchema: {
          task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
          statusName: z
            .string()
            .describe("目标状态名称，例如：待开始 / 开发中 / 联调/评审 / 测试中 / 已完成"),
        },
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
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

    server.registerTool(
      "toggle_task_blocker",
      {
        title: "标记或解除任务阻塞",
        description:
          "标记任务为「已阻塞」并填写阻塞原因，或解除阻塞状态（将实时同步到风险阻塞面板）。",
        inputSchema: {
          task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
          isBlocked: z.boolean().describe("true 标记阻塞，false 解除阻塞"),
          blockReason: z.string().optional().describe("阻塞原因说明"),
        },
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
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

    server.registerTool(
      "manage_task_dependency",
      {
        title: "管理任务前后置依赖",
        description: "为两条任务建立或移除 Finish-to-Start 前后置依赖（建边自动执行 DAG 环检测）。",
        inputSchema: {
          action: z.enum(["add", "remove"]),
          predecessorTask: z.string().optional().describe("action=add 时必填：前置任务 ID 或编号"),
          successorTask: z.string().optional().describe("action=add 时必填：后置任务 ID 或编号"),
          dependencyId: z.string().optional().describe("action=remove 时必填：依赖记录 ID"),
        },
        annotations: WRITE_ANNOTATIONS,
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

    server.registerTool(
      "log_time",
      {
        title: "记录任务实际工时",
        description: "为指定任务补录实际耗时（小时）及工作说明。",
        inputSchema: {
          task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
          hours: z.number().min(0.1).max(200).describe("实际投入小时数，例如 3.5"),
          note: z.string().optional().describe("简短工作说明"),
          loggedDate: z.string().optional().describe("记录日期 YYYY-MM-DD（默认今天）"),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async ({ task, hours, note, loggedDate }) =>
        safeTool(() => taskService.logTaskTime(actor, task, { hours, note, loggedDate }))
    );

    server.registerTool(
      "restore_schedule_batch",
      {
        title: "批量恢复任务排期快照",
        description: "批量恢复任务排期快照（可用于撤销刚触发的甘特级联顺延改动）。",
        inputSchema: {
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
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ project, items }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return taskService.restoreTaskScheduleBatch(actor, proj.id, items);
        })
    );

    server.registerTool(
      "link_task_git_events",
      {
        title: "显式关联 Git 动作到任务",
        description:
          "将一条或多条 Git 动作（Commit / PR / Branch / Tag / Release / Merge / Revert 等）显式关联到指定任务。单任务支持反复多次累加关联；可传已同步入库的 gitEventIds 认领未归属动作，也可直接传 events 明细自动建档/去重并关联。不会自动修改任务状态。",
        inputSchema: {
          task: z.string().describe("目标任务 ID 或编号（例如 CORE-8）"),
          gitEventIds: z
            .array(z.string().min(1))
            .max(100)
            .optional()
            .describe("可选：已存在于当前项目中的 GitEvent ID 列表（可通过 list_project_git_events 获取）"),
          events: z
            .array(
              z.object({
                kind: z
                  .enum(["COMMIT", "PR", "BRANCH", "TAG", "RELEASE", "MERGE", "REVERT", "OTHER"])
                  .optional()
                  .describe("Git 动作类型，默认 COMMIT（传 GitHub / Gitee 链接时可自动推断）"),
                ref: z
                  .string()
                  .optional()
                  .describe(
                    "引用标识：Commit SHA（自动规范为7位短哈希）、PR 编号（如 #42 或 PR #42）、分支名或标签名"
                  ),
                title: z.string().optional().describe("提交说明、PR 标题或动作描述"),
                repoFullName: z
                  .string()
                  .optional()
                  .describe("可选：仓库全名 owner/repo（项目仅绑定 1 个仓库时可省略自动补全）"),
                url: z
                  .string()
                  .optional()
                  .describe("可选：GitHub / Gitee Commit / PR / Branch / Release 链接"),
                state: z
                  .string()
                  .optional()
                  .describe("可选：动作状态，如 COMMITTED / PUSHED / OPEN / MERGED / CLOSED / ACTIVE / PUBLISHED"),
                author: z.string().optional().describe("可选：提交者或动作执行者，默认当前成员"),
                provider: z
                  .enum(["GITHUB", "GITEE", "GIT"])
                  .optional()
                  .describe("可选：来源（GITHUB / GITEE / GIT），默认按仓库/链接自动推断"),
                occurredAt: z.string().optional().describe("可选：动作真实发生时间（ISO-8601 字符串）"),
                metadata: z.record(z.unknown()).optional().describe("可选：附加上下文（如分支名、变更文件摘要等）"),
              })
            )
            .max(100)
            .optional()
            .describe("可选：直接登记并关联到该任务的 Git 动作列表（支持单次关联多条）"),
        },
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ task, gitEventIds, events }) =>
        safeTool(() =>
          gitWebhookService.linkGitEventsToTask(actor, task, {
            gitEventIds,
            events,
          })
        )
    );

    server.registerTool(
      "unlink_task_git_event",
      {
        title: "解除任务与 Git 动作归属",
        description:
          "解除指定任务与某条 Git 动作的归属关系（原 Git 动作记录会保留在项目中；若不再归属任何任务将自动标记为未归属）。",
        inputSchema: {
          task: z.string().describe("任务 ID 或编号（例如 CORE-8）"),
          gitEventId: z.string().optional().describe("GitEvent ID（推荐，最精确）"),
          linkId: z.string().optional().describe("TaskGitLink 关联记录 ID"),
          ref: z.string().optional().describe("按引用标识解除（如 Commit 短哈希或 PR #42）"),
          kind: z
            .enum(["COMMIT", "PR", "BRANCH", "TAG", "RELEASE", "MERGE", "REVERT", "OTHER"])
            .optional()
            .describe("配合 ref 使用，消除歧义"),
          repoFullName: z.string().optional().describe("配合 ref 使用，指定仓库名消除歧义"),
        },
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ task, gitEventId, linkId, ref, kind, repoFullName }) =>
        safeTool(() =>
          gitWebhookService.unlinkGitEventFromTask(actor, task, {
            gitEventId,
            linkId,
            ref,
            kind,
            repoFullName,
          })
        )
    );
  }

  // =========================================================================
  // ADMIN TOOLS (+10 tools — exposed only when actor has "admin" scope)
  // =========================================================================

  if (hasScope(actor, "admin")) {
    server.registerTool(
      "create_project",
      {
        title: "创建研发项目",
        description: "【管理员】创建新的大型研发项目（自动初始化默认 6 状态工作流）。",
        inputSchema: {
          key: z.string().describe("项目唯一短标识（2~10 位大写字母/数字，如 PAY）"),
          name: z.string().describe("项目名称"),
          description: z.string().optional(),
          color: z.string().optional().describe("可选十六进制标识色，如 #6366f1"),
          startDate: z.string().optional(),
          targetDate: z.string().optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async (args) => safeTool(() => projectService.createProject(actor, args))
    );

    server.registerTool(
      "update_project",
      {
        title: "更新项目基本设置",
        description:
          "【管理员】更新现有研发项目的名称、简介说明、主题标识色、开始日期与目标交付日期（项目 Key 创建后固定不变；永久删除项目仅限管理员在网页端人工二次确认执行）。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
          name: z.string().min(1).max(100).optional().describe("项目名称"),
          description: z.string().max(2000).optional().describe("项目说明"),
          color: z.string().optional().describe("十六进制标识色，如 #6366f1"),
          startDate: z.string().nullable().optional().describe("项目开始日期 YYYY-MM-DD，传 null 清空"),
          targetDate: z.string().nullable().optional().describe("项目目标交付日期 YYYY-MM-DD，传 null 清空"),
        },
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ project, ...patch }) =>
        safeTool(() => projectService.updateProject(actor, project, patch))
    );

    server.registerTool(
      "create_milestone",
      {
        title: "创建项目里程碑",
        description: "【管理员】在项目下创建阶段/里程碑节点。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key"),
          name: z.string().describe("里程碑名称"),
          description: z.string().optional(),
          startDate: z.string().optional(),
          dueDate: z.string().optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async ({ project, ...rest }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.createMilestone(actor, proj.id, rest);
        })
    );

    server.registerTool(
      "create_module",
      {
        title: "创建功能模块",
        description: "【管理员】在项目（及可选里程碑）下创建功能模块。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key"),
          name: z.string().describe("模块名称"),
          milestoneId: z.string().optional().describe("归属里程碑 ID"),
          description: z.string().optional(),
          color: z.string().optional(),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async ({ project, ...rest }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.createModule(actor, proj.id, rest);
        })
    );

    server.registerTool(
      "create_team_member",
      {
        title: "创建团队成员账号",
        description:
          "【管理员】创建新的团队成员账号并分配角色（ADMIN / MEMBER / VIEWER）与每日标准工时产能。",
        inputSchema: {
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
        annotations: WRITE_ANNOTATIONS,
      },
      async (args) => safeTool(() => userService.createTeamUser(actor, args))
    );

    server.registerTool(
      "update_team_member",
      {
        title: "更新或停用成员账号",
        description:
          "【管理员】更新成员姓名、职位、角色、每日工时产能，或软停用/重新启用账号（停用会立即吊销其全部会话与 MCP 令牌）。",
        inputSchema: {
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
        annotations: DESTRUCTIVE_ANNOTATIONS,
      },
      async ({ userId, ...patch }) => safeTool(() => userService.updateTeamUser(actor, userId, patch))
    );

    server.registerTool(
      "create_workflow_status",
      {
        title: "新增工作流状态列",
        description: "【管理员】为项目新增自定义看板工作流状态列。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key"),
          name: z.string().min(1).max(40).describe("状态列名称，例如 灰度发布"),
          category: z
            .enum(["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"])
            .describe("状态所属语义类别（DONE 计入完成率）"),
          color: z.string().optional().describe("十六进制颜色，例如 #10b981"),
        },
        annotations: WRITE_ANNOTATIONS,
      },
      async ({ project, ...rest }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.createWorkflowStatus(actor, proj.id, rest);
        })
    );

    server.registerTool(
      "update_workflow_status",
      {
        title: "修改工作流状态列",
        description: "【管理员】修改项目工作流状态列的名称、类别、颜色或排序位置。",
        inputSchema: {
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
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ project, statusId, ...patch }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.updateWorkflowStatus(actor, proj.id, statusId, patch);
        })
    );

    server.registerTool(
      "delete_workflow_status",
      {
        title: "删除工作流状态列",
        description: "【管理员】删除项目下无任务的冗余工作流状态列（禁止删除最后一个状态列）。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key"),
          statusId: z.string().describe("目标状态列 ID"),
        },
        annotations: DESTRUCTIVE_ANNOTATIONS,
      },
      async ({ project, statusId }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          return projectService.deleteWorkflowStatus(actor, proj.id, statusId);
        })
    );

    server.registerTool(
      "update_git_config",
      {
        title: "启停 Git Webhook 采集",
        description:
          "【管理员】启停项目的 GitHub Webhook 事件采集接收开关（不轮换或返回明文密钥，也不会修改任何任务状态）。",
        inputSchema: {
          project: z.string().describe("项目 ID 或 Key"),
          enabled: z.boolean().describe("是否启用该项目的 GitHub Webhook 事件接收"),
        },
        annotations: IDEMPOTENT_WRITE_ANNOTATIONS,
      },
      async ({ project, enabled }) =>
        safeTool(async () => {
          const proj = await projectService.resolveProjectId(actor, project);
          const updated = await gitWebhookService.updateProjectGitConfig(actor, proj.id, {
            enabled,
            rotateSecret: false,
          });
          return {
            projectKey: proj.key,
            enabled: updated.enabled,
          };
        })
    );
  }

  // =========================================================================
  // WORKFLOW PROMPTS (3 built-in prompts for instant out-of-the-box productivity)
  // =========================================================================

  server.registerPrompt(
    "daily_standup",
    {
      title: "每日站会与待办汇总",
      description: "自动拉取当前成员的待办任务与阻塞风险，生成结构化站会汇报。",
      argsSchema: {
        project: z.string().optional().describe("可选：限定项目 Key（例如 CORE）"),
      },
    },
    ({ project }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `请依次调用 Orbit MCP 工具 \`whoami\`、\`get_my_tasks\`${
              project ? `、\`list_blockers(project="${project}")\`` : "、`list_blockers`"
            }，帮我整理今天的研发站会摘要：\n1. 进行中与今日优先推进的任务（含任务编号、截止日期与预估/已录工时）\n2. 当前阻塞或即将超期的风险项及卡点原因\n3. 建议优先处理的行动项。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "attribute_git_events",
    {
      title: "未归属 Git 动作显式归因",
      description: "排查项目下尚未归属任何任务的 Commit / PR / Branch，并协助显式关联到对应任务。",
      argsSchema: {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
      },
    },
    ({ project }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `请调用 \`list_project_git_events(project="${project}", attribution="unlinked")\` 与 \`list_tasks(project="${project}")\`，逐条比对未归属的 Commit / PR / Branch 与项目任务，先列出你的归属建议清单；待我确认后，再调用 \`link_task_git_events\` 完成显式关联（注意不要擅自修改任务状态）。`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "sprint_health_check",
    {
      title: "迭代健康度与工时复盘",
      description: "综合项目大盘、阻塞风险、成员每日负载与工时偏差，输出迭代健康诊断。",
      argsSchema: {
        project: z.string().describe("项目 ID 或 Key（例如 CORE）"),
      },
    },
    ({ project }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `请调用 \`get_project_overview(project="${project}")\`、\`list_blockers(project="${project}")\`、\`get_team_workload(project="${project}")\` 与 \`get_time_report(project="${project}")\`，从以下四个维度给出精炼的迭代健康度复盘：\n1. 整体完成率与各里程碑/模块进度\n2. 阻塞与超期任务 Top 风险\n3. 成员工时超载日与调配建议\n4. 预估 vs 实际工时偏差超支任务清单。`,
          },
        },
      ],
    })
  );

  // =========================================================================
  // OFFICIAL SKILL RESOURCES (root index + modular topic references for all roles)
  // =========================================================================

  for (const doc of ORBIT_SKILL_RESOURCES) {
    server.registerResource(
      doc.name,
      doc.uri,
      {
        title: doc.title,
        description: doc.description,
        mimeType: doc.mimeType,
      },
      async (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: doc.mimeType,
            text: doc.text,
          },
        ],
      })
    );
  }

  return server;
}
