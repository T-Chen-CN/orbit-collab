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

export const ORBIT_SKILL_MARKDOWN = "# Orbit（星轨协作）官方 Agent 协作指南\n\n本插件通过标准 **OAuth 2.1 + PKCE** 接入私有部署的 Orbit 研发协作平台，提供 33 个按角色/权限动态暴露的 MCP 工具与 3 个内置工作流 Prompt。\n\n## 必守核心红线（始终生效）\n\n1. **真实数据优先**：严禁凭空编造项目 Key、任务编号（如 `CORE-8`）、进度或工时数据，一切以 Orbit MCP 工具返回为准。\n2. **OAuth 浏览器红线**：`orbit_connect` 返回一次性授权链接（`authUrl`）后，**必须直接发给用户在自己的系统浏览器（Chrome / Edge / Safari）中打开并同意授权，严禁使用 Agent 内置浏览器或自动化浏览器代开**。\n3. **权限与高危确认**：批量或写操作前先调 `whoami` 确认身份与权限边界；`MEMBER` 仅允许修改/删除本人任务；调用 `delete_task`、`delete_workflow_status`、`update_team_member(disabled: true)` 前必须复述影响范围并征得用户确认。\n4. **预估工时与显式 Git 归因**：`create_task` / `split_subtasks` 强制要求 `estimatedHours > 0`；Git 关联必须使用 `link_task_git_events` 显式归因，**不会**自动流转任务状态，如需改状态请单独调 `transition_task_status`。\n5. **严禁泄露凭据**：任何情况下不得在对话、提交信息或仓库文件中输出访问令牌、刷新令牌或本地凭据内容。\n\n## 按需读取专题文档（路由表）\n\n请根据当前任务场景按需读取对应专题（本地插件宿主直接读取相对路径；MCP 直连或桥接客户端读取对应的 MCP Resource URI）：\n\n| 场景 / 需求 | 本地参考路径 | MCP Resource URI | 涵盖内容 |\n| --- | --- | --- | --- |\n| 首次连接、多实例切换、权限与安全排查 | `references/auth-and-security.md` | `orbit://docs/auth-and-security` | `orbit_connect` 流程、多实例管理、Policy 2A、高危操作确认清单与插件版本更新提示 |\n| 创建/拆解任务、甘特排期、FS 依赖与工时填报 | `references/planning-and-gantt.md` | `orbit://docs/planning-and-gantt` | WBS 层级规则、`estimatedHours` 约定、依赖级联顺延与 `restore_schedule_batch` 撤销 |\n| 代码提交 / PR / 分支显式归因到任务 | `references/git-attribution.md` | `orbit://docs/git-attribution` | 全量 Git 动作排查、未归属比对、`link_task_git_events` 多对多累加归因与状态分离 |\n| 每日站会、阻塞排查、负载调配与工时复盘 | `references/standup-and-review.md` | `orbit://docs/standup-and-review` | 站会摘要、风险雷达、成员负荷超载调配、预估 vs 实际工时偏差复盘模板 |\n| 管理员项目搭建、成员/工作流配置与 33 工具速查 | `references/admin-and-workflows.md` | `orbit://docs/admin-and-workflows` | 管理员项目/里程碑/模块/工作流/Webhook 配置与 33 个分级工具全览 |";

