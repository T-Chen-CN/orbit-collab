---
title: Orbit 管理员配置与 34 个分级工具全览
description: 管理员项目/里程碑/模块/成员/工作流/Git Webhook 配置规范，以及只读、写操作、管理员三层共 34 个工具分类速查。
---

# 管理员配置与 34 个分级工具全览

## 1. 管理员专项操作规范（需 `ADMIN` + `admin` Scope）

- **新项目冷启动标准顺序**：
  1. `create_project` 创建项目与项目 Key；
  2. `create_milestone` 与 `create_module` 搭建阶段里程碑与功能模块骨架；
  3. 按需通过 `create_workflow_status` / `update_workflow_status` 调整看板列；
  4. 最后再批量创建任务并挂接到对应模块与里程碑。
- **成员管理**：
  - `create_team_member` 新建团队成员时需明确角色（`ADMIN` / `MEMBER` / `VIEWER`）与合理的每日标准工时产能；
  - `update_team_member` 支持修改角色、职位、产能或软停用账号；**执行软停用（`disabled: true`）前必须先经用户明确确认**（停用会立即吊销其所有登录态与 MCP Token）。
- **工作流状态变更**：
  - 调整前先用 `get_project_overview(project)` 查看现有 `statuses` 顺序与默认列；
  - 调用 `delete_workflow_status` 前必须经用户明确确认，且不能删除项目的最后一个状态列。
- **Git Webhook 开关**：
  - `update_git_config` 仅启停项目的 GitHub / Gitee Webhook 事件接收，不会轮换或暴露明文密钥，也不会改动任何任务状态。

## 2. 34 个核心工具分级速查

### 只读查询（13 个，全部标记 `readOnlyHint: true`）
- **身份与团队**：`whoami`、`list_projects`、`list_team_members`
- **项目与任务**：`get_project_overview`、`get_my_tasks`、`list_tasks`、`get_task_detail`
- **排期、负荷与复盘**：`get_gantt_schedule`、`get_team_workload`、`list_blockers`、`get_time_report`
- **Git 动作追踪**：`get_git_integration`、`list_project_git_events`

### 研发写操作（11 个，需 `write` 权限；`MEMBER` 受 Policy 2A 本人任务边界约束）
- **任务与拆解**：`create_task`、`split_subtasks`、`update_task`、`delete_task`
- **状态与风险**：`transition_task_status`、`toggle_task_blocker`
- **依赖、排期与工时**：`manage_task_dependency`、`restore_schedule_batch`、`log_time`
- **显式 Git 归因**：`link_task_git_events`、`unlink_task_git_event`

### 项目管理（10 个，需 `ADMIN` + `admin` 权限）
- **结构规划与项目设置**：`create_project`、`update_project`、`create_milestone`、`create_module`
- **成员与工作流**：`create_team_member`、`update_team_member`、`create_workflow_status`、`update_workflow_status`、`delete_workflow_status`
- **Git 采集开关**：`update_git_config`

### 内置工作流 Prompts（3 个）
- `daily_standup`（每日站会与待办汇总）
- `attribute_git_events`（未归属 Git 动作显式归因）
- `sprint_health_check`（迭代健康度与工时复盘）
