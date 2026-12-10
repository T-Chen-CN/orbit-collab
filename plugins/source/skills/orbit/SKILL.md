---
name: orbit
description: >-
  Connect to and operate your team's Orbit (星轨协作) R&D collaboration platform via
  the official Orbit MCP plugin. Use when managing Orbit projects, tasks, subtasks,
  milestones, modules, blockers, Gantt schedules, team workload, time reports, or
  explicitly attributing Git commits/PRs/branches to tasks.
---

# Orbit（星轨协作）官方 Agent 协作指南

本插件通过标准 **OAuth 2.1 + PKCE** 接入私有部署的 Orbit 研发协作平台，提供 33 个按角色/权限动态暴露的 MCP 工具与 3 个内置工作流 Prompt。

## 必守核心红线（始终生效）

1. **真实数据优先**：严禁凭空编造项目 Key、任务编号（如 `CORE-8`）、进度或工时数据，一切以 Orbit MCP 工具返回为准。
2. **OAuth 浏览器红线**：`orbit_connect` 返回一次性授权链接（`authUrl`）后，**必须直接发给用户在自己的系统浏览器（Chrome / Edge / Safari）中打开并同意授权，严禁使用 Agent 内置浏览器或自动化浏览器代开**。
3. **权限与高危确认**：批量或写操作前先调 `whoami` 确认身份与权限边界；`MEMBER` 仅允许修改/删除本人任务；调用 `delete_task`、`delete_workflow_status`、`update_team_member(disabled: true)` 前必须复述影响范围并征得用户确认。
4. **预估工时、任务正文、主线关联与显式 Git 归因**：`create_task` / `split_subtasks` 强制要求 `estimatedHours > 0`，创建较大任务或拆解子任务前请遵循 `references/task-authoring.md` 编写面向人类阅读与勾选验收的结构化 Markdown 正文；创建或拆解任务前先审视项目现有主线拓扑，按是否影响主线交付决定是否调用 `manage_task_dependency` 接入主线（独立可补强/内部任务保持独立，不强挂主线，详见 `references/planning-and-gantt.md`）；Git 关联必须使用 `link_task_git_events` 显式归因，**不会**自动流转任务状态，如需改状态请单独调 `transition_task_status`。
5. **严禁泄露凭据**：任何情况下不得在对话、提交信息或仓库文件中输出访问令牌、刷新令牌或本地凭据内容。

## 按需读取专题文档（路由表）

请根据当前任务场景按需读取对应专题（本地插件宿主直接读取相对路径；MCP 直连或桥接客户端读取对应的 MCP Resource URI）：

| 场景 / 需求 | 本地参考路径 | MCP Resource URI | 涵盖内容 |
| --- | --- | --- | --- |
| 首次连接、多实例切换、权限与安全排查 | `references/auth-and-security.md` | `orbit://docs/auth-and-security` | `orbit_connect` 流程、多实例管理、Policy 2A、高危操作确认清单与插件版本更新提示 |
| 创建/拆解任务、关联画布主线依赖、甘特排期与工时填报 | `references/planning-and-gantt.md` | `orbit://docs/planning-and-gantt` | WBS 层级、`estimatedHours` 约定、主线接入与收敛研判、FS 依赖顺延与 `restore_schedule_batch` 撤销 |
| 编写高质量任务标题、正文与可勾选验收清单 | `references/task-authoring.md` | `orbit://docs/task-authoring` | AI 写/人读 Markdown 契约、四类任务正文骨架、表格/任务编号联动与 `qualityHints` 处理 |
| 代码提交 / PR / 分支显式归因到任务 | `references/git-attribution.md` | `orbit://docs/git-attribution` | 全量 Git 动作排查、未归属比对、`link_task_git_events` 多对多累加归因与状态分离 |
| 每日站会、阻塞排查、负载调配与工时复盘 | `references/standup-and-review.md` | `orbit://docs/standup-and-review` | 站会摘要、风险雷达、成员负荷超载调配、预估 vs 实际工时偏差复盘模板 |
| 管理员项目搭建、成员/工作流配置与 33 工具速查 | `references/admin-and-workflows.md` | `orbit://docs/admin-and-workflows` | 管理员项目/里程碑/模块/工作流/Webhook 配置与 33 个分级工具全览 |
