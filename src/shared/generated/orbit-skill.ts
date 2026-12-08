// AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
// Source of truth:
//   - plugins/source/skills/orbit/SKILL.md
//   - plugins/source/skills/orbit/references/*.md
//   - plugins/source/rules/AGENTS.md
// Regenerate via: pnpm skill:sync (also runs automatically in pnpm mcp:build / pnpm plugin:build)

export interface OrbitSkillResourceDoc {
  readonly slug: string;
  readonly uri: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: string;
  readonly relativePath: string;
  readonly text: string;
}

export const ORBIT_SKILL_RESOURCE_URI = "orbit://docs/skill";
export const ORBIT_SKILL_RESOURCE_NAME = "orbit-skill";
export const ORBIT_SKILL_RESOURCE_TITLE = "Orbit 官方研发协作指南（总纲与专题路由）";
export const ORBIT_SKILL_RESOURCE_DESCRIPTION = "Connect to and operate your team's Orbit (星轨协作) R&D collaboration platform via the official Orbit MCP plugin. Use when managing Orbit projects, tasks, subtasks, milestones, modules, blockers, Gantt schedules, team workload, time reports, or explicitly attributing Git commits/PRs/branches to tasks.";
export const ORBIT_SKILL_MIME_TYPE = "text/markdown";

export const ORBIT_AGENTS_RULES_MARKDOWN = "# Orbit 研发协作平台插件行为准则\n\n- 当用户提到 Orbit 项目、看板任务、甘特排期、阻塞项、工时统计或提交代码归因时，优先使用 Orbit MCP 工具获取真实数据，禁止凭空编造任务编号（如 `CORE-8`）或进度数据。\n- 若 Orbit 工具尚未就绪或提示未连接，调用 `orbit_connect` 并向用户索取 Orbit 服务器地址（例如 `https://orbit.your-company.com`），不要要求用户手动生成 PAT 或复制 JSON。\n- `orbit_connect` 返回一次性 OAuth 2.1 授权链接（`authUrl`）后，**必须直接将链接发给用户，由用户在自己的系统浏览器中打开并同意授权，严禁使用 Agent 内置浏览器代开 OAuth 链接**。\n- 执行破坏性操作（`delete_task`、`delete_workflow_status`、`update_team_member` 停用账号）前必须先获得用户明确确认。\n- 将 Git Commit / PR / Branch 关联到任务时，使用 `link_task_git_events` 显式归因；关联动作不会自动流转任务状态，如需改状态请单独调用 `transition_task_status`。\n- 严禁在回复、提交信息或仓库文件中输出任何 OAuth Token 或本地凭据。";

export const ORBIT_SKILL_MARKDOWN = "# Orbit（星轨协作）官方 Agent 协作指南\n\n本插件通过标准 **OAuth 2.1 + PKCE** 接入私有部署的 Orbit 研发协作平台，提供 33 个按角色/权限动态暴露的 MCP 工具与 3 个内置工作流 Prompt。\n\n## 必守核心红线（始终生效）\n\n1. **真实数据优先**：严禁凭空编造项目 Key、任务编号（如 `CORE-8`）、进度或工时数据，一切以 Orbit MCP 工具返回为准。\n2. **OAuth 浏览器红线**：`orbit_connect` 返回一次性授权链接（`authUrl`）后，**必须直接发给用户在自己的系统浏览器（Chrome / Edge / Safari）中打开并同意授权，严禁使用 Agent 内置浏览器或自动化浏览器代开**。\n3. **权限与高危确认**：批量或写操作前先调 `whoami` 确认身份与权限边界；`MEMBER` 仅允许修改/删除本人任务；调用 `delete_task`、`delete_workflow_status`、`update_team_member(disabled: true)` 前必须复述影响范围并征得用户确认。\n4. **预估工时、任务正文与显式 Git 归因**：`create_task` / `split_subtasks` 强制要求 `estimatedHours > 0`，创建较大任务或拆解子任务前请遵循 `references/task-authoring.md` 编写面向人类阅读与勾选验收的结构化 Markdown 正文；Git 关联必须使用 `link_task_git_events` 显式归因，**不会**自动流转任务状态，如需改状态请单独调 `transition_task_status`。\n5. **严禁泄露凭据**：任何情况下不得在对话、提交信息或仓库文件中输出访问令牌、刷新令牌或本地凭据内容。\n\n## 按需读取专题文档（路由表）\n\n请根据当前任务场景按需读取对应专题（本地插件宿主直接读取相对路径；MCP 直连或桥接客户端读取对应的 MCP Resource URI）：\n\n| 场景 / 需求 | 本地参考路径 | MCP Resource URI | 涵盖内容 |\n| --- | --- | --- | --- |\n| 首次连接、多实例切换、权限与安全排查 | `references/auth-and-security.md` | `orbit://docs/auth-and-security` | `orbit_connect` 流程、多实例管理、Policy 2A、高危操作确认清单与插件版本更新提示 |\n| 创建/拆解任务、甘特排期、FS 依赖与工时填报 | `references/planning-and-gantt.md` | `orbit://docs/planning-and-gantt` | WBS 层级规则、`estimatedHours` 约定、依赖级联顺延与 `restore_schedule_batch` 撤销 |\n| 编写高质量任务标题、正文与可勾选验收清单 | `references/task-authoring.md` | `orbit://docs/task-authoring` | AI 写/人读 Markdown 契约、四类任务正文骨架、表格/任务编号联动与 `qualityHints` 处理 |\n| 代码提交 / PR / 分支显式归因到任务 | `references/git-attribution.md` | `orbit://docs/git-attribution` | 全量 Git 动作排查、未归属比对、`link_task_git_events` 多对多累加归因与状态分离 |\n| 每日站会、阻塞排查、负载调配与工时复盘 | `references/standup-and-review.md` | `orbit://docs/standup-and-review` | 站会摘要、风险雷达、成员负荷超载调配、预估 vs 实际工时偏差复盘模板 |\n| 管理员项目搭建、成员/工作流配置与 33 工具速查 | `references/admin-and-workflows.md` | `orbit://docs/admin-and-workflows` | 管理员项目/里程碑/模块/工作流/Webhook 配置与 33 个分级工具全览 |";

