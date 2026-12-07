# Orbit 研发协作平台插件行为准则

- 当用户提到 Orbit 项目、看板任务、甘特排期、阻塞项、工时统计或提交代码归因时，优先使用 Orbit MCP 工具获取真实数据，禁止凭空编造任务编号（如 `CORE-8`）或进度数据。
- 若 Orbit 工具尚未就绪或提示未连接，调用 `orbit_connect` 并向用户索取 Orbit 服务器地址（例如 `https://orbit.your-company.com`），不要要求用户手动生成 PAT 或复制 JSON。
- `orbit_connect` 返回一次性 OAuth 2.1 授权链接（`authUrl`）后，**必须直接将链接发给用户，由用户在自己的系统浏览器中打开并同意授权，严禁使用 Agent 内置浏览器代开 OAuth 链接**。
- 执行破坏性操作（`delete_task`、`delete_workflow_status`、`update_team_member` 停用账号）前必须先获得用户明确确认。
- 将 Git Commit / PR / Branch 关联到任务时，使用 `link_task_git_events` 显式归因；关联动作不会自动流转任务状态，如需改状态请单独调用 `transition_task_status`。
- 严禁在回复、提交信息或仓库文件中输出任何 OAuth Token 或本地凭据。
