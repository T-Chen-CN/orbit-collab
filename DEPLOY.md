# Orbit（星轨协作）部署与开发指南

本指南覆盖 **生产环境单机 Docker Compose 部署（PostgreSQL 16 + Next.js Standalone + Caddy 自动 HTTPS）** 与 **本地 PostgreSQL 16 开发环境**，确保 Web 协同、SSE 实时推送、远程 **MCP OAuth 2.1 / Device Flow 授权** 与 **GitHub / GitLab / Gitee Webhook** 全部开箱即用。

> **部署形态说明**：Orbit 面向中小研发团队的 **单机单实例部署**，实时事件总线（SSE）与接口限流器运行在进程内存中，无需额外运维 Redis。请勿将同一数据库挂载给多个并行 `orbit` 容器副本；如需横向扩容，需先将 `src/server/realtime/bus.ts` 与 `src/server/security/rate-limit.ts` 接入共享后端。

---

## 一、前置要求

- 云服务器（Linux x86_64/ARM64，建议 2 核 4G 及以上）
- 已安装 Docker Engine (`>= 24`) 与 Docker Compose v2 (`docker compose version`)
- 已准备域名（如 `orbit.your-company.com`），并将 DNS A 记录指向云服务器公网 IP
- 云安全组 / 防火墙已放行 **80/TCP** 与 **443/TCP**（Caddy 自动申请与续签 Let's Encrypt 证书所需）

---

## 二、生产一键启动（Docker Compose + 自动 HTTPS）

```bash
# 1. 上传或拉取代码到服务器
cd /opt/orbit

# 2. 复制并填写生产环境变量
cp .env.production.example .env
# 生成高强度密钥分别填入 POSTGRES_PASSWORD 与 JWT_SECRET（>=32 位）
openssl rand -hex 32
nano .env

# 3. 构建并后台启动 PostgreSQL + Orbit + Caddy
docker compose -f docker-compose.prod.yml up -d --build

# 4. 查看健康状态与启动日志
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f orbit
```

### 首次启动初始化行为（支持 Web 交互引导与脚本无人值守两种模式）

- 容器启动时会自动执行 **`prisma migrate deploy`**，仅运行受版本控制的正式 SQL 迁移，不会执行破坏性的 `db push`。
- **模式 A（推荐默认）：Web 浏览器直接交互式初始化（`ORBIT_BOOTSTRAP_ADMIN=false`）**
  - **无需在 `.env` 中存放管理员密码**。
  - 容器启动后，直接在浏览器访问 `https://orbit.your-company.com`，系统检测到空库会自动进入「首次初始化工作台」页面，由你亲自设置管理员姓名、邮箱与密码。
  - 首位管理员创建成功后，`/api/auth/setup` 将通过数据库级并发锁**永久锁定失效**（后续任何请求返回 `403`），并自动登录进入工作台。
- **模式 B（可选）：环境变量无人值守初始化（`ORBIT_BOOTSTRAP_ADMIN=true`）**
  - 数据库为空时，启动脚本执行 `node prisma/bootstrap.mjs`，依据 `ORBIT_ADMIN_EMAIL` / `ORBIT_ADMIN_NAME` / `ORBIT_ADMIN_PASSWORD` 创建唯一初始管理员（要求密码 ≥ 8 位且拒绝常见弱口令/占位符，绝不写入演示账号或默认密码）。
- 首次登录后，可在左侧 **「团队与工作流」** 创建项目、成员账号与自定义工作流状态，并可随时修改个人密码或重置成员密码。

---

## 三、验证核心服务与远程 MCP OAuth 2.1

```bash
# 1. 服务与数据库健康检查
curl -fsS https://orbit.your-company.com/api/health

# 2. 验证 MCP OAuth 2.1 发现文档（需返回 https:// 域名）
curl -fsS https://orbit.your-company.com/.well-known/oauth-protected-resource
curl -fsS https://orbit.your-company.com/.well-known/oauth-authorization-server
```

当以上两个 `.well-known` 接口均返回 `200 OK` 且所有端点为 `https://orbit.your-company.com/...` 时，团队成员在 Cursor / VS Code / Claude / Windsurf / Antigravity 中仅需配置：

