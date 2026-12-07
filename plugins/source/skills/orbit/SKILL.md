---
name: orbit
description: >-
  Connect to and operate your team's Orbit (星轨协作) R&D collaboration platform via
  the official Orbit MCP plugin. Use when managing Orbit projects, tasks, subtasks,
  milestones, modules, blockers, Gantt schedules, team workload, time reports, or
  explicitly attributing Git commits/PRs/branches to tasks.
---

# Orbit（星轨协作）官方 Agent 协作指南

本插件内置零依赖 Orbit 官方 MCP 连接器，通过标准 **OAuth 2.1 + PKCE** 浏览器登录接入你们团队私有部署的 Orbit 实例，不接触账号密码或明文静态密钥。

## 1. 首次连接与多实例管理

- **首次连接**：当尚未绑定 Orbit 实例时，调用 `orbit_connect` 并传入用户的 Orbit 服务器地址（例如 `https://orbit.your-company.com`）。
  - `orbit_connect` 会立即返回一条一次性 OAuth 2.1 授权链接（`authUrl`），同时在后台静默监听本地回调。
  - **关键规则**：必须直接把 `authUrl` 发给用户，请用户在**自己的系统浏览器（Chrome / Edge / Safari）**中打开并点击「同意授权并连接」。**严禁使用 Agent 内置浏览器或自动化浏览器代开该链接！**
  - 用户在系统浏览器点击同意后，本地连接器会自动完成换码、写入凭据并推送工具列表更新通知；随后可调用 `orbit_connection_status` 确认或直接使用 Orbit 工具。
  - 若当前桌面端客户端未自动刷新工具列表（例如部分版本 Cursor），请提醒用户刷新/重载一次 Orbit MCP 服务，之后每次启动都将自动加载完整权限工具集。
- **状态检查**：调用 `orbit_connection_status` 查看当前活跃实例、登录状态、待完成的授权链接、已保存的多实例配置档与连通性。
- **切换/退出**：使用 `orbit_switch_server` 在多个公司/环境实例间切换；使用 `orbit_logout` 清除本地凭据。

## 2. 权限与安全边界（严格遵守）

- 发起批量或写操作前，若不确定当前身份与权限范围，先调用 `whoami` 确认 `role`（`ADMIN` / `MEMBER` / `VIEWER`）、`scopes`、`onlyAssignedToSelf` 及 `allowedProjectIds`。
- **Policy 2A 边界**：`MEMBER` 账号全局仅允许修改/删除指派给本人的任务，禁止越权篡改他人任务。
- **高危操作先确认**：调用 `delete_task`、`delete_workflow_status`、`update_team_member(disabled: true)` 前，必须向用户明确复述影响范围并征得确认。
- **严禁泄露凭据**：任何情况下不得在对话或代码仓库中输出访问令牌、刷新令牌或本地凭据文件内容。

## 3. 33 个核心工具分类速查

### 只读查询（13 个，标记 `readOnlyHint: true`）
- **身份与团队**：`whoami`、`list_projects`、`list_team_members`
- **项目与任务**：`get_project_overview`、`get_my_tasks`、`list_tasks`、`get_task_detail`
- **排期、负荷与复盘**：`get_gantt_schedule`、`get_team_workload`、`list_blockers`、`get_time_report`
- **Git 动作追踪**：`get_git_integration`、`list_project_git_events`

### 研发写操作（11 个，需 `write` 权限）
- **任务与拆解**：`create_task`、`split_subtasks`、`update_task`、`delete_task`
- **状态与风险**：`transition_task_status`、`toggle_task_blocker`
- **依赖与排期**：`manage_task_dependency`、`restore_schedule_batch`、`log_time`
- **显式 Git 归因**：`link_task_git_events`、`unlink_task_git_event`

### 项目管理（9 个，需 `ADMIN` + `admin` 权限）
- **结构规划**：`create_project`、`create_milestone`、`create_module`
- **成员与工作流**：`create_team_member`、`update_team_member`、`create_workflow_status`、`update_workflow_status`、`delete_workflow_status`
- **Git 采集开关**：`update_git_config`

## 4. 高频研发协作 SOP

### A. 创建与拆分任务
- `create_task` 和 `split_subtasks` **强制要求**填写大于 0 的 `estimatedHours`（预估工时，单位小时）；若用户未给出，先结合任务复杂度提出建议值或询问确认。
- 调整 `update_task` 起止排期可能触发下游 FS 依赖级联顺延；如触发非预期顺延，可立即通过 `restore_schedule_batch` 批量恢复快照。

### B. 显式 Git 代码归因（不依赖正则猜测）
- Orbit 采集项目下所有 Git 动作（Commit / PR / Branch / Tag / Release / Merge / Revert），**不会**靠提交标题正则自动关联任务，也**不会**自动修改任务状态。
- 完成代码提交或 PR 后，优先先调用 `list_project_git_events(project, attribution="unlinked")` 查找已同步的未归属动作并传 `gitEventIds` 调用 `link_task_git_events`；若尚未同步，直接通过 `events` 参数登记并关联（单任务可多次累加关联多条提交/PR）。
- 需要推进任务状态时，应显式调用 `transition_task_status` 或 `update_task`。

### C. 每日站会与迭代复盘
- **站会汇总**：串联 `whoami` + `get_my_tasks` + `list_blockers`，按「进行中 / 阻塞超期 / 今日优先」输出简明列表。
- **迭代复盘**：串联 `get_project_overview` + `get_team_workload` + `get_time_report`，重点标出超载成员日与工时超支任务。