export const ORBIT_SKILL_RESOURCES: readonly OrbitSkillResourceDoc[] = [
  {
    "slug": "skill",
    "uri": "orbit://docs/skill",
    "name": "orbit-skill",
    "title": "Orbit 官方研发协作指南（总纲与专题路由）",
    "description": "Connect to and operate your team's Orbit (星轨协作) R&D collaboration platform via the official Orbit MCP plugin. Use when managing Orbit projects, tasks, subtasks, milestones, modules, blockers, Gantt schedules, team workload, time reports, or explicitly attributing Git commits/PRs/branches to tasks.",
    "mimeType": "text/markdown",
    "relativePath": "SKILL.md",
    "text": "# Orbit（星轨协作）官方 Agent 协作指南\n\n本插件通过标准 **OAuth 2.1 + PKCE** 接入私有部署的 Orbit 研发协作平台，提供 33 个按角色/权限动态暴露的 MCP 工具与 3 个内置工作流 Prompt。\n\n## 必守核心红线（始终生效）\n\n1. **真实数据优先**：严禁凭空编造项目 Key、任务编号（如 `CORE-8`）、进度或工时数据，一切以 Orbit MCP 工具返回为准。\n2. **OAuth 浏览器红线**：`orbit_connect` 返回一次性授权链接（`authUrl`）后，**必须直接发给用户在自己的系统浏览器（Chrome / Edge / Safari）中打开并同意授权，严禁使用 Agent 内置浏览器或自动化浏览器代开**。\n3. **权限与高危确认**：批量或写操作前先调 `whoami` 确认身份与权限边界；`MEMBER` 仅允许修改/删除本人任务；调用 `delete_task`、`delete_workflow_status`、`update_team_member(disabled: true)` 前必须复述影响范围并征得用户确认。\n4. **预估工时、任务正文与显式 Git 归因**：`create_task` / `split_subtasks` 强制要求 `estimatedHours > 0`，创建较大任务或拆解子任务前请遵循 `references/task-authoring.md` 编写面向人类阅读与勾选验收的结构化 Markdown 正文；Git 关联必须使用 `link_task_git_events` 显式归因，**不会**自动流转任务状态，如需改状态请单独调 `transition_task_status`。\n5. **严禁泄露凭据**：任何情况下不得在对话、提交信息或仓库文件中输出访问令牌、刷新令牌或本地凭据内容。\n\n## 按需读取专题文档（路由表）\n\n请根据当前任务场景按需读取对应专题（本地插件宿主直接读取相对路径；MCP 直连或桥接客户端读取对应的 MCP Resource URI）：\n\n| 场景 / 需求 | 本地参考路径 | MCP Resource URI | 涵盖内容 |\n| --- | --- | --- | --- |\n| 首次连接、多实例切换、权限与安全排查 | `references/auth-and-security.md` | `orbit://docs/auth-and-security` | `orbit_connect` 流程、多实例管理、Policy 2A、高危操作确认清单与插件版本更新提示 |\n| 创建/拆解任务、甘特排期、FS 依赖与工时填报 | `references/planning-and-gantt.md` | `orbit://docs/planning-and-gantt` | WBS 层级规则、`estimatedHours` 约定、依赖级联顺延与 `restore_schedule_batch` 撤销 |\n| 编写高质量任务标题、正文与可勾选验收清单 | `references/task-authoring.md` | `orbit://docs/task-authoring` | AI 写/人读 Markdown 契约、四类任务正文骨架、表格/任务编号联动与 `qualityHints` 处理 |\n| 代码提交 / PR / 分支显式归因到任务 | `references/git-attribution.md` | `orbit://docs/git-attribution` | 全量 Git 动作排查、未归属比对、`link_task_git_events` 多对多累加归因与状态分离 |\n| 每日站会、阻塞排查、负载调配与工时复盘 | `references/standup-and-review.md` | `orbit://docs/standup-and-review` | 站会摘要、风险雷达、成员负荷超载调配、预估 vs 实际工时偏差复盘模板 |\n| 管理员项目搭建、成员/工作流配置与 33 工具速查 | `references/admin-and-workflows.md` | `orbit://docs/admin-and-workflows` | 管理员项目/里程碑/模块/工作流/Webhook 配置与 33 个分级工具全览 |"
  },
  {
    "slug": "admin-and-workflows",
    "uri": "orbit://docs/admin-and-workflows",
    "name": "orbit-skill-admin-and-workflows",
    "title": "Orbit 管理员配置与 33 个分级工具全览",
    "description": "管理员项目/里程碑/模块/成员/工作流/Git Webhook 配置规范，以及只读、写操作、管理员三层共 33 个工具分类速查。",
    "mimeType": "text/markdown",
    "relativePath": "references/admin-and-workflows.md",
    "text": "# 管理员配置与 33 个分级工具全览\n\n## 1. 管理员专项操作规范（需 `ADMIN` + `admin` Scope）\n\n- **新项目冷启动标准顺序**：\n  1. `create_project` 创建项目与项目 Key；\n  2. `create_milestone` 与 `create_module` 搭建阶段里程碑与功能模块骨架；\n  3. 按需通过 `create_workflow_status` / `update_workflow_status` 调整看板列；\n  4. 最后再批量创建任务并挂接到对应模块与里程碑。\n- **成员管理**：\n  - `create_team_member` 新建团队成员时需明确角色（`ADMIN` / `MEMBER` / `VIEWER`）与合理的每日标准工时产能；\n  - `update_team_member` 支持修改角色、职位、产能或软停用账号；**执行软停用（`disabled: true`）前必须先经用户明确确认**（停用会立即吊销其所有登录态与 MCP Token）。\n- **工作流状态变更**：\n  - 调整前先用 `get_project_overview(project)` 查看现有 `statuses` 顺序与默认列；\n  - 调用 `delete_workflow_status` 前必须经用户明确确认，且不能删除项目的最后一个状态列。\n- **Git Webhook 开关**：\n  - `update_git_config` 仅启停项目的 GitHub Webhook 事件接收，不会轮换或暴露明文密钥，也不会改动任何任务状态。\n\n## 2. 33 个核心工具分级速查\n\n### 只读查询（13 个，全部标记 `readOnlyHint: true`）\n- **身份与团队**：`whoami`、`list_projects`、`list_team_members`\n- **项目与任务**：`get_project_overview`、`get_my_tasks`、`list_tasks`、`get_task_detail`\n- **排期、负荷与复盘**：`get_gantt_schedule`、`get_team_workload`、`list_blockers`、`get_time_report`\n- **Git 动作追踪**：`get_git_integration`、`list_project_git_events`\n\n### 研发写操作（11 个，需 `write` 权限；`MEMBER` 受 Policy 2A 本人任务边界约束）\n- **任务与拆解**：`create_task`、`split_subtasks`、`update_task`、`delete_task`\n- **状态与风险**：`transition_task_status`、`toggle_task_blocker`\n- **依赖、排期与工时**：`manage_task_dependency`、`restore_schedule_batch`、`log_time`\n- **显式 Git 归因**：`link_task_git_events`、`unlink_task_git_event`\n\n### 项目管理（9 个，需 `ADMIN` + `admin` 权限）\n- **结构规划**：`create_project`、`create_milestone`、`create_module`\n- **成员与工作流**：`create_team_member`、`update_team_member`、`create_workflow_status`、`update_workflow_status`、`delete_workflow_status`\n- **Git 采集开关**：`update_git_config`\n\n### 内置工作流 Prompts（3 个）\n- `daily_standup`（每日站会与待办汇总）\n- `attribute_git_events`（未归属 Git 动作显式归因）\n- `sprint_health_check`（迭代健康度与工时复盘）"
  },
  {
    "slug": "auth-and-security",
    "uri": "orbit://docs/auth-and-security",
    "name": "orbit-skill-auth-and-security",
    "title": "Orbit 连接、多实例管理与权限安全边界",
    "description": "首次 OAuth 2.1 连接、多实例切换、whoami 预检、Policy 2A 边界、高危操作确认与插件更新提醒处理。",
    "mimeType": "text/markdown",
    "relativePath": "references/auth-and-security.md",
    "text": "# 连接、多实例管理与权限安全边界\n\n## 1. 首次连接与多实例管理（本地插件连接器）\n\n- **首次连接**：当尚未绑定 Orbit 实例或登录态失效时，调用 `orbit_connect` 并传入团队的 Orbit 服务器地址（例如 `https://orbit.your-company.com`），不要要求用户手动生成静态 PAT 或手改配置文件。\n  - `orbit_connect` 会立即返回一条一次性 OAuth 2.1 + PKCE 授权链接（`authUrl`），同时在后台静默监听本地回环回调。\n  - **严格红线**：必须直接把 `authUrl` 发给用户，由用户在**自己的系统浏览器（Chrome / Edge / Safari）**中打开并点击「同意授权并连接」。**严禁使用 Agent 内置浏览器或自动化浏览器代开该链接。**\n  - 用户点击同意后，连接器会自动完成换码、落盘凭据并发送工具/资源列表更新通知；随后可调用 `orbit_connection_status` 确认，或直接调用业务工具。\n  - 若宿主客户端在首次绑定后未自动刷新工具列表（例如部分版本 Cursor），提醒用户手动刷新/重载一次 Orbit MCP 服务；此后每次启动都会自动加载完整权限工具集。\n- **连接诊断**：调用 `orbit_connection_status` 查看当前活跃实例、连通性、登录态、待完成授权链接及已保存的多实例配置档。\n- **切换与退出**：使用 `orbit_switch_server` 在多个公司或环境（如 `prod` / `staging`）之间切换；使用 `orbit_logout` 清除本地 `~/.orbit/config.json` 中的凭据。\n- **直连客户端说明**：若通过 VS Code / Cursor 一键深链或 `.mcp.json` 直连 `/api/mcp`，无本地 `orbit_*` 工具，由客户端原生 OAuth 2.1 流程负责授权与续期。\n\n## 2. 身份预检与权限边界\n\n- 发起批量查询或任何写操作前，若不确定当前身份、角色或受限范围，先调用 `whoami` 获取：\n  - `role`：`ADMIN` / `MEMBER` / `VIEWER`\n  - `scopes`：`read` / `write` / `admin`\n  - `onlyAssignedToSelf`：是否受限于仅操作本人任务\n  - `allowedProjectIds`：是否限定在指定项目白名单内\n  - `serverVersion`（及可能附带的 `pluginUpdateHint`）\n- **Policy 2A 安全边界**：`MEMBER` 账号全局仅允许修改或删除指派给本人的任务，严禁尝试越权篡改他人任务。\n- **网页端人工安全红线**：账号密码修改、Token 吊销、OAuth 授权管理等高危安全控制仅限网页端人工操作，MCP 不会暴露此类工具。\n\n## 3. 高危操作二次确认清单\n\n调用以下任一具有破坏性或大范围影响的工具前，**必须先向用户清晰复述目标对象与影响范围，获得明确确认后再执行**：\n\n1. `delete_task`：列出将被删除的任务编号、标题及是否包含子任务。\n2. `delete_workflow_status`：确认目标状态列名称与影响项目（且不能删除项目最后一个工作流状态）。\n3. `update_team_member(disabled: true)`：确认被停用成员姓名/邮箱；停用会同时吊销其所有活跃会话与 MCP Token。\n\n## 4. 凭据安全与插件版本更新提示\n\n- 严禁在回复、日志、提交信息或代码仓库中输出任何 Access Token、Refresh Token 或 `~/.orbit/config.json` 文件内容。\n- 若 `whoami` 或 `orbit_connection_status` 返回 `pluginUpdateHint` / `pluginUpdate.updateAvailable: true`，说明服务端已升级至更高版本：\n  - 服务端最新 Skill 可继续通过 `orbit://docs/*` 实时读取；\n  - 顺带提醒用户在合适时机更新本地官方插件或重新下载新版 `.mcpb`，以同步最新本地连接器与斜杠指令。"
  },
  {
    "slug": "git-attribution",
    "uri": "orbit://docs/git-attribution",
    "name": "orbit-skill-git-attribution",
    "title": "Orbit 显式 Git 代码归因指南",
    "description": "Orbit 全量 Git 动作追踪原则、排查未归属提交/PR、多对多累加显式关联与任务状态分离规范。",
    "mimeType": "text/markdown",
    "relativePath": "references/git-attribution.md",
    "text": "# 显式 Git 代码归因指南\n\n## 1. 核心设计原则（必须理解）\n\n- **全量采集，绝不截断**：Orbit 通过 GitHub Webhook / 主动同步采集绑定仓库下的全部 Git 动作，覆盖 `Commit`、`PR`、`Branch`、`Tag`、`Release`、`Merge`、`Revert` 等所有类型。\n- **不依赖正则猜测**：Orbit **不会**根据 Commit Message 或 PR 标题里的正则（如 `fix CORE-8`）自动关联任务，避免误关联与漏关联。\n- **关联与状态严格分离**：将 Git 动作关联到任务**不会**自动修改任务状态；需要推进任务状态时，必须单独显式调用 `transition_task_status` 或 `update_task`。\n- **支持多次累加与多对多**：单个任务可分多次累加关联多个 Commit / PR / Branch；单个跨模块 PR 也可同时归属到多个相关任务。\n\n## 2. 标准归因 SOP\n\n### 场景 A：排查并归属项目下未关联的 Git 动作\n1. 若不确定项目 Git 联动状态，先调用 `get_git_integration(project)` 确认已绑定仓库与未归属统计。\n2. 并行调用：\n   - `list_project_git_events(project, attribution=\"unlinked\")` 获取全部未归属任务的 Git 动作；\n   - `list_tasks(project)` 获取项目任务列表。\n3. 结合仓库上下文（如本地 `git log` / 当前分支）、提交作者、时间与任务标题，先整理一份清晰的 **「Git 动作 → 目标任务」归属建议表** 呈现给用户。\n4. **待用户确认后**，调用 `link_task_git_events` 传入已同步的 `gitEventIds` 完成显式关联。\n\n### 场景 B：刚完成本地提交或 PR，立即归属到任务\n1. 优先调用 `list_project_git_events(project, attribution=\"unlinked\")` 检查 Webhook 是否已实时同步到该提交/PR：\n   - 若已同步：直接取其 ID，通过 `link_task_git_events(task, gitEventIds=[...])` 关联；\n   - 若尚未同步（例如本地刚提交、尚未推送或 Webhook 延迟）：通过 `link_task_git_events(task, events=[...])` 直接登记并关联。\n2. 关联完成后，询问用户是否需要同步推进任务状态（`transition_task_status`）或补录工时（`log_time`），**切勿擅自变更状态**。\n\n### 场景 C：修正误关联\n- 调用 `get_task_detail(task)` 查看任务下已关联的全部 Git 动作及对应 ID；\n- 调用 `unlink_task_git_event` 一键解除错误归属，再重新关联到正确任务。"
  },
  {
    "slug": "planning-and-gantt",
    "uri": "orbit://docs/planning-and-gantt",
    "name": "orbit-skill-planning-and-gantt",
    "title": "Orbit 任务规划、拆解、甘特排期与工时填报",
    "description": "WBS 层级规划、创建与拆解任务必填预估工时、FS 依赖级联顺延与批量快照撤销、状态流转与工时填报 SOP。",
    "mimeType": "text/markdown",
    "relativePath": "references/planning-and-gantt.md",
    "text": "# 任务规划、拆解、甘特排期与工时填报\n\n## 1. WBS 层级与创建前准备\n\nOrbit 项目采用清晰的多层研发规划结构：\n`Project（项目） → Milestone（里程碑） / Module（功能模块） → Task（父任务） → Subtask（子任务）`\n\n在创建或调整任务前：\n- 不确定项目结构或可用状态列/模块时，先调用 `get_project_overview(project)` 获取 `milestones`、`modules` 与 `statuses`。\n- 需要指派负责人时，先调用 `list_team_members()` 确认成员 ID 与每日标准工时产能（`dailyCapacityHours`），避免凭空猜测 ID。\n\n## 2. 创建与拆解任务（强制预估工时）\n\n- **`create_task` 与 `split_subtasks` 强制要求填写大于 0 的 `estimatedHours`（单位：小时）**。\n  - 若用户未提供预估工时，先结合任务复杂度提出合理建议值（如 2h / 4h / 8h）并请用户确认，或明确说明估算依据，切勿省略该字段导致参数校验失败。\n- **内容与验收规范**：Orbit Web 端面向人类阅读与直接勾选验收；调用 `create_task` 或 `split_subtasks` 时，请按 `references/task-authoring.md`（`orbit://docs/task-authoring`）编写精炼标题、结构化 Markdown `description` 与 `- [ ]` 验收清单。\n- **拆分父任务**：优先使用 `split_subtasks` 将较大的需求/任务拆解为可执行的子任务链，保证每个子任务有清晰的标题、精简的 `description`（交付物 + 验收点）、负责人（如适用）和正向 `estimatedHours`。\n- **查看上下文**：修改复杂任务前，先调 `get_task_detail(task)` 确认子任务进度、已有依赖关系、已录工时与已关联 Git 动作。\n\n## 3. 甘特排期、FS 依赖与级联顺延恢复\n\n- 调用 `get_gantt_schedule(project)` 可一次性获取项目内所有任务的起止时间与 FS（Finish-to-Start）前后置依赖链。\n- 使用 `manage_task_dependency` 建立或移除任务间的 FS 依赖关系（系统内置 DAG 环路保护，禁止成环）。\n- **级联顺延保护**：通过 `update_task` 修改任务起止日期时，可能触发下游 FS 依赖任务的自动级联顺延：\n  - 若工具返回触发了非预期的级联顺延，可立即使用返回的排期快照调用 `restore_schedule_batch` 一键批量恢复原排期；\n  - 涉及大范围排期调整时，建议先向用户汇报预计受影响的下游任务再落盘。\n\n## 4. 状态流转、阻塞标记与工时填报\n\n- **状态推进**：使用 `transition_task_status` 推进任务状态列（如 `待处理 → 进行中 → 已完成`），状态名/ID 以 `get_project_overview` 返回的 `statuses` 为准。\n- **阻塞标记**：遇到外部依赖或技术卡点时，调用 `toggle_task_blocker` 标记阻塞并写明清晰可行动的卡点原因；解除阻塞时同样调用该工具清除标记。\n- **工时填报**：完成阶段性开发或任务收尾后，使用 `log_time` 记录实际投入工时（小时）与简明工作说明，供后续 `get_time_report` 复盘使用。"
  },
  {
    "slug": "standup-and-review",
    "uri": "orbit://docs/standup-and-review",
    "name": "orbit-skill-standup-and-review",
    "title": "Orbit 每日站会、负载调配与迭代复盘 SOP",
    "description": "每日站会摘要、阻塞超期风险雷达、成员每日工时负荷调配与工时偏差复盘的标准工具串联和输出模板。",
    "mimeType": "text/markdown",
    "relativePath": "references/standup-and-review.md",
    "text": "# 每日站会、负载调配与迭代复盘 SOP\n\n## 1. 每日站会汇总（个人视角）\n\n**推荐工具串联：**\n1. `whoami`（确认当前成员身份与权限）\n2. `get_my_tasks`（默认返回未完成的指派任务；需要回顾刚完成项时可传 `includeDone: true`）\n3. `list_blockers`（若用户限定了项目，传入 `project`）\n\n**输出结构建议：**\n1. **进行中与今日优先**：按优先级与截止时间排序，列出任务编号、标题、状态、截止日、预估/已录工时。\n2. **阻塞与超期风险**：高亮已阻塞或临近/已超期任务，明确卡点原因。\n3. **建议下一步动作**：提示需要推进状态、补录工时或需要协助解阻的事项，待用户确认后执行写操作。\n\n## 2. 团队负荷评估与任务调配\n\n**推荐工具串联：**\n1. `get_team_workload`（可指定 `project`、`startDate`、`endDate` 查看每日负荷热力状态：空闲 / 正常 / 饱和 / 超载）\n2. `list_team_members`（核对各成员每日标准工时产能 `dailyCapacityHours`）\n3. `get_gantt_schedule(project)`（如需错峰排期，先看清楚 FS 依赖链）\n\n**调配原则：**\n- 重点识别连续多日处于「超载」状态的成员及其对应任务。\n- 给出具体的调配方案（改派给有余力的同职能成员，或微调非关键路径任务排期），**获得用户确认后**再调用 `update_task` 调整负责人或日期；若触发非预期级联顺延，使用 `restore_schedule_batch` 恢复。\n\n## 3. 迭代健康度与工时复盘（项目视角）\n\n**推荐工具串联（建议并行只读拉取）：**\n1. `get_project_overview(project)` — 总进度、里程碑与各功能模块完成率、近期动态\n2. `list_blockers(project)` — 阻塞与超期 Top 风险\n3. `get_team_workload(project)` — 成员负荷热力与超载日分布\n4. `get_time_report(project)` — 预估 vs 实际工时、偏差率、超支任务清单（可按日期区间筛选）\n\n**复盘报告四维度：**\n1. **进度大盘**：总体完成率、各里程碑与功能模块达成度。\n2. **风险雷达**：最紧迫的阻塞/超期任务及卡点归因。\n3. **人员负荷**：超载成员日分布与产能瓶颈。\n4. **工时偏差**：预估 vs 实际偏差率最高的超支任务清单，以及后续估算改进建议。"
  },
  {
    "slug": "task-authoring",
    "uri": "orbit://docs/task-authoring",
    "name": "orbit-skill-task-authoring",
    "title": "Orbit 任务内容编写规范（AI 写、人读契约）",
    "description": "面向人类在 Web UI 快速阅读与直接勾选验收的任务标题规范、四类任务 Markdown 正文骨架、交互式验收清单、表格与任务编号联动约定。",
    "mimeType": "text/markdown",
    "relativePath": "references/task-authoring.md",
    "text": "# 任务内容编写规范（AI 写、人读契约）\n\nOrbit 的任务正文主要由 AI Agent 通过 MCP 创建与维护，而团队成员在 Web UI 中负责**阅读、评审、勾选验收与排期调度**。创建或更新任务时，请严格围绕**“让人类 5 秒扫清目标、范围和验收判据”**组织内容。\n\n## 1. 标题与结构化字段分工\n\n- **标题（`title`）**：采用「动宾结构 + 明确对象/产出」，建议控制在 **30 字以内**（避免超过 60 字）。\n  - 好的示例：`实现多租户 RBAC 鉴权中间件`、`修复甘特图跨月缩放拖拽偏移`\n  - 避免写法：`[CORE-12][8h][后端] 关于我们讨论的多租户权限改造需求（张三负责，周五前完成）`\n- **禁止把元信息塞进标题或正文顶部**：所属模块（`moduleId`）、优先级（`priority`）、角色标签（`roleTag`）、负责人（`assigneeId`）、起止排期（`startDate` / `dueDate`）、预估工时（`estimatedHours`）一律使用结构化字段传递。\n\n## 2. Web UI 支持的 Markdown 渲染契约\n\nOrbit Web 端任务详情页对以下 Markdown 语法做了原生精排与交互增强，请积极使用：\n\n| 语法 | 推荐用途 | Web 端呈现效果 |\n| --- | --- | --- |\n| `### 小标题` | 划分「背景与目标」「范围与约定」「验收标准」等板块 | 清晰章节标题层级 |\n| `- [ ] 条目` / `- [x] 条目` | 验收标准与回归检查清单 | **阅读态可直接点击勾选并自动保存**，顶部聚合展示 `验收 X/Y` 进度 |\n| GFM 表格（`\\| 列 \\| 列 \\|`） | 接口入参、权限矩阵、方案对比、阶段切流计划 | 轻边框响应式表格 |\n| 行内代码 `` `code` `` 与代码块 | 字段名、API 路径、配置键、接口结构示例 | 等宽字体高亮展示 |\n| `> 引用块` | 风险红线、兼容性注意项、当前卡点说明 | 左侧竖线提示块 |\n| 任务编号（如 `CORE-6`） | 引用前置、拆出或关联任务 | **自动识别为可点击微芯片**，点击直接跳转对应任务详情 |\n\n## 3. 按任务粒度与类型的正文骨架\n\n**拒绝一刀切八股文**，按任务类型与粒度选用对应骨架：\n\n### 类型 A：功能需求 / 父任务 / 较大独立任务（`estimatedHours >= 4`）\n\n```markdown\n### 背景与目标\n1-2 句说清为什么要做、解决什么核心痛点（可直接引用相关任务编号，如 CORE-4）。\n\n### 范围与关键约定\n- 明确核心改动边界、关键接口/数据约定或性能红线（参数或对照可用表格呈现）。\n- 明确不在本期范围内的事项（Out of Scope），减少返工。\n\n### 验收标准\n- [ ] 可验证的功能或接口行为断言 1\n- [ ] 边界场景、错误处理或性能指标断言 2\n- [ ] 单元测试 / 联调验证要求 3\n```\n\n### 类型 B：缺陷修复（Bug）\n\n```markdown\n### 复现与现象\n简述触发条件、复现步骤与当前错误表现（可附关键报错片段）。\n\n### 根因与修复范围\n说明已定位的根因与计划修改的模块/接口，避免扩大影响面。\n\n### 回归验收\n- [ ] 原复现路径验证修复\n- [ ] 关联上下游路径回归无副作用\n- [ ] 补充对应自动化回归用例\n```\n\n### 类型 C：技术改造 / 架构调研（Tech / Spike）\n\n```markdown\n### 背景与约束\n说明现有瓶颈、安全或架构约束（如延迟、兼容、迁移窗口）。\n\n### 方案对比与交付物\n可用表格列出候选方案对比或分阶段迁移计划，并明确最终交付物（文档 / PoC / 迁移脚本）。\n\n### 验收标准\n- [ ] 输出明确结论或可运行的 PoC / 压测数据\n- [ ] 团队评审确认落地路径\n```\n\n### 类型 D：子任务（Subtask，含 `split_subtasks`）\n\n子任务保持轻盈，**不要重复抄写父任务背景**，聚焦自身交付与验收点（2-6 行即可）：\n\n```markdown\n实现读卡器串口驱动封装并向上暴露统一 `readCard()` 异步接口，供 CORE-12 集成层调用。\n\n- [ ] 支持热插拔断线自动重连（超时 3s 返回标准错误码）\n- [ ] 补充 Mock 串口单元测试覆盖异常帧解析\n```\n\n## 4. 质量自检与 `qualityHints`\n\n- 调用 `create_task` 创建较大独立任务（`!parentId && estimatedHours >= 4`）时，若缺少正文或缺少 `- [ ]` 验收清单，服务端会在返回结果中附带非阻塞的 `qualityHints`。\n- 收到 `qualityHints` 时，如上下文信息充足，应主动调用 `update_task` 补全结构化说明与可勾选验收清单；若用户明确指示“先快速记一条草稿待办”，则可直接保留并在回复中简要提示。\n- 调用 `split_subtasks` 拆分父任务时，建议同步为每条子任务填入精简的 `description`（交付物 + 2-3 条 `- [ ]` 验收点），避免拆出一批空壳子任务。"
  }
];

