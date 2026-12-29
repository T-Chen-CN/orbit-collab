---
title: Orbit 连接、多实例管理与权限安全边界
description: 首次 OAuth 2.1 连接、多实例切换、whoami 预检、Policy 2A 边界、高危操作确认与插件更新提醒处理。
---

# 连接、多实例管理与权限安全边界

## 1. 首次连接与多实例管理（本地插件连接器）

- **首次连接**：当尚未绑定 Orbit 实例或登录态失效时，调用 `orbit_connect` 并传入团队的 Orbit 服务器地址（例如 `https://orbit.your-company.com`），不要要求用户手动生成静态 PAT 或手改配置文件。
  - `orbit_connect` 会立即返回一条一次性 OAuth 2.1 + PKCE 授权链接（`authUrl`），同时在后台静默监听本地回环回调。
  - **严格红线**：必须直接把 `authUrl` 发给用户，由用户在**自己的系统浏览器（Chrome / Edge / Safari）**中打开并点击「同意授权并连接」。**严禁使用 Agent 内置浏览器或自动化浏览器代开该链接。**
  - 用户点击同意后，连接器会自动完成换码、落盘凭据并发送工具/资源列表更新通知；随后可调用 `orbit_connection_status` 确认，或直接调用业务工具。
  - 若宿主客户端在首次绑定后未自动刷新工具列表（例如部分版本 Cursor），提醒用户手动刷新/重载一次 Orbit MCP 服务；此后每次启动都会自动加载完整权限工具集。
- **连接诊断**：调用 `orbit_connection_status` 查看当前活跃实例、连通性、登录态、待完成授权链接及已保存的多实例配置档。
- **切换与退出**：使用 `orbit_switch_server` 在多个公司或环境（如 `prod` / `staging`）之间切换；使用 `orbit_logout` 清除本地 `~/.orbit/config.json` 中的凭据。
- **直连客户端说明**：若通过 VS Code / Cursor 一键深链或 `.mcp.json` 直连 `/api/mcp`，无本地 `orbit_*` 工具，由客户端原生 OAuth 2.1 流程负责授权与续期。

## 2. 身份预检与权限边界

- 发起批量查询或任何写操作前，若不确定当前身份、角色或受限范围，先调用 `whoami` 获取：
  - `role`：`ADMIN` / `MEMBER` / `VIEWER`
  - `scopes`：`read` / `write` / `admin`
  - `onlyAssignedToSelf`：是否受限于仅操作本人任务
  - `allowedProjectIds`：是否限定在指定项目白名单内
  - `serverVersion`（及可能附带的 `pluginUpdateHint`）
- **Policy 2A 安全边界**：`MEMBER` 账号全局仅允许修改或删除指派给本人的任务，严禁尝试越权篡改他人任务；若管理员签发了勾选「仅限操作本人任务（`onlyAssignedToSelf: true`）」的受限令牌，同样受此约束。
- **网页端人工安全红线**：账号密码修改、Token 吊销、OAuth 授权管理、永久删除项目等高危安全控制仅限网页端人工操作，MCP 不会暴露此类工具。

## 3. 高危操作二次确认清单

调用以下任一具有破坏性或大范围影响的工具前，**必须先向用户清晰复述目标对象与影响范围，获得明确确认后再执行**：

1. `delete_task`：列出将被删除的任务编号、标题及是否包含子任务。
2. `delete_workflow_status`：确认目标状态列名称与影响项目（且不能删除项目最后一个工作流状态）。
3. `update_team_member(disabled: true)`：确认被停用成员姓名/邮箱；停用会同时吊销其所有活跃会话与 MCP Token。

## 4. 凭据安全与插件版本更新提示

- 严禁在回复、日志、提交信息或代码仓库中输出任何 Access Token、Refresh Token 或 `~/.orbit/config.json` 文件内容。
- 若 `whoami` 或 `orbit_connection_status` 返回 `pluginUpdateHint` / `pluginUpdate.updateAvailable: true`，说明服务端已升级至更高版本：
  - 服务端最新 Skill 可继续通过 `orbit://docs/*` 实时读取；
  - 顺带提醒用户在合适时机更新本地官方插件或重新下载新版 `.mcpb`，以同步最新本地连接器与斜杠指令。
