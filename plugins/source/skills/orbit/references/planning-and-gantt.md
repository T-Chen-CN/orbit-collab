---
title: Orbit 任务规划、拆解、甘特排期与工时填报
description: WBS 层级规划、创建与拆解任务必填预估工时、FS 依赖级联顺延与批量快照撤销、状态流转与工时填报 SOP。
---

# 任务规划、拆解、甘特排期与工时填报

## 1. WBS 层级与创建前准备

Orbit 项目采用清晰的多层研发规划结构：
`Project（项目） → Milestone（里程碑） / Module（功能模块） → Task（父任务） → Subtask（子任务）`

在创建或调整任务前：
- 不确定项目结构或可用状态列/模块时，先调用 `get_project_overview(project)` 获取 `milestones`、`modules` 与 `statuses`。
- 需要指派负责人时，先调用 `list_team_members()` 确认成员 ID 与每日标准工时产能（`dailyCapacityHours`），避免凭空猜测 ID。

## 2. 创建与拆解任务（强制预估工时）

- **`create_task` 与 `split_subtasks` 强制要求填写大于 0 的 `estimatedHours`（单位：小时）**。
  - 若用户未提供预估工时，先结合任务复杂度提出合理建议值（如 2h / 4h / 8h）并请用户确认，或明确说明估算依据，切勿省略该字段导致参数校验失败。
- **内容与验收规范**：Orbit Web 端面向人类阅读与直接勾选验收；调用 `create_task` 或 `split_subtasks` 时，请按 `references/task-authoring.md`（`orbit://docs/task-authoring`）编写精炼标题、结构化 Markdown `description` 与 `- [ ]` 验收清单。
- **拆分父任务**：优先使用 `split_subtasks` 将较大的需求/任务拆解为可执行的子任务链，保证每个子任务有清晰的标题、精简的 `description`（交付物 + 验收点）、负责人（如适用）和正向 `estimatedHours`。
- **查看上下文**：修改复杂任务前，先调 `get_task_detail(task)` 确认子任务进度、已有依赖关系、已录工时与已关联 Git 动作。

## 3. 甘特排期、FS 依赖与级联顺延恢复

- 调用 `get_gantt_schedule(project)` 可一次性获取项目内所有任务的起止时间与 FS（Finish-to-Start）前后置依赖链。
- 使用 `manage_task_dependency` 建立或移除任务间的 FS 依赖关系（系统内置 DAG 环路保护，禁止成环）。
- **级联顺延保护**：通过 `update_task` 修改任务起止日期时，可能触发下游 FS 依赖任务的自动级联顺延：
  - 若工具返回触发了非预期的级联顺延，可立即使用返回的排期快照调用 `restore_schedule_batch` 一键批量恢复原排期；
  - 涉及大范围排期调整时，建议先向用户汇报预计受影响的下游任务再落盘。

## 4. 状态流转、阻塞标记与工时填报

- **状态推进**：使用 `transition_task_status` 推进任务状态列（如 `待处理 → 进行中 → 已完成`），状态名/ID 以 `get_project_overview` 返回的 `statuses` 为准。
- **阻塞标记**：遇到外部依赖或技术卡点时，调用 `toggle_task_blocker` 标记阻塞并写明清晰可行动的卡点原因；解除阻塞时同样调用该工具清除标记。
- **工时填报**：完成阶段性开发或任务收尾后，使用 `log_time` 记录实际投入工时（小时）与简明工作说明，供后续 `get_time_report` 复盘使用。