export const ORBIT_REMOTE_MCP_INSTRUCTIONS = "# Orbit（星轨协作）MCP 核心行为准则\n\n- 当用户提到 Orbit 项目、看板任务、甘特排期、阻塞项、工时统计或提交代码归因时，优先使用 Orbit MCP 工具获取真实数据，禁止凭空编造任务编号（如 `CORE-8`）或进度数据。\n- 执行破坏性操作（`delete_task`、`delete_workflow_status`、`update_team_member` 停用账号）前必须先获得用户明确确认。\n- 将 Git Commit / PR / Branch 关联到任务时，使用 `link_task_git_events` 显式归因；关联动作不会自动流转任务状态，如需改状态请单独调用 `transition_task_status`。\n- 严禁在回复、提交信息或仓库文件中输出任何 OAuth Token 或本地凭据。\n- 批量查询或写操作前，若不确定当前账号角色、权限范围或受限项目，先调用 `whoami` 确认；`MEMBER` 账号仅允许修改本人任务。\n- 调用 `create_task` 或 `split_subtasks` 时必须提供大于 0 的 `estimatedHours`（预估工时，单位小时）；若修改任务排期触发非预期下游 FS 级联顺延，可用 `restore_schedule_batch` 撤销。\n- 官方 Skill 采用按需拆分结构：总纲与场景路由见 MCP Resource `orbit://docs/skill`；专题按需读取：`orbit://docs/admin-and-workflows`、`orbit://docs/auth-and-security`、`orbit://docs/git-attribution`、`orbit://docs/planning-and-gantt`、`orbit://docs/standup-and-review`、`orbit://docs/task-authoring`。执行复杂排期、Git 归因、站会/复盘或管理员配置前，请按需读取对应专题资源。";

