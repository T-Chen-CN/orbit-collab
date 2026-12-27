# Orbit（星轨协作）部署与开发指南

本指南覆盖 **生产环境单机 Docker Compose 部署（PostgreSQL 16 + Next.js Standalone + Caddy 自动 HTTPS）** 与 **本地 PostgreSQL 16 开发环境**，确保 Web 协同、SSE 实时推送、**跨桌面端官方 AI 插件与远程 MCP OAuth 2.1 授权** 与 **GitHub / Gitee 双平台代码仓联动及 Webhook 实时采集** 全部开箱即用。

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
- **安全隔离与密钥保护**：`docker-compose.prod.yml` 将网络划分为 `frontend`（Caddy + Orbit）与仅限内部通信的 `backend`（Orbit + PostgreSQL，`internal: true`），公网与 Caddy 均无法直连 `postgres:5432`；启动脚本会自动对含特殊字符的 `POSTGRES_PASSWORD` 进行 URL 编码并在完成初始化后从 Node 进程环境中清除明文数据库/引导凭据。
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
curl -fsS https://orbit.your-company.com/.well-known/oauth-protected-resource/api/mcp
curl -fsS https://orbit.your-company.com/.well-known/oauth-authorization-server
```

当以上两个 `.well-known` 接口均返回 `200 OK` 且所有端点为 `https://orbit.your-company.com/...` 时，团队成员在 Cursor / VS Code / Claude / Windsurf / Antigravity 中仅需配置：

```
https://orbit.your-company.com/api/mcp
```

安装官方插件（`T-Chen-CN/orbit-plugins`）后向 Agent 发送服务器地址，或直接配置上述远程端点，即可通过标准 OAuth 2.1（PKCE）完成浏览器登录授权。常见安全扩展环境变量（可在 `.env` 中按需配置）：

- `ORBIT_OAUTH_EXTRA_SCHEMES`：扩展允许的桌面 IDE 自定义回调协议（逗号分隔，如 `custom-ide`）。
- `ORBIT_OAUTH_ALLOWED_REDIRECT_HOSTS`（Policy 3A 可选白名单）：限制外部 HTTPS OAuth 回调域名白名单（逗号分隔，支持精确域名或 `.your-company.com` 后缀；留空时允许标准 HTTPS 客户端回调，配置后除本机回环地址与已允许桌面 IDE 协议外，仅放行白名单内的 HTTPS 域名）。
- `ORBIT_MCP_ALLOWED_ORIGINS`：允许浏览器端跨域访问 `/api/mcp` 的额外 Origin 列表（逗号分隔完整 Origin，如 `https://mcp-console.your-company.com`；默认仅允许 Orbit 自身公网 Origin）。

---

## 四、配置 GitHub / Gitee 双平台代码仓联动

1. 使用管理员账号登录 Orbit，进入左侧 **「代码仓联动」** 页面，在顶部切换 **GitHub** 或 **Gitee（码云）**：
   - **连接 GitHub**：点击 **「一键连接 GitHub」**，在弹窗中复制 8 位设备授权码并打开 GitHub 设备授权页完成确认（基于 RFC 8628 Device Flow，无需配置回调域名与 Client Secret；自建应用可设置 `ORBIT_GITHUB_OAUTH_CLIENT_ID`）。
   - **连接 Gitee（码云）**：点击 **「连接 Gitee 账号」**，直接粘贴 Gitee 私人令牌（勾选 `user_info`、`projects`、`pull_requests`、`hook` 权限，零 `.env` 配置开箱即用），或配置 `ORBIT_GITEE_CLIENT_ID` / `ORBIT_GITEE_CLIENT_SECRET` 后使用 OAuth 2.0 一键跳转授权。所有令牌在数据库中均采用 `HKDF-SHA256` + `AES-256-GCM` 加密存储。
2. 连接完成后，在任意项目中点击 **「绑定仓库」** 搜索并勾选一个或多个 GitHub / Gitee 仓库：
   - **公网 HTTPS 实例**：Orbit 自动调用对应平台 OpenAPI 在目标仓库安装 Webhook（GitHub 使用 `X-Hub-Signature-256` HMAC-SHA256 验签，Gitee 使用 `encryption_type=1` 签名密钥 `X-Gitee-Timestamp` + `X-Gitee-Token` HMAC-SHA256 验签，同时兼容 Gitee WebHook 密码模式），轮换密钥或解绑仓库时自动同步远端。
   - **本地 / 内网实例**：可随时点击已绑定仓库右侧的 **「立即同步」** 主动拉取全量 Commit、PR、分支、标签与发布记录。
3. **显式任务归属（无正则猜测、不自动篡改任务状态）**：Webhook 与主动同步将全量捕获仓库动作并原样入库，未关联任务的动作显性标记为「未归属」，由研发成员在网页端或通过 AI Agent（`link_task_git_events`）显式归属至对应任务；需要流转任务状态时通过看板或 `transition_task_status` 独立执行。
4. 如需绕过自动安装，也可展开页面中的 **「高级 · 手动 Webhook 凭据」** 复制 Payload URL 与 Secret 在 GitHub / Gitee 仓库后台手动配置。

