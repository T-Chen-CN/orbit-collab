# Orbit 前端设计系统与标准化规范

本文档定义 Orbit 项目的**前端单一数据源（Single Source of Truth）**架构与开发规范。无论是人工开发还是 AI 协作新增页面，均需遵循以下约定，禁止在业务视图中逐页手拼散落的样式、字号、裸色值与动效参数。

---

## 一、前端分层架构

```text
src/
├── design-system/            # 前端视觉、动效与通用交互原语的单一控制中心（零业务耦合）
│   ├── tokens/
│   │   ├── tokens.css        # 明暗双主题 CSS 变量 + Tailwind v4 @theme inline + z-* 工具类
│   │   └── index.ts          # Token 元数据清单（供文档与 /dev/design-system 消费）
│   ├── motion/
│   │   ├── tokens.ts         # 全局时长、缓动曲线、弹簧预设（snappy / modal / drawer / toast）
│   │   └── primitives.tsx    # 统一动效组件（FadeIn / Collapse / ScaleDialog / SlideDrawer / ...）
│   └── ui/                   # 基于 CVA 的受控基础组件（Button / Input / Card / Modal / Drawer / ...）
├── components/
│   ├── domain/               # 依赖设计系统的业务组件（OrbitLogoMark / PriorityBadge / StatusPill / ...）
│   ├── auth/ drawer/ views/  # 页面视图层（只负责数据编排与组件组合）
│   └── dev/                  # 开发态工具组件（/dev/design-system 预览页）
├── client/api/               # 前端统一领域 API SDK 与实时 SSE 订阅层
└── shared/                   # 前后端共享纯类型与纯工具函数
```

> 开发环境下运行 `pnpm dev` 后，访问 **`/dev/design-system`** 即可在明暗双主题下实时预览全套 Token、字阶、动效与组件状态（生产环境自动 `notFound()`）。

---

## 二、设计令牌（Design Tokens）速查

所有样式修改统一在 [`src/design-system/tokens/tokens.css`](src/design-system/tokens/tokens.css) 完成，通过 Tailwind v4 `@theme inline` 直接使用语义类，**禁止再手写冗长的 CSS 变量方括号语法或裸色板**：

| 类别 | 推荐语义工具类 | 禁止写法 |
| :--- | :--- | :--- |
| **表面** | `bg-canvas`、`bg-sidebar`、`bg-surface`、`bg-elevated`、`bg-subtle`、`bg-hover`、`bg-active` | `bg-[var(--bg-surface)]`、`bg-zinc-900` |
| **文本** | `text-fg`、`text-fg-secondary`、`text-fg-muted`、`text-accent` | `text-[var(--text-primary)]`、`text-slate-500` |
| **边框** | `border-hairline`、`border-strong`、`border-accent-border` | `border-[var(--border-hairline)]` |
| **语义状态** | `text-success` / `bg-success-soft` / `border-success-border`（`warning` / `danger` / `info` 同理） | `text-rose-600 dark:text-rose-400`、`bg-emerald-500/10` |
| **排版字阶** | `text-display`、`text-page-title`、`text-section-title`、`text-body`、`text-label`、`text-caption`、`text-micro` | `text-[10px]`、`text-[11px]`、`text-[19px]` 等魔法像素 |
| **圆角** | `rounded-control`、`rounded-card`、`rounded-modal`、`rounded-pill` | 随意混用 `rounded-[10px]` 等非标准圆角 |
| **层级** | `z-sticky`、`z-dropdown`、`z-drawer`、`z-modal`、`z-command`、`z-toast` | 硬编码 `z-[60]`、`z-[999]` |

---

## 三、动效契约（Motion System）

- **唯一入口**：业务层只能从 `@/design-system/motion`（或直接通过 `@/design-system/ui` 中的 `Modal` / `Drawer` / `Tabs` / `ToastStack`）消费动效。
- **ESLint 强制禁止**：`src/components/**` 与页面文件严禁直接 `import ... from "motion/react"` 或 `"framer-motion"`。
- **标准预设**：
  - `MOTION_SPRING.snappy`：Tab 滑块、SegmentedControl 切换
  - `MOTION_SPRING.modal`：`Modal`、`ConfirmDialog` 弹出与退场
  - `MOTION_SPRING.drawer`：`Drawer` 侧滑与退场
  - `MOTION_SPRING.toast`：`ToastStack` 弹入、退场与重排
  - `FadeIn` / `StaggerGroup` / `Collapse`：区块入场与折叠展开

---

## 四、组件选用规范

1. **优先使用 `@/design-system/ui`**：
   - 按钮用 `<Button variant="..." size="..." loading={...} />` / `<IconButton />`
   - 表单用 `<Field label="..." error="..."><Input / Select / Textarea /></Field>`
   - 容器用 `<Card>`、`<PageHeader>`、`<Section>`、`<EmptyState>`、`<Alert>`
   - 浮层用 `<Modal>`、`<ConfirmDialog>`、`<Drawer>`、`<ToastStack>`
   - 切换用 `<Tabs>`、`<SegmentedControl>`
2. **业务标识统一从 `@/components/domain` 导入**：
   - `OrbitLogoMark`、`PriorityBadge`、`RoleTagBadge`、`StatusPill`、`BlockerBadge`、`AgentBadge`
3. **新增通用需求先沉淀进 `src/design-system/`**：
   - 如果多个视图都需要某种交互模式（如 Popover、Tooltip、Table），先在 `src/design-system/ui/` 标准化建模并在 `/dev/design-system` 补齐预览，再在业务视图中复用。

---

## 五、自动化边界守卫（ESLint）

[`eslint.config.mjs`](eslint.config.mjs) 已强制执行以下边界与防退化规则：
1. `src/design-system/**` 严禁依赖 `@/client/**`、`@/server/**`、`@/components/**` 或服务端 SDK；
2. `src/components/**` 与页面严禁直接导入 `motion/react`、`@/server/**`、`@/components/ui/*`、底层 `@/client/api/http` 及调用全局 `fetch` / `EventSource`；
3. `src/components/**` 与页面通过 `no-restricted-syntax` 强制拦截：手写任意像素字号、散写原始 Tailwind 色板以及已废弃的 `.orbit-*` 过渡类；
4. `src/server/**` 与 API Route 严禁导入 `@/design-system/**`、`@/client/**`、`@/components/**` 与前端库；
5. `src/shared/**` 保持零框架、零运行时依赖。
