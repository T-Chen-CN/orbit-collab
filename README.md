# Orbit（星轨协作）

面向中小研发团队的 **AI 原生研发项目协作平台**，集成 WBS 层级规划、看板、支持 FS 依赖级联顺延与撤销的甘特图、成员×日期工时负载热力图、工时复盘报表、Git Webhook 代码联动，以及 **跨桌面端官方 Agent 插件（OAuth 2.1 + PKCE）**。

## 核心能力

- **多视图项目协同**：项目概览、WBS 里程碑/模块/子任务层级树、拖拽排序看板（规范分数索引）、双模式可折叠甘特排期图（支持「按模块/WBS」与「按人员」自由切换、模块/父任务/人员折叠、子任务父级双引导、跨人员拖拽改派、$O(V+E)$ Kahn 拓扑排序自动级联顺延 + 一键撤销）、ELK 关联依赖画布（支持 WBS 模块化复合分区布局、按里程碑多选模块筛选、快捷键新增/秒删与服务端防篡改多步无损撤回）、阻塞风险雷达、项目设置编辑与四重防误删保护，以及全局命令面板（`Cmd/Ctrl + K`）。
- **工时产能与复盘报表**：成员×日期工时负载热力图（支持拖拽调配负责人与排期、自动高亮超载日，并与「按人员甘特排期」双向定位打通）；支持按日期区间筛选与防公式注入的安全 CSV 导出。
- **跨桌面端官方 AI 插件与远程 MCP Server（34 个带标准 Annotations 的分层工具 + 3 个工作流 Prompts）**：
  - 提供独立公开官方插件仓库（`T-Chen-CN/orbit-plugins`）与 Claude Desktop `.mcpb` 安装包，内置免 npm 单文件零依赖 OAuth 2.1 连接器（`packages/orbit-mcp`，支持多 IDE 跨进程原子刷新锁），原生覆盖 **Claude Code、Antigravity、Cursor、VS Code、Claude Desktop、Gemini CLI 与 Codex**；安装后在对话里发送服务器地址、浏览器点击一次「同意授权」即永久生效并自动静默续期。
  - 服务端内置 Streamable HTTP MCP（`/api/mcp`）与标准 **OAuth 2.1 + PKCE（S256）+ 原子轮换 Refresh Token**；按 `read`（13 只读工具，全部标注 `readOnlyHint: true` 免审批打扰）/ `write`（+11 工具）/ `admin`（+10 工具）动态暴露，同时保留高危账号/令牌吊销与永久删除项目仅限网页端人工操作的安全红线。
- **GitHub + Gitee（码云）双平台代码仓与全量 Git 动作追踪**：支持 GitHub OAuth Device Flow 一键设备码授权与 Gitee 私人令牌 / OAuth 2.0 授权（令牌均采用 HKDF + AES-256-GCM 加密存库）、项目多仓库勾选绑定、Webhook 全量实时采集与主动同步（覆盖 Commit / PR / Branch / Tag / Release / Merge / Revert 等所有 Git 动作，绝不截断、不依赖正则猜测且不自动修改任务状态）；未归属任何任务的 Git 动作显性高亮标出，支持在网页端与 MCP 中单任务多次累加关联、多对多归属与一键解绑。
- **实时同步与生产级安全**：基于 SSE 的多标签页实时推送（按角色/项目/用户隔离并支持吊销即时断流）、`tokenVersion` 强制会话失效、账号软停用、有界滑动窗口限流与单机 Docker Compose 自动 HTTPS 部署。

## 技术栈

- **框架与前端**：Next.js 15（App Router + Standalone）、React 19、TypeScript 5、Tailwind CSS v4、`@dnd-kit`
- **数据与认证**：PostgreSQL 16、Prisma 6（正式 SQL Migrations）、`jose`（JWT）、`bcryptjs`
- **AI 协议与测试**：`@modelcontextprotocol/sdk`、Vitest（单元测试 + 隔离 PostgreSQL 集成测试）、ESLint 9

## 快速开始（本地开发）

前置要求：Node.js `>= 22`、`pnpm`、Docker（用于运行本地 PostgreSQL 16）。

```bash
# 1. 复制本地环境变量
cp .env.example .env

# 2. 启动本地 PostgreSQL 16（默认监听 127.0.0.1:5433）
pnpm db:up

# 3. 安装依赖、生成 Prisma Client 并执行数据库迁移
pnpm install
pnpm db:generate
pnpm db:migrate

# 4. 写入本地演示数据（仅限非 production 环境）
pnpm db:seed

# 5. 启动开发服务器（http://localhost:3000）
pnpm dev
```

本地演示数据内置账号密码均为 `orbit123`（管理员 `admin@orbit.dev` 等，详见 `prisma/seed.ts`）。

## 常用校验命令

```bash
pnpm typecheck   # TypeScript 静态类型检查
pnpm lint        # ESLint 代码规范检查
pnpm test        # 运行领域单元测试 + PostgreSQL (orbit_test) 集成测试
pnpm build       # 构建生产产物
```

## 生产部署（单机 Docker Compose + 自动 HTTPS）

Orbit 面向中小团队单机单实例部署（无需额外运维 Redis），内置 PostgreSQL 16、Next.js Standalone 容器与 Caddy 自动 HTTPS。

```bash
cp .env.production.example .env
# 填写域名、高强度 POSTGRES_PASSWORD 与 JWT_SECRET
docker compose -f docker-compose.prod.yml up -d --build
# 启动后直接打开 https://你的域名，在浏览器交互式创建首位管理员（创建后初始化入口自动永久锁定）

# 后续版本更新：
# 方式一（推荐）：Orbit 后台默认每 6 小时自动轮询 GitHub Releases，发现新版本后管理员可在「团队与工作流 → 系统版本与安全升级」直接点击「一键升级」（由内置隔离 updater 容器拉取 GHCR 正式镜像、备份数据库、平滑替换并支持失败自动回滚）。
# 方式二（宿主机 CLI 备选）：
./deploy/upgrade.sh            # 升至最新 main
./deploy/upgrade.sh vX.Y.Z     # 或升至指定 Release Tag
./deploy/upgrade.sh --rollback # 一键回滚上一版本镜像
```

完整部署、Nginx 替代方案、远程 MCP OAuth 2.1 验证与数据备份说明请参阅 [DEPLOY.md](./DEPLOY.md)。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