export const ORBIT_SKILL_RESOURCES: readonly OrbitSkillResourceDoc[] = [
  {
    "slug": "skill",
    "uri": "orbit://docs/skill",
    "name": "orbit-skill",
    "title": "Orbit 官方研发协作指南（总纲与专题路由）",
    "description": "Connect to and operate your team's Orbit (星轨协作) R&D collaboration platform via the official Orbit MCP plugin. Use when managing Orbit projects, tasks, subtasks, milestones, modules, blockers, Gantt schedules, team workload, time reports, or explicitly attributing Git commits/PRs/branches to tasks.",
    "mimeType": "text/markdown",
    "relativePath": "SKILL.md",
    "text": "# Orbit（星轨协作）官方 Agent 协作指南\n\n本插件通过标准 **OAuth 2.1 + PKCE** 接入私有部署的 Orbit 研发协作平台，提供 33 个按角色/权限动态暴露的 MCP 工具与 3 个内置工作流 Prompt。\n\n## 必守核心红线（始终生效）\n\n1. **真实数据优先**：严禁凭空编造项目 Key、任务编号（如 `CORE-8`）、进度或工时数据，一切以 Orbit MCP 工具返回为准。\n2. **OAuth 浏览器红线**：`orbit_connect` 返回一次性授权链接（`authUrl`）后，**必须直接发给用户在自己的系统浏览器（Chrome / Edge / Safari）中打开并同意授权，严禁使用 Agent 内置浏览器或自动化浏览器代开**。\n3. **权限与高危确认**：批量或写操作前先调 `whoami` 确认身份与权限边界；`MEMBER` 仅允许修改/删除本人任务；调用 `delete_task`、`delete_workflow_status`、`update_team_member(disabled: true)` 前必须复述影响范围并征得用户确认。\n4. **预估工时与显式 Git 归因**：`create_task` / `split_subtasks` 强制要求 `estimatedHours > 0`；Git 关联必须使用 `link_task_git_events` 显式归因，**不会**自动流转任务状态，如需改状态请单独调 `transition_task_status`。\n5. **严禁泄露凭据**：任何情况下不得在对话、提交信息或仓库文件中输出访问令牌、刷新令牌或本地凭据内容。\n\n## 按需读取专题文档（路由表）\n\n请根据当前任务场景按需读取对应专题（本地插件宿主直接读取相对路径；MCP 直连或桥接客户端读取对应的 MCP Resource URI）：\n\n| 场景 / 需求 | 本地参考路径 | MCP Resource URI | 涵盖内容 |\n| --- | --- | --- | --- |\n| 首次连接、多实例切换、权限与安全排查 | `references/auth-and-security.md` | `orbit://docs/auth-and-security` | `orbit_connect` 流程、多实例管理、Policy 2A、高危操作确认清单与插件版本更新提示 |\n| 创建/拆解任务、甘特排期、FS 依赖与工时填报 | `references/planning-and-gantt.md` | `orbit://docs/planning-and-gantt` | WBS 层级规则、`estimatedHours` 约定、依赖级联顺延与 `restore_schedule_batch` 撤销 |\n| 代码提交 / PR / 分支显式归因到任务 | `references/git-attribution.md` | `orbit://docs/git-attribution` | 全量 Git 动作排查、未归属比对、`link_task_git_events` 多对多累加归因与状态分离 |\n| 每日站会、阻塞排查、负载调配与工时复盘 | `references/standup-and-review.md` | `orbit://docs/standup-and-review` | 站会摘要、风险雷达、成员负荷超载调配、预估 vs 实际工时偏差复盘模板 |\n| 管理员项目搭建、成员/工作流配置与 33 工具速查 | `references/admin-and-workflows.md` | `orbit://docs/admin-and-workflows` | 管理员项目/里程碑/模块/工作流/Webhook 配置与 33 个分级工具全览 |"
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
    "text": "# 任务规划、拆解、甘特排期与工时填报\n\n## 1. WBS 层级与创建前准备\n\nOrbit 项目采用清晰的多层研发规划结构：\n`Project（项目） → Milestone（里程碑） / Module（功能模块） → Task（父任务） → Subtask（子任务）`\n\n在创建或调整任务前：\n- 不确定项目结构或可用状态列/模块时，先调用 `get_project_overview(project)` 获取 `milestones`、`modules` 与 `statuses`。\n- 需要指派负责人时，先调用 `list_team_members()` 确认成员 ID 与每日标准工时产能（`dailyCapacityHours`），避免凭空猜测 ID。\n\n## 2. 创建与拆解任务（强制预估工时）\n\n- **`create_task` 与 `split_subtasks` 强制要求填写大于 0 的 `estimatedHours`（单位：小时）**。\n  - 若用户未提供预估工时，先结合任务复杂度提出合理建议值（如 2h / 4h / 8h）并请用户确认，或明确说明估算依据，切勿省略该字段导致参数校验失败。\n- **拆分父任务**：优先使用 `split_subtasks` 将较大的需求/任务拆解为可执行的子任务链，保证每个子任务有清晰的标题、负责人（如适用）和正向 `estimatedHours`。\n- **查看上下文**：修改复杂任务前，先调 `get_task_detail(task)` 确认子任务进度、已有依赖关系、已录工时与已关联 Git 动作。\n\n## 3. 甘特排期、FS 依赖与级联顺延恢复\n\n- 调用 `get_gantt_schedule(project)` 可一次性获取项目内所有任务的起止时间与 FS（Finish-to-Start）前后置依赖链。\n- 使用 `manage_task_dependency` 建立或移除任务间的 FS 依赖关系（系统内置 DAG 环路保护，禁止成环）。\n- **级联顺延保护**：通过 `update_task` 修改任务起止日期时，可能触发下游 FS 依赖任务的自动级联顺延：\n  - 若工具返回触发了非预期的级联顺延，可立即使用返回的排期快照调用 `restore_schedule_batch` 一键批量恢复原排期；\n  - 涉及大范围排期调整时，建议先向用户汇报预计受影响的下游任务再落盘。\n\n## 4. 状态流转、阻塞标记与工时填报\n\n- **状态推进**：使用 `transition_task_status` 推进任务状态列（如 `待处理 → 进行中 → 已完成`），状态名/ID 以 `get_project_overview` 返回的 `statuses` 为准。\n- **阻塞标记**：遇到外部依赖或技术卡点时，调用 `toggle_task_blocker` 标记阻塞并写明清晰可行动的卡点原因；解除阻塞时同样调用该工具清除标记。\n- **工时填报**：完成阶段性开发或任务收尾后，使用 `log_time` 记录实际投入工时（小时）与简明工作说明，供后续 `get_time_report` 复盘使用。"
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
  }
];