---

## 五、使用自有 Nginx 替代 Caddy（可选）

若服务器已运行 Nginx，可注释掉 `docker-compose.prod.yml` 中的 `caddy` 服务并将 `orbit` 的 `expose: ["3000"]` 改为 `ports: ["127.0.0.1:3000:3000"]`，然后参考 [`deploy/nginx.conf.example`](deploy/nginx.conf.example) 配置反向代理。

> **关键注意事项**：
> 1. `/api/events`（SSE 实时推送）与 `/api/mcp`（Streamable HTTP MCP）**必须关闭缓冲与压缩**（`proxy_buffering off; gzip off; proxy_read_timeout 3600s;`）。
> 2. 反向代理必须覆盖写入真实客户端 IP 头（如 Nginx `proxy_set_header X-Real-IP $remote_addr;` 或 Caddy `header_up X-Real-IP {remote_host}`），并配合 `ORBIT_TRUST_PROXY=true` 与 `ORBIT_PROXY_IP_HEADER=x-real-ip`（若链路使用 `X-Forwarded-For` 可显式设为 `x-forwarded-for`，系统将仅读取最右侧可信代理追加的 IP）确保登录限流读取真实客户端 IP 而非伪造头。
> 3. Nginx 配置中请将 `orbit.example.com` 统一替换为实际域名，避免将未经校验的 `$host` 直接写入重定向或 `X-Forwarded-Host`。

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

> 建议将备份文件保存在代码仓库目录之外（例如 `~/orbit-backups` 或通过 `.env` / 环境变量 `ORBIT_BACKUP_DIR=/var/backups/orbit` 指定），避免误纳入 Docker 构建上下文或 Git 仓库。

```bash
# PostgreSQL 二进制自定义格式逻辑备份（推荐，与 upgrade.sh 一致）
mkdir -p ~/orbit-backups && chmod 700 ~/orbit-backups
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U orbit -d orbit -Fc > ~/orbit-backups/orbit-$(date -u +%Y%m%dT%H%M%SZ).dump

# 验证备份归档可读
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore -l < ~/orbit-backups/orbit-YYYYMMDDTHHMMSSZ.dump | head

# 从备份恢复（务必先停止 orbit，避免活跃连接阻塞 --clean 清理）
docker compose -f docker-compose.prod.yml stop orbit
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore -U orbit -d orbit --clean --if-exists --no-owner --single-transaction \
  < ~/orbit-backups/orbit-YYYYMMDDTHHMMSSZ.dump
docker compose -f docker-compose.prod.yml start orbit

# 方式一（推荐）：Web 管理面板自动巡检 + 一键安全升级
# docker-compose.prod.yml 已内置隔离的 updater 容器（位于 internal-only 网络，不向 Web 容器暴露 docker.sock）：
# 1. Orbit 后台默认每 6 小时自动轮询 GitHub Releases（可通过 ORBIT_UPDATE_CHECK_INTERVAL_MINUTES 调整），发现新正式版本后在侧边栏向管理员弹出提醒。
# 2. 管理员进入「团队与工作流 → 系统版本与安全升级」，点击「一键升级至 vX.Y.Z」，即可自动完成：
#    预检 -> 拉取 GHCR 正式镜像 -> 备份并校验 PostgreSQL（存入 orbit_updater_data 卷）-> 保留回滚镜像快照 -> 平滑切换 orbit 容器并执行迁移 -> 健康检查（失败自动回滚）-> 自动同步更新 updater 自身至对应版本镜像。
# 3. 升级后如需回退，可直接在面板点击「一键回滚至上一版本」。

# 方式二（CLI 备选 / 源码级更新）：宿主机安全升级脚本（同步变更 Caddyfile / compose 时使用）
./deploy/upgrade.sh                                                     # 升级至最新 main
./deploy/upgrade.sh vX.Y.Z                                              # 或升级至指定 GitHub Release 版本
./deploy/upgrade.sh --rollback                                          # 仅回滚至上一健康版本镜像与 Git 引用
./deploy/upgrade.sh --rollback --restore-db ~/orbit-backups/pre-upgrade-.../orbit.dump  # 同时回滚数据库
```

> 可选环境变量：`ORBIT_UPDATE_CHECK_INTERVAL_MINUTES`（定时检查周期，默认 `360` 分钟，设为 `0` 关闭）、`ORBIT_GITHUB_TOKEN` / `ORBIT_REGISTRY_USERNAME` / `ORBIT_REGISTRY_TOKEN`（私有仓库/GHCR 可选认证）、`ORBIT_BACKUP_DIR`（CLI 脚本备份目录，默认 `$HOME/orbit-backups`，自动保留最近 10 份）、`ORBIT_BACKUP_HOOK`（自定义备份脚本路径）。
