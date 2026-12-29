---
title: Orbit 显式 Git 代码归因指南
description: Orbit 全量 Git 动作追踪原则、排查未归属提交/PR、多对多累加显式关联与任务状态分离规范。
---

# 显式 Git 代码归因指南

## 1. 核心设计原则（必须理解）

- **全量采集，绝不截断**：Orbit 通过 GitHub / Gitee（码云）Webhook 与主动同步采集绑定仓库下的全部 Git 动作，覆盖 `Commit`、`PR`、`Branch`、`Tag`、`Release`、`Merge`、`Revert` 等所有类型。
- **不依赖正则猜测**：Orbit **不会**根据 Commit Message 或 PR 标题里的正则（如 `fix CORE-8`）自动关联任务，避免误关联与漏关联。
- **关联与状态严格分离**：将 Git 动作关联到任务**不会**自动修改任务状态；需要推进任务状态时，必须单独显式调用 `transition_task_status` 或 `update_task`。
- **支持多次累加与多对多**：单个任务可分多次累加关联多个 Commit / PR / Branch；单个跨模块 PR 也可同时归属到多个相关任务。

## 2. 标准归因 SOP

### 场景 A：排查并归属项目下未关联的 Git 动作
1. 若不确定项目 Git 联动状态，先调用 `get_git_integration(project)` 确认已绑定仓库（GitHub / Gitee）与未归属统计（默认返回最新 500 条动作，可传 `limit` 调整）。
2. 并行调用：
   - `list_project_git_events(project, attribution="unlinked")` 获取未归属任务的 Git 动作（可按 `provider: "GITHUB" | "GITEE" | "GIT"`、`kind`、`repoFullName`、`limit` 筛选）；
   - `list_tasks(project)` 获取项目任务列表。
3. 结合仓库上下文（如本地 `git log` / 当前分支）、提交作者、时间与任务标题，先整理一份清晰的 **「Git 动作 → 目标任务」归属建议表** 呈现给用户。
4. **待用户确认后**，调用 `link_task_git_events` 传入已同步的 `gitEventIds` 完成显式关联。

### 场景 B：刚完成本地提交或 PR，立即归属到任务
1. 优先调用 `list_project_git_events(project, attribution="unlinked")` 检查 Webhook 是否已实时同步到该提交/PR：
   - 若已同步：直接取其 ID，通过 `link_task_git_events(task, gitEventIds=[...])` 关联；
   - 若尚未同步（例如本地刚提交、尚未推送或 Webhook 延迟）：通过 `link_task_git_events(task, events=[...])` 直接登记并关联。
2. 关联完成后，询问用户是否需要同步推进任务状态（`transition_task_status`）或补录工时（`log_time`），**切勿擅自变更状态**。

### 场景 C：修正误关联
- 调用 `get_task_detail(task)` 查看任务下已关联的全部 Git 动作及对应 ID；
- 调用 `unlink_task_git_event` 一键解除错误归属，再重新关联到正确任务。
