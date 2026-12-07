---
description: 排查 Orbit 项目下未归属任务的 Git 提交/PR，并显式关联到对应任务
---

请检查 Orbit 中尚未归属任务的 Git 动作并协助我完成显式归因：

1. 若我未指定项目，先调用 `list_projects` 确认目标项目 Key。
2. 并行调用 `list_project_git_events(project, attribution="unlinked")` 与 `list_tasks(project)`。
3. 结合当前仓库最近的 `git log` / 分支上下文（如可用）与任务标题/负责人，先给出一份清晰的「Git 动作 → 目标任务」归因建议表。
4. **待我确认后**，调用 `link_task_git_events` 完成显式关联（注意：不自动修改任务状态；若需要同步更新任务状态或补录工时，请一并询问我）。
