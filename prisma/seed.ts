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
    description: `### 背景与目标
为支撑新一代云原生数据中台 3.0 的企业级隔离需求，统一设计 **RBAC 权限模型** 与底层 PostgreSQL Schema，为 CORE-2 鉴权中间件与 CORE-3 管理界面提供稳定数据底座。

### 范围与关键约定
- **三层基础角色**：系统级 \`ADMIN\`、项目级 \`MEMBER\`（仅本人任务写边界）、只读 \`VIEWER\`。
- **审计可追溯**：所有敏感变更落盘双轨操作日志，显式区分人工操作与 MCP Agent 调用。

### 验收标准
- [x] 完成 Prisma Schema ER 图评审与关键索引设计
- [x] 输出可回滚迁移脚本并在测试环境验证通过
- [x] 多租户越权隔离单元测试覆盖率 >= 90%`,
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
    description: `### 背景与目标
在 CORE-1 权限模型之上，构建统一入口鉴权中间件，同时兼容 Web 浏览器会话与 AI 客户端 MCP 调用。

### 凭证类型与校验约定
| 凭证类型 | 传输方式 | 权限边界 | 吊销生效 |
| --- | --- | --- | --- |
| Web Session | \`HttpOnly Cookie\` | 角色 + \`tokenVersion\` | 秒级失效 |
| OAuth 2.1 Token | \`Bearer\` + PKCE | 细粒度 Scope + 项目白名单 | 秒级失效 |
| PAT Token | \`Bearer\` (仅落盘 SHA-256) | 只读 / 读写 / 管理员分层 | 秒级失效 |

\`\`\`ts
interface AuthContext {
  userId: string;
  role: "ADMIN" | "MEMBER" | "VIEWER";
  actorType: "HUMAN" | "AGENT";
  scopes: string[];
}
\`\`\`

### 验收标准
- [x] 缺权请求统一返回 \`403 Forbidden\` 并附带明确错误码
- [x] 账号停用后 5 秒内吊销所有关联 Session 与 MCP Token
- [x] 覆盖 PKCE 重放攻击与 Refresh 轮换集成测试`,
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
    description: `### 背景与目标
实现统一网关的动态路由免重启热更新及租户级限流熔断，保障突发流量下 CORE-6 核心调度链路稳定可用。

> 风险红线：路由配置变更必须支持灰度下发与一键回滚，严禁单节点错误配置导致全集群雪崩。

### 范围与关键约定
1. **双缓冲热切换**：监听配置版本号并原子替换路由表，单次切换耗时 \`< 10ms\`。
2. **多维令牌桶限流**：支持按 \`tenantId\`、\`routeKey\` 及 \`clientIp\` 独立配置 QPS 上限。
3. **自动半开熔断**：下游 5xx 错误率连续 30s 超过 \`15%\` 自动熔断，返回标准降级载荷。

### 验收标准
- [x] 5,000 QPS 压测下触发路由热更新零丢包
- [x] 配合 CORE-5 完成弱网降级与熔断恢复回归验证`,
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
    description: `### 验收范围
围绕 CORE-2 鉴权与 CORE-4 网关熔断策略执行异常流量专项回归。

### 验收标准
- [x] 5xx 触发熔断及半开恢复时间符合阈值约定
- [x] Token 吊销与账号停用后在 5s 内拦截后续请求
- [ ] 高并发限流 429 响应与重试退避压测达标`,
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
    description: `### 背景与目标
构建数据中台 3.0 核心 **分布式 DAG 拓扑调度器**，负责有向无环图依赖解析、Worker 节点分发、故障转移与断点续跑，并为 CORE-13 编排画布提供实时运行态推送。

### 子项拆解与协同
- CORE-7：DAG 环检测与拓扑排序核心算法（已完成）
- CORE-8：Worker 心跳保活与故障转移调度（**当前受 Redis 锁切换延迟阻塞**）
- CORE-9：调度日志流式推送接口（SSE / WebSocket）
- CORE-10：混沌异常注入与幂等性自动化回归

### 验收标准
- [x] 1,000 节点 DAG 拓扑展开与环检测耗时 \`<= 35ms\`
- [ ] Worker 失联 15s 内自动摘除并完成故障转移重投递
- [ ] 异常中断后支持节点级断点续跑且业务幂等`,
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
    description: `实现 **Kahn 拓扑排序 + DFS 环路回溯**，加边时毫秒级拦截循环依赖并返回完整环路序列。

- [x] 支持增量加边检测，避免无意义全图重算
- [x] 覆盖自环、菱形依赖、多连通分量 100+ 边界单测`,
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
    description: `实现 Worker 周期性心跳上报与失联任务抢占迁移，支撑 CORE-6 高可用调度。

> 当前阻塞：测试环境跨机房 Redis 哨兵主从切换耗时超过 15s，导致分布式锁续期偶发超时，等待运维扩容配置。

- [x] 心跳上报协议定稿（3s 周期 / 15s 超时摘除）
- [ ] 多调度器脑裂场景下零重复执行验证
- [ ] Worker 优雅停机（Drain Mode）排空在途任务`,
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
    description: `提供节点运行态与实时日志流推送通道，供 CORE-16 画布联调与 CORE-18 监控页消费。

- [ ] 支持断线重连后按游标 \`lastEventId\` 增量补发
- [ ] 单任务并发 200 订阅连接下内存增量 < 50 MiB`,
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
    description: `### 背景与目标
隔离用户自定义 SQL / Python 算子执行环境，防止恶意或失控脚本打满宿主机资源或探测内网元数据。

### 默认资源配额表
| 资源维度 | 默认配额 | 超限处置策略 |
| --- | --- | --- |
| CPU | \`2 vCPU\` | Cgroup 硬限流 |
| 内存 | \`2 GiB\` | 触发 OOMKilled 并上报清晰错误 |
| 执行时长 | \`300s\` | 发送 SIGTERM → 5s 后 SIGKILL |
| 临时磁盘 | \`/tmp/sandbox <= 1 GiB\` | 根文件系统只读，结束即销毁 |

### 验收标准
- [x] 验证内存泄漏脚本触发 OOM 后不影响同宿主机其他任务
- [ ] 完成 Python 恶意 \`subprocess\` 与内网 SSRF 渗透测试`,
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
    description: `### 背景与目标
构建统一可插拔的 \`DataSourceConnector\` 抽象层，支撑离线同步与实时流式接入。

### 范围与关键约定
1. **MySQL 8.x**：支持 Binlog 增量捕获与分片并行全量读取。
2. **ClickHouse**：支持批量合并写入、LZ4 压缩与分区键路由。
3. **Kafka**：支持 Consumer Group 偏移托管、JSON / Avro 解析及死信回捞。
4. 所有数据源连接凭证使用 AES-256-GCM 加密落盘，日志自动脱敏。

### 验收标准
- [x] 三类数据源 \`testConnection()\` 探活超时严格控制在 5s 内
- [ ] 完成 ClickHouse 百万行批量写入吞吐压测`,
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
    description: `### 背景与目标
重构核心 **可视化节点编排画布 2.0**，支持百级至千级算子节点 \`60fps\` 缩放拖拽、正交/贝塞尔智能连线、环路即时拦截与运行态高亮联动。

### 范围与关键约定
- 视口虚拟化与连线渲染由 CORE-14 承接，右侧属性检查器由 CORE-15 承接。
- 运行态实时高亮与失败日志定位需与 CORE-6 调度引擎在 CORE-16 完成端到端联调。

### 验收标准
- [x] 500 节点画布缩放与拖拽帧率稳定 >= 55fps
- [ ] 连线拖拽时毫秒级拦截非法类型与循环依赖
- [ ] 通过 Chrome / Edge / Safari 跨浏览器兼容性验收（CORE-17）`,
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
    description: `引入四叉树空间索引仅渲染视口 + 200px 缓冲区域，消除大画布缩放后的文字模糊问题。

- [x] 800 节点缩放平移无明显掉帧
- [x] 禁用缩放态冻结 GPU 图层，保证高倍放大字体清晰`,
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
    description: `根据选中算子的 JSON Schema 动态生成属性面板，校验失败时在画布节点右上角实时标红。

- [x] 支持基础表单项、SQL 代码块与 KV 映射编辑器
- [ ] 草稿防抖自动保存与 \`Ctrl+Z\` 撤销恢复`,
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
    description: `打通 CORE-13 编排画布发布、试运行与 CORE-9 SSE 实时节点状态回传闭环。

- [ ] 画布发布前完成 DAG 合法性校验并生成不可变版本快照
- [ ] 失败节点一键展开报错堆栈与上游输入样本`,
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
    description: `### 背景与目标
提供高密度任务运行监控视图，帮助研发与运维快速定位慢算子与报错行，底层复用 CORE-9 流式日志接口。

### 验收标准
- [x] 展示排队、拉取镜像、算子计算、写库各阶段耗时占比
- [x] 支持按 \`ERROR / WARN / INFO\` 过滤与正则关键字高亮
- [ ] 支持一键导出原始日志并跳转关联 Git Commit`,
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
    description: `### 背景与目标
在 CORE-19 全链路压测与 CORE-20 性能调优完成后，采用三阶段渐进式切流方案将旧版数据平台平滑迁移至 3.0。

### 分阶段切流计划
| 阶段 | 流量比例 | 覆盖范围 | 观察窗口 |
| --- | :---: | --- | :---: |
| 阶段一 | \`10%\` | 内部非核心离线报表任务 | 48h |
| 阶段二 | \`50%\` | 核心业务线常规调度（新旧双跑比对） | 72h |
| 阶段三 | \`100%\` | 全量切换（旧集群热备保留 7 天） | 7d |

> 回滚红线：任务失败率较基线上升 \`> 0.5%\` 或端到端调度 P99 延迟超过 \`5s\`，立即执行一键回切。

### 验收标准
- [ ] 阶段一与阶段二双跑结果数据一致性校验 100% 通过
- [ ] 验证一键回滚预案可在 3 分钟内恢复旧集群承载`,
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
