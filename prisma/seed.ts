import crypto from "crypto";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

function dayOffset(days: number): Date {
  const now = new Date();
  const utc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days);
  return new Date(utc);
}

const DEFAULT_STATUSES = [
  { name: "待规划", category: "BACKLOG", color: "#64748b", position: 0, isDefault: false },
  { name: "待开始", category: "TODO", color: "#3b82f6", position: 1, isDefault: true },
  { name: "开发中", category: "IN_PROGRESS", color: "#f59e0b", position: 2, isDefault: false },
  { name: "联调/评审", category: "REVIEW", color: "#8b5cf6", position: 3, isDefault: false },
  { name: "测试中", category: "REVIEW", color: "#06b6d4", position: 4, isDefault: false },
  { name: "已完成", category: "DONE", color: "#10b981", position: 5, isDefault: false },
];

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ORBIT_ALLOW_DEMO_SEED !== "true") {
    console.error(
      "Refusing to run demo seed in production. Use prisma/bootstrap.mjs for production initial admin."
    );
    process.exit(1);
  }

  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    console.log("Database already seeded, skipping.");
    return;
  }

  const passwordHash = await bcrypt.hash("orbit123", 10);

  // 1. Seed Team Members (covering ADMIN, MEMBER, VIEWER)
  const [admin, backend, frontend, fullstack, qa] = await Promise.all([
    prisma.user.create({
      data: {
        email: "admin@orbit.dev",
        name: "林知远",
        title: "技术负责人",
        avatarColor: "#6366f1",
        passwordHash,
        role: "ADMIN",
        dailyCapacityHours: 8,
      },
    }),
    prisma.user.create({
      data: {
        email: "chen@orbit.dev",
        name: "陈默",
        title: "后端架构师",
        avatarColor: "#0ea5e9",
        passwordHash,
        role: "MEMBER",
        dailyCapacityHours: 8,
      },
    }),
    prisma.user.create({
      data: {
        email: "su@orbit.dev",
        name: "苏晚",
        title: "前端负责人",
        avatarColor: "#ec4899",
        passwordHash,
        role: "MEMBER",
        dailyCapacityHours: 8,
      },
    }),
    prisma.user.create({
      data: {
        email: "zhou@orbit.dev",
        name: "周锐",
        title: "全栈工程师",
        avatarColor: "#f59e0b",
        passwordHash,
        role: "MEMBER",
        dailyCapacityHours: 8,
      },
    }),
    prisma.user.create({
      data: {
        email: "gu@orbit.dev",
        name: "顾小雨",
        title: "测试工程师",
        avatarColor: "#10b981",
        passwordHash,
        role: "MEMBER",
        dailyCapacityHours: 8,
      },
    }),
    prisma.user.create({
      data: {
        email: "lu@orbit.dev",
        name: "陆景行",
        title: "项目观察员 (只读)",
        avatarColor: "#64748b",
        passwordHash,
        role: "VIEWER",
        dailyCapacityHours: 8,
      },
    }),
  ]);

  // 2. Seed Primary Long-Cycle Project: CORE
  const coreProject = await prisma.project.create({
    data: {
      key: "CORE",
      name: "新一代云原生数据中台 3.0",
      description:
        "历时 3 个月的多人核心研发项目，覆盖统一网关、实时计算引擎、可视化编排工作台与全链路灰度发布。",
      color: "#6366f1",
      startDate: dayOffset(-20),
      targetDate: dayOffset(55),
    },
  });

  const coreStatuses = await Promise.all(
    DEFAULT_STATUSES.map((s) =>
      prisma.workflowStatus.create({
        data: { ...s, projectId: coreProject.id },
      })
    )
  );
  const st = {
    backlog: coreStatuses[0].id,
    todo: coreStatuses[1].id,
    inProgress: coreStatuses[2].id,
    review: coreStatuses[3].id,
    testing: coreStatuses[4].id,
    done: coreStatuses[5].id,
  };

  // Milestones (covers all 3 visual states: M0 Done 100%, M1/M2 In Progress, M3 Not Started)
  const [m0, m1, m2, m3] = await Promise.all([
    prisma.milestone.create({
      data: {
        projectId: coreProject.id,
        name: "M0 · 架构评审与基础环境交付",
        description: "完成领域模型定稿、K8s 集群底座与自动化 CI/CD 流水线搭建",
        startDate: dayOffset(-30),
        dueDate: dayOffset(-18),
        position: 0,
      },
    }),
    prisma.milestone.create({
      data: {
        projectId: coreProject.id,
        name: "M1 · 核心底座与权限网关",
        description: "完成多租户鉴权、统一 API 网关与基础设施搭建",
        startDate: dayOffset(-20),
        dueDate: dayOffset(4),
        position: 1,
      },
    }),
    prisma.milestone.create({
      data: {
        projectId: coreProject.id,
        name: "M2 · 实时引擎与可视化编排",
        description: "实现流式计算核心调度、前端画布编辑器与端到端联调",
        startDate: dayOffset(-2),
        dueDate: dayOffset(28),
        position: 2,
      },
    }),
    prisma.milestone.create({
      data: {
        projectId: coreProject.id,
        name: "M3 · 压测调优与灰度上线",
        description: "千万级吞吐压测、监控告警闭环及生产灰度发布",
        startDate: dayOffset(26),
        dueDate: dayOffset(55),
        position: 3,
      },
    }),
  ]);

  // Modules
  const [modArch, modInfra, modAuth, modGateway, modEngine, modStudio, modRelease] = await Promise.all([
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m0.id,
        name: "领域架构设计与评审",
        color: "#14b8a6",
        position: 0,
      },
    }),
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m0.id,
        name: "K8s 底座与 CI/CD 流水线",
        color: "#22c55e",
        position: 1,
      },
    }),
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m1.id,
        name: "统一鉴权与 RBAC",
        color: "#6366f1",
        position: 2,
      },
    }),
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m1.id,
        name: "高性能 API 网关",
        color: "#0ea5e9",
        position: 3,
      },
    }),
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m2.id,
        name: "DAG 流式调度引擎",
        color: "#f59e0b",
        position: 4,
      },
    }),
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m2.id,
        name: "可视化编排工作台",
        color: "#ec4899",
        position: 5,
      },
    }),
    prisma.module.create({
      data: {
        projectId: coreProject.id,
        milestoneId: m3.id,
        name: "全链路压测与灰度",
        color: "#10b981",
        position: 6,
      },
    }),
  ]);

  let coreSeq = 0;
  async function createCoreTask(input: {
    moduleId: string;
    parentId?: string;
    statusId: string;
    assigneeId?: string;
    creatorId?: string;
    title: string;
    description?: string;
    priority?: string;
    roleTag?: string;
    startOffset: number;
    dueOffset: number;
    estimatedHours?: number;
    isBlocked?: boolean;
    blockReason?: string;
  }) {
    coreSeq += 1;
    const rank = `m${String(coreSeq).padStart(4, "0")}V`;
    return prisma.task.create({
      data: {
        key: `CORE-${coreSeq}`,
        projectId: coreProject.id,
        moduleId: input.moduleId,
        parentId: input.parentId ?? null,
        statusId: input.statusId,
        assigneeId: input.assigneeId ?? null,
        creatorId: input.creatorId ?? admin.id,
        title: input.title,
        description: input.description ?? "",
        priority: input.priority ?? "MEDIUM",
        roleTag: input.roleTag ?? null,
        startDate: dayOffset(input.startOffset),
        dueDate: dayOffset(input.dueOffset),
        estimatedHours: input.estimatedHours ?? 8,
        isBlocked: input.isBlocked ?? false,
        blockReason: input.blockReason ?? "",
        sortOrder: rank,
      },
    });
  }

  // M1 - Module: 统一鉴权与 RBAC (mostly done)
  const t1 = await createCoreTask({
    moduleId: modAuth.id,
    statusId: st.done,
    assigneeId: backend.id,
    title: "设计多租户 RBAC 权限模型与数据库 Schema",
    priority: "HIGH",
    roleTag: "架构",
    startOffset: -20,
    dueOffset: -14,
    estimatedHours: 24,
  });

  const t2 = await createCoreTask({
    moduleId: modAuth.id,
    statusId: st.done,
    assigneeId: backend.id,
    title: "实现 OAuth2 / JWT 与细粒度 PAT Token 鉴权中间件",
    priority: "URGENT",
    roleTag: "后端",
    startOffset: -13,
    dueOffset: -6,
    estimatedHours: 32,
  });

  const t3 = await createCoreTask({
    moduleId: modAuth.id,
    statusId: st.done,
    assigneeId: frontend.id,
    title: "权限管理后台与成员角色矩阵页面",
    priority: "MEDIUM",
    roleTag: "前端",
    startOffset: -10,
    dueOffset: -3,
    estimatedHours: 24,
  });

  // M1 - Module: 高性能 API 网关
  const t4 = await createCoreTask({
    moduleId: modGateway.id,
    statusId: st.done,
    assigneeId: fullstack.id,
    title: "网关动态路由热更新与限流熔断策略",
    priority: "HIGH",
    roleTag: "后端",
    startOffset: -12,
    dueOffset: -4,
    estimatedHours: 32,
  });

  const t5 = await createCoreTask({
    moduleId: modGateway.id,
    statusId: st.testing,
    assigneeId: qa.id,
    title: "网关弱网降级与异常流量回归测试",
    description: "验证 5xx 熔断恢复、Token 吊销秒级失效及高并发限流阈值。",
    priority: "HIGH",
    roleTag: "测试",
    startOffset: -3,
    dueOffset: 3,
    estimatedHours: 20,
  });

  // M2 - Module: DAG 流式调度引擎 (Parent task with subtasks demonstrating multi-role division!)
  const t6Parent = await createCoreTask({
    moduleId: modEngine.id,
    statusId: st.inProgress,
    assigneeId: backend.id,
    title: "分布式 DAG 任务拓扑调度器",
    description: "支持节点级依赖、失败自动重试、状态回滚与断点续跑的核心引擎。",
    priority: "URGENT",
    roleTag: "架构",
    startOffset: -2,
    dueOffset: 14,
    estimatedHours: 80,
  });

  const t6Sub1 = await createCoreTask({
    moduleId: modEngine.id,
    parentId: t6Parent.id,
    statusId: st.done,
    assigneeId: backend.id,
    title: "DAG 环检测与拓扑排序核心算法",
    priority: "URGENT",
    roleTag: "后端",
    startOffset: -2,
    dueOffset: 1,
    estimatedHours: 20,
  });

  const t6Sub2 = await createCoreTask({
    moduleId: modEngine.id,
    parentId: t6Parent.id,
    statusId: st.inProgress,
    assigneeId: backend.id,
    title: "Worker 节点心跳与故障转移调度",
    description: "目前卡在跨机房 Redis 哨兵切换延迟，需运维排查。",
    priority: "URGENT",
    roleTag: "后端",
    startOffset: 0,
    dueOffset: 6,
    estimatedHours: 36,
    isBlocked: true,
    blockReason: "测试环境 Redis 集群主从切换耗时超过 15s，等待运维扩容配置",
  });

  const t6Sub3 = await createCoreTask({
    moduleId: modEngine.id,
    parentId: t6Parent.id,
    statusId: st.todo,
    assigneeId: fullstack.id,
    title: "调度日志流式推送接口 (SSE / WebSocket)",
    priority: "HIGH",
    roleTag: "后端",
    startOffset: 7,
    dueOffset: 11,
    estimatedHours: 24,
  });

  const t6Sub4 = await createCoreTask({
    moduleId: modEngine.id,
    parentId: t6Parent.id,
    statusId: st.todo,
    assigneeId: qa.id,
    title: "调度异常注入与幂等性自动化测试",
    priority: "MEDIUM",
    roleTag: "测试",
    startOffset: 12,
    dueOffset: 15,
    estimatedHours: 16,
  });

  // Intentionally give backend (陈默) another overlapping task to show Overload (red) on Workload Matrix!
  await createCoreTask({
    moduleId: modEngine.id,
    statusId: st.inProgress,
    assigneeId: backend.id,
    title: "SQL/Python 算子沙箱隔离与资源配额限制",
    description: "防止用户自定义脚本打满节点 CPU 与内存。",
    priority: "HIGH",
    roleTag: "后端",
    startOffset: -1,
    dueOffset: 5,
    estimatedHours: 30,
  });

  // Intentionally overdue task for Risk/Blocker visibility
  await createCoreTask({
    moduleId: modEngine.id,
    statusId: st.review,
    assigneeId: fullstack.id,
    title: "外部数据源连接器（MySQL / ClickHouse / Kafka）",
    priority: "HIGH",
    roleTag: "后端",
    startOffset: -8,
    dueOffset: -1,
    estimatedHours: 28,
  });

  // M2 - Module: 可视化编排工作台 (Parent + Subtasks)
  const t9Parent = await createCoreTask({
    moduleId: modStudio.id,
    statusId: st.inProgress,
    assigneeId: frontend.id,
    title: "可视化节点编排画布 2.0",
    description: "支持百级节点 60fps 缩放拖拽、实时协同光标及连线校验。",
    priority: "URGENT",
    roleTag: "前端",
    startOffset: 0,
    dueOffset: 20,
    estimatedHours: 88,
  });

  const t9Sub1 = await createCoreTask({
    moduleId: modStudio.id,
    parentId: t9Parent.id,
    statusId: st.done,
    assigneeId: frontend.id,
    title: "画布视口虚拟化与贝塞尔连线渲染器",
    priority: "HIGH",
    roleTag: "前端",
    startOffset: -4,
    dueOffset: 0,
    estimatedHours: 24,
  });

  const t9Sub2 = await createCoreTask({
    moduleId: modStudio.id,
    parentId: t9Parent.id,
    statusId: st.inProgress,
    assigneeId: frontend.id,
    title: "右侧算子属性配置表单与 JSON Schema 校验",
    priority: "HIGH",
    roleTag: "前端",
    startOffset: 1,
    dueOffset: 8,
    estimatedHours: 32,
  });

  const t9Sub3 = await createCoreTask({
    moduleId: modStudio.id,
    parentId: t9Parent.id,
    statusId: st.todo,
    assigneeId: fullstack.id,
    title: "编排画布与调度引擎端到端联调",
    priority: "URGENT",
    roleTag: "联调",
    startOffset: 12,
    dueOffset: 17,
    estimatedHours: 24,
    isBlocked: true,
    blockReason: "依赖 CORE-9 调度日志流式推送接口定稿",
  });

  const t9Sub4 = await createCoreTask({
    moduleId: modStudio.id,
    parentId: t9Parent.id,
    statusId: st.todo,
    assigneeId: qa.id,
    title: "跨浏览器兼容性与大画布性能验收",
    priority: "MEDIUM",
    roleTag: "测试",
    startOffset: 18,
    dueOffset: 22,
    estimatedHours: 16,
  });

  await createCoreTask({
    moduleId: modStudio.id,
    statusId: st.review,
    assigneeId: frontend.id,
    title: "任务运行监控详情页与实时日志高亮检索",
    priority: "MEDIUM",
    roleTag: "前端",
    startOffset: -2,
    dueOffset: 4,
    estimatedHours: 22,
  });

  // M3 - Module: 全链路压测与灰度 (clean dependency chain for testing Gantt auto-cascade!)
  const t11 = await createCoreTask({
    moduleId: modRelease.id,
    statusId: st.backlog,
    assigneeId: qa.id,
    title: "构建千万级数据流回放压测脚本",
    priority: "HIGH",
    roleTag: "测试",
    startOffset: 23,
    dueOffset: 30,
    estimatedHours: 28,
  });

  const t12 = await createCoreTask({
    moduleId: modRelease.id,
    statusId: st.backlog,
    assigneeId: backend.id,
    title: "瓶颈定位、JVM/GC 与连接池深度调优",
    priority: "HIGH",
    roleTag: "后端",
    startOffset: 31,
    dueOffset: 39,
    estimatedHours: 36,
  });

  const t13 = await createCoreTask({
    moduleId: modRelease.id,
    statusId: st.backlog,
    assigneeId: admin.id,
    title: "核心业务线 10% → 50% → 100% 灰度切流发布",
    priority: "URGENT",
    roleTag: "发布",
    startOffset: 40,
    dueOffset: 50,
    estimatedHours: 24,
  });

  // M0 - Completed milestone (100% done -> default collapsed with green surface)
  await createCoreTask({
    moduleId: modArch.id,
    statusId: st.done,
    assigneeId: admin.id,
    title: "数据中台 3.0 总体领域架构与接口规范评审",
    priority: "HIGH",
    roleTag: "架构",
    startOffset: -30,
    dueOffset: -25,
    estimatedHours: 16,
  });

  await createCoreTask({
    moduleId: modArch.id,
    statusId: st.done,
    assigneeId: backend.id,
    title: "核心元数据模型与多租户隔离方案定稿",
    priority: "HIGH",
    roleTag: "架构",
    startOffset: -26,
    dueOffset: -22,
    estimatedHours: 16,
  });

  await createCoreTask({
    moduleId: modInfra.id,
    statusId: st.done,
    assigneeId: fullstack.id,
    title: "多环境 K8s 命名空间、镜像仓库与密钥托管配置",
    priority: "MEDIUM",
    roleTag: "发布",
    startOffset: -25,
    dueOffset: -20,
    estimatedHours: 20,
  });

  await createCoreTask({
    moduleId: modInfra.id,
    statusId: st.done,
    assigneeId: qa.id,
    title: "自动化构建、静态扫描与预览环境 CI/CD 流水线打通",
    priority: "MEDIUM",
    roleTag: "测试",
    startOffset: -22,
    dueOffset: -18,
    estimatedHours: 16,
  });

  await prisma.project.update({
    where: { id: coreProject.id },
    data: { taskSeq: coreSeq },
  });

  // Dependencies (FS chains - great for immediately testing cascade shift on Gantt!)
  const depPairs: [string, string][] = [
    [t1.id, t2.id],
    [t2.id, t3.id],
    [t4.id, t5.id],
    [t6Sub1.id, t6Sub2.id],
    [t6Sub2.id, t6Sub3.id],
    [t6Sub3.id, t6Sub4.id],
    [t6Sub3.id, t9Sub3.id],
    [t9Sub1.id, t9Sub2.id],
    [t9Sub2.id, t9Sub3.id],
    [t9Sub3.id, t9Sub4.id],
    [t9Sub4.id, t11.id],
    [t11.id, t12.id],
    [t12.id, t13.id],
  ];

  await Promise.all(
    depPairs.map(([predecessorId, successorId]) =>
      prisma.taskDependency.create({
        data: { predecessorId, successorId, type: "FS" },
      })
    )
  );

  // Sample TimeLogs
  await Promise.all([
    prisma.timeLog.create({
      data: {
        taskId: t6Sub1.id,
        userId: backend.id,
        hours: 18,
        note: "完成 DAG 环检测和单元测试覆盖",
        loggedDate: dayOffset(-1),
      },
    }),
    prisma.timeLog.create({
      data: {
        taskId: t6Sub2.id,
        userId: backend.id,
        hours: 12,
        note: "实现 Worker 心跳上报与租约续期",
        loggedDate: dayOffset(0),
      },
    }),
    prisma.timeLog.create({
      data: {
        taskId: t9Sub2.id,
        userId: frontend.id,
        hours: 10.5,
        note: "完成动态 Schema 表单基础控件",
        loggedDate: dayOffset(0),
      },
    }),
  ]);

  // Sample GitHub Webhook Config + Project GitEvents (attributed & unattributed)
  await prisma.gitWebhookConfig.create({
    data: {
      projectId: coreProject.id,
      enabled: true,
      webhookSecret: `orb_wh_${crypto.randomBytes(16).toString("hex")}`,
    },
  });

  const [evCommit1, evCommit2, evBranch1, evPr1, , evCommitMulti9, evCommitMulti4] = await Promise.all([
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/engine",
        kind: "COMMIT",
        ref: "a83f21c",
        title: "feat: add worker heartbeat lease renewal & failover probe",
        url: "https://github.com/orbit-demo/engine/commit/a83f21c",
        state: "PUSHED",
        author: "陈默",
        occurredAt: new Date(Date.now() - 1000 * 60 * 140),
      },
    }),
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/engine",
        kind: "COMMIT",
        ref: "d41e90b",
        title: "fix: guard lease timeout jitter during Redis master failover",
        url: "https://github.com/orbit-demo/engine/commit/d41e90b",
        state: "PUSHED",
        author: "陈默",
        occurredAt: new Date(Date.now() - 1000 * 60 * 80),
      },
    }),
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/engine",
        kind: "BRANCH",
        ref: "feat/heartbeat-failover",
        title: "分支 feat/heartbeat-failover",
        url: "https://github.com/orbit-demo/engine/tree/feat%2Fheartbeat-failover",
        state: "ACTIVE",
        author: "陈默",
        occurredAt: new Date(Date.now() - 1000 * 60 * 180),
      },
    }),
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/studio",
        kind: "PR",
        ref: "PR #142",
        title: "feat: virtualized canvas viewport and bezier edge renderer",
        url: "https://github.com/orbit-demo/studio/pull/142",
        state: "MERGED",
        author: "苏晚",
        occurredAt: new Date(Date.now() - 1000 * 60 * 60),
      },
    }),
    // Unattributed commit intentionally left without TaskGitLink so the UI highlights pending attribution
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/engine",
        kind: "COMMIT",
        ref: "f92c7a4",
        title: "chore: tune connection pool idle timeout in staging",
        url: "https://github.com/orbit-demo/engine/commit/f92c7a4",
        state: "PUSHED",
        author: "陈默",
        occurredAt: new Date(Date.now() - 1000 * 60 * 25),
      },
    }),
    // Multi-task commit covering 9 tasks (demonstrates clean wrapping + collapse toggle)
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/engine",
        kind: "COMMIT",
        ref: "f5f17ec",
        title: "feat(core): unify RBAC middleware, gateway circuit breaker & DAG execution hooks across M1/M2",
        url: "https://github.com/orbit-demo/engine/commit/f5f17ec",
        state: "PUSHED",
        author: "周锐",
        occurredAt: new Date(Date.now() - 1000 * 60 * 18),
      },
    }),
    // Multi-task commit covering 4 tasks (demonstrates natural single-row wrap without overflow)
    prisma.gitEvent.create({
      data: {
        projectId: coreProject.id,
        provider: "GITHUB",
        repoFullName: "orbit-demo/studio",
        kind: "COMMIT",
        ref: "34312aa",
        title: "fix(integration): align SSE log stream schema & end-to-end canvas state sync",
        url: "https://github.com/orbit-demo/studio/commit/34312aa",
        state: "PUSHED",
        author: "苏晚",
        occurredAt: new Date(Date.now() - 1000 * 60 * 42),
      },
    }),
  ]);

  await prisma.taskGitLink.createMany({
    data: [
      { taskId: t6Sub2.id, gitEventId: evCommit1.id, linkedByUserId: backend.id, actorType: "AGENT" },
      { taskId: t6Sub2.id, gitEventId: evCommit2.id, linkedByUserId: backend.id, actorType: "AGENT" },
      { taskId: t6Sub2.id, gitEventId: evBranch1.id, linkedByUserId: backend.id, actorType: "HUMAN" },
      { taskId: t9Sub1.id, gitEventId: evPr1.id, linkedByUserId: frontend.id, actorType: "HUMAN" },
      // 9 tasks linked to f5f17ec
      { taskId: t1.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t2.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t3.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t4.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t5.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t6Sub1.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t6Sub2.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t6Sub3.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      { taskId: t9Sub1.id, gitEventId: evCommitMulti9.id, linkedByUserId: fullstack.id, actorType: "AGENT" },
      // 4 tasks linked to 34312aa
      { taskId: t6Sub2.id, gitEventId: evCommitMulti4.id, linkedByUserId: frontend.id, actorType: "HUMAN" },
      { taskId: t6Sub3.id, gitEventId: evCommitMulti4.id, linkedByUserId: frontend.id, actorType: "HUMAN" },
      { taskId: t9Sub2.id, gitEventId: evCommitMulti4.id, linkedByUserId: frontend.id, actorType: "HUMAN" },
      { taskId: t9Sub3.id, gitEventId: evCommitMulti4.id, linkedByUserId: frontend.id, actorType: "HUMAN" },
    ],
  });

  // Sample Activity Logs (showing both HUMAN and AGENT audit entries!)
  await Promise.all([
    prisma.activityLog.create({
      data: {
        projectId: coreProject.id,
        taskId: t6Sub2.id,
        actorUserId: backend.id,
        actorType: "HUMAN",
        action: "TASK_BLOCKED",
        summary: "将 CORE-8 标记为已阻塞：测试环境 Redis 集群主从切换耗时超过 15s",
        createdAt: new Date(Date.now() - 1000 * 60 * 95),
      },
    }),
    prisma.activityLog.create({
      data: {
        projectId: coreProject.id,
        taskId: t9Sub1.id,
        actorUserId: frontend.id,
        actorType: "AGENT",
        mcpTokenName: "苏晚-Cursor开发助手",
        action: "STATUS_CHANGED",
        summary: "通过 MCP 将 CORE-14 状态推进至「已完成」并补录耗时 6h",
        createdAt: new Date(Date.now() - 1000 * 60 * 42),
      },
    }),
    prisma.activityLog.create({
      data: {
        projectId: coreProject.id,
        taskId: t5.id,
        actorUserId: qa.id,
        actorType: "HUMAN",
        action: "STATUS_CHANGED",
        summary: "将 CORE-5 移入「测试中」",
        createdAt: new Date(Date.now() - 1000 * 60 * 18),
      },
    }),
  ]);

  // 3. Seed Secondary Project: APP (so multi-project switching & MCP allowedProjectIds work cleanly)
  const appProject = await prisma.project.create({
    data: {
      key: "APP",
      name: "移动端协作助手 v2.0",
      description: "面向外勤与管理层的移动审批、进度告警推送与离线缓存升级。",
      color: "#10b981",
      startDate: dayOffset(-7),
      targetDate: dayOffset(35),
      taskSeq: 4,
    },
  });

  const appStatuses = await Promise.all(
    DEFAULT_STATUSES.map((s) =>
      prisma.workflowStatus.create({
        data: { ...s, projectId: appProject.id },
      })
    )
  );

  const appM1 = await prisma.milestone.create({
    data: {
      projectId: appProject.id,
      name: "V2.0 核心体验重构",
      startDate: dayOffset(-7),
      dueDate: dayOffset(20),
      position: 0,
    },
  });

  const appMod1 = await prisma.module.create({
    data: {
      projectId: appProject.id,
      milestoneId: appM1.id,
      name: "消息推送与离线同步",
      color: "#10b981",
      position: 0,
    },
  });

  await Promise.all([
    prisma.task.create({
      data: {
        key: "APP-1",
        projectId: appProject.id,
        moduleId: appMod1.id,
        statusId: appStatuses[5].id,
        assigneeId: frontend.id,
        creatorId: admin.id,
        title: "离线 SQLite 增量同步框架选型与 PoC",
        priority: "HIGH",
        roleTag: "前端",
        startDate: dayOffset(-7),
        dueDate: dayOffset(-2),
        estimatedHours: 16,
        sortOrder: "m0001V",
      },
    }),
    prisma.task.create({
      data: {
        key: "APP-2",
        projectId: appProject.id,
        moduleId: appMod1.id,
        statusId: appStatuses[2].id,
        assigneeId: fullstack.id,
        creatorId: admin.id,
        title: "APNs / FCM 阻塞任务实时推送网关",
        priority: "URGENT",
        roleTag: "后端",
        startDate: dayOffset(-1),
        dueDate: dayOffset(6),
        estimatedHours: 24,
        sortOrder: "m0002V",
      },
    }),
    prisma.task.create({
      data: {
        key: "APP-3",
        projectId: appProject.id,
        moduleId: appMod1.id,
        statusId: appStatuses[1].id,
        assigneeId: frontend.id,
        creatorId: admin.id,
        title: "移动端极简看板手势滑动交互",
        priority: "MEDIUM",
        roleTag: "前端",
        startDate: dayOffset(5),
        dueDate: dayOffset(14),
        estimatedHours: 28,
        sortOrder: "m0003V",
      },
    }),
    prisma.task.create({
      data: {
        key: "APP-4",
        projectId: appProject.id,
        moduleId: appMod1.id,
        statusId: appStatuses[0].id,
        assigneeId: qa.id,
        creatorId: admin.id,
        title: "弱网断线重连专项稳定性测试",
        priority: "MEDIUM",
        roleTag: "测试",
        startDate: dayOffset(15),
        dueDate: dayOffset(20),
        estimatedHours: 16,
        sortOrder: "m0004V",
      },
    }),
  ]);

  console.log("Orbit demo data seeded successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