export const ORBIT_BRIDGE_MCP_INSTRUCTIONS = "# Orbit（星轨协作）MCP 核心行为准则\n\n- 当用户提到 Orbit 项目、看板任务、甘特排期、阻塞项、工时统计或提交代码归因时，优先使用 Orbit MCP 工具获取真实数据，禁止凭空编造任务编号（如 `CORE-8`）或进度数据。\n- 若 Orbit 工具尚未就绪或提示未连接，调用 `orbit_connect` 并向用户索取 Orbit 服务器地址（例如 `https://orbit.your-company.com`），不要要求用户手动生成 PAT 或复制 JSON。\n- `orbit_connect` 返回一次性 OAuth 2.1 授权链接（`authUrl`）后，**必须直接将链接发给用户，由用户在自己的系统浏览器中打开并同意授权，严禁使用 Agent 内置浏览器代开 OAuth 链接**。\n- 执行破坏性操作（`delete_task`、`delete_workflow_status`、`update_team_member` 停用账号）前必须先获得用户明确确认。\n- 将 Git Commit / PR / Branch 关联到任务时，使用 `link_task_git_events` 显式归因；关联动作不会自动流转任务状态，如需改状态请单独调用 `transition_task_status`。\n- 严禁在回复、提交信息或仓库文件中输出任何 OAuth Token 或本地凭据。\n- 批量查询或写操作前，若不确定当前账号角色、权限范围或受限项目，先调用 `whoami` 确认；`MEMBER` 账号仅允许修改本人任务。\n- 调用 `create_task` 或 `split_subtasks` 时必须提供大于 0 的 `estimatedHours`（预估工时，单位小时）；若修改任务排期触发非预期下游 FS 级联顺延，可用 `restore_schedule_batch` 撤销。\n- 官方 Skill 采用按需拆分结构：总纲与场景路由见 MCP Resource `orbit://docs/skill`；专题按需读取：`orbit://docs/admin-and-workflows`、`orbit://docs/auth-and-security`、`orbit://docs/git-attribution`、`orbit://docs/planning-and-gantt`、`orbit://docs/standup-and-review`、`orbit://docs/task-authoring`。执行复杂排期、Git 归因、站会/复盘或管理员配置前，请按需读取对应专题资源。";