export const ORBIT_REMOTE_MCP_INSTRUCTIONS = "# Orbit（星轨协作）MCP 核心行为准则\n\n- 当用户提到 Orbit 项目、看板任务、甘特排期、阻塞项、工时统计或提交代码归因时，优先使用 Orbit MCP 工具获取真实数据，禁止凭空编造任务编号（如 `CORE-8`）或进度数据。\n- 执行破坏性操作（`delete_task`、`delete_workflow_status`、`update_team_member` 停用账号）前必须先获得用户明确确认。\n- 将 Git Commit / PR / Branch 关联到任务时，使用 `link_task_git_events` 显式归因；关联动作不会自动流转任务状态，如需改状态请单独调用 `transition_task_status`。\n- 严禁在回复、提交信息或仓库文件中输出任何 OAuth Token 或本地凭据。\n- 批量查询或写操作前，若不确定当前账号角色、权限范围或受限项目，先调用 `whoami` 确认；`MEMBER` 账号仅允许修改本人任务。\n- 调用 `create_task` 或 `split_subtasks` 时必须提供大于 0 的 `estimatedHours`（预估工时，单位小时）；若修改任务排期触发非预期下游 FS 级联顺延，可用 `restore_schedule_batch` 撤销。\n- 官方 Skill 采用按需拆分结构：总纲与场景路由见 MCP Resource `orbit://docs/skill`；专题按需读取：`orbit://docs/admin-and-workflows`、`orbit://docs/auth-and-security`、`orbit://docs/git-attribution`、`orbit://docs/planning-and-gantt`、`orbit://docs/standup-and-review`。执行复杂排期、Git 归因、站会/复盘或管理员配置前，请按需读取对应专题资源。";

export const ORBIT_BRIDGE_MCP_INSTRUCTIONS = "# Orbit（星轨协作）MCP 核心行为准则\n\n- 当用户提到 Orbit 项目、看板任务、甘特排期、阻塞项、工时统计或提交代码归因时，优先使用 Orbit MCP 工具获取真实数据，禁止凭空编造任务编号（如 `CORE-8`）或进度数据。\n- 若 Orbit 工具尚未就绪或提示未连接，调用 `orbit_connect` 并向用户索取 Orbit 服务器地址（例如 `https://orbit.your-company.com`），不要要求用户手动生成 PAT 或复制 JSON。\n- `orbit_connect` 返回一次性 OAuth 2.1 授权链接（`authUrl`）后，**必须直接将链接发给用户，由用户在自己的系统浏览器中打开并同意授权，严禁使用 Agent 内置浏览器代开 OAuth 链接**。\n- 执行破坏性操作（`delete_task`、`delete_workflow_status`、`update_team_member` 停用账号）前必须先获得用户明确确认。\n- 将 Git Commit / PR / Branch 关联到任务时，使用 `link_task_git_events` 显式归因；关联动作不会自动流转任务状态，如需改状态请单独调用 `transition_task_status`。\n- 严禁在回复、提交信息或仓库文件中输出任何 OAuth Token 或本地凭据。\n- 批量查询或写操作前，若不确定当前账号角色、权限范围或受限项目，先调用 `whoami` 确认；`MEMBER` 账号仅允许修改本人任务。\n- 调用 `create_task` 或 `split_subtasks` 时必须提供大于 0 的 `estimatedHours`（预估工时，单位小时）；若修改任务排期触发非预期下游 FS 级联顺延，可用 `restore_schedule_batch` 撤销。\n- 官方 Skill 采用按需拆分结构：总纲与场景路由见 MCP Resource `orbit://docs/skill`；专题按需读取：`orbit://docs/admin-and-workflows`、`orbit://docs/auth-and-security`、`orbit://docs/git-attribution`、`orbit://docs/planning-and-gantt`、`orbit://docs/standup-and-review`。执行复杂排期、Git 归因、站会/复盘或管理员配置前，请按需读取对应专题资源。";