```
https://orbit.your-company.com/api/mcp
```

Agent 即可通过 OAuth 2.1（PKCE）或 Device Flow 完成登录授权。若团队使用其他自定义协议的桌面 IDE，可在 `.env` 中通过 `ORBIT_OAUTH_EXTRA_SCHEMES=custom-ide` 扩展回调白名单。

---

## 四、配置 Git 代码仓 Webhook（GitHub / GitLab / Gitee）

1. 使用管理员账号登录 Orbit，进入左侧 **「Git 代码联动」** 页面。
2. 复制当前项目的 **Webhook Payload URL**（形如 `https://orbit.your-company.com/api/webhooks/git/CORE`）与 **Webhook Secret**（仅管理员可见，支持一键轮换）。
3. 在对应代码托管平台的仓库 Webhook 设置中粘贴 URL 与密钥，勾选 `Push` 与 `Pull Request / Merge Request` 事件：
   - **GitHub**：使用 `X-Hub-Signature-256`（HMAC-SHA256）验签。
   - **GitLab**：使用 `X-Gitlab-Token` 常量时间比对验签。
   - **Gitee**：同时兼容传统 `X-Gitee-Token` 明文密钥校验与新版 **签名密钥模式**（`X-Gitee-Timestamp` + HMAC-SHA256）。
4. 研发人员在 Commit 信息、PR 标题或分支名中包含任务编号（如 `feat(CORE-8): 实现分布式锁`），系统将自动验签、记录关联并在真实开启/合并 PR 时按规则推进状态（仅标签/描述编辑不会误改任务状态，且已完成任务不会被回退）。

---

## 五、使用自有 Nginx 替代 Caddy（可选）

若服务器已运行 Nginx，可注释掉 `docker-compose.prod.yml` 中的 `caddy` 服务并将 `orbit` 的 `expose: ["3000"]` 改为 `ports: ["127.0.0.1:3000:3000"]`，然后参考 [`deploy/nginx.conf.example`](deploy/nginx.conf.example) 配置反向代理。

> **关键注意事项**：
> 1. `/api/events`（SSE 实时推送）与 `/api/mcp`（Streamable HTTP MCP）**必须关闭缓冲与压缩**（`proxy_buffering off; gzip off; proxy_read_timeout 3600s;`）。
> 2. 反向代理必须覆盖写入 **`X-Real-IP`**（如 Nginx `proxy_set_header X-Real-IP $remote_addr;` 或 Caddy `header_up X-Real-IP {remote_host}`），并配合 `ORBIT_TRUST_PROXY=true` 确保登录限流读取真实客户端 IP 而非伪造头。

---

## 六、本地开发环境（PostgreSQL 16）

开发与生产统一使用 PostgreSQL，不再维护独立的 SQLite Schema：

```bash
# 1. 复制本地环境变量
cp .env.example .env

# 2. 启动本地 PostgreSQL 16 容器（默认监听 127.0.0.1:5433，可通过 ORBIT_PG_PORT 自定义）
pnpm db:up

# 3. 安装依赖、生成 Prisma Client 并执行迁移
pnpm install
pnpm db:generate
pnpm db:migrate

# 4. 写入本地演示数据（仅限非 production 环境）
pnpm db:seed

# 5. 启动本地开发服务器
pnpm dev
```

---

## 七、日常运维与数据备份

```bash
# PostgreSQL 逻辑备份
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U orbit orbit | gzip > orbit-backup-$(date +%F).sql.gz

# 从备份恢复
gunzip -c orbit-backup-YYYY-MM-DD.sql.gz | \
  docker compose -f docker-compose.prod.yml exec -T postgres psql -U orbit orbit

# 推荐：使用内置一键安全升级脚本（自动先备份数据库 + 保留上一版回滚镜像 + 注入版本元数据）
./deploy/upgrade.sh              # 升级至最新 main
./deploy/upgrade.sh v1.1.0       # 或升级至指定 GitHub Release 版本
./deploy/upgrade.sh --rollback   # 升级异常时一键切回上一版镜像
```

> 管理员登录后也可在工作台 **「团队与工作流 → 系统版本与安全升级」** 面板查看当前版本号/Commit，并一键检查 GitHub Releases 最新版本与更新说明。
