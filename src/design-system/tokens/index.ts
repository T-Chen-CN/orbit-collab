/**
 * Design Token Catalog — Single Source of Truth metadata
 * Mirrors CSS variables in ./tokens.css for runtime inspection, docs, and the /dev/design-system showcase.
 */

export interface TokenEntry {
  name: string;
  cssVar: string;
  utility: string;
  description: string;
}

export const SURFACE_TOKENS: TokenEntry[] = [
  { name: "Canvas", cssVar: "--bg-canvas", utility: "bg-canvas", description: "全局页面底色" },
  { name: "Sidebar", cssVar: "--bg-sidebar", utility: "bg-sidebar", description: "侧边栏与分栏底色" },
  { name: "Surface", cssVar: "--bg-surface", utility: "bg-surface", description: "标准卡片与面板底色" },
  { name: "Elevated", cssVar: "--bg-elevated", utility: "bg-elevated", description: "浮层/弹窗/抽屉底色" },
  { name: "Subtle", cssVar: "--bg-subtle", utility: "bg-subtle", description: "弱强调区块与标签底色" },
  { name: "Hover", cssVar: "--bg-hover", utility: "bg-hover", description: "悬停反馈底色" },
  { name: "Active", cssVar: "--bg-active", utility: "bg-active", description: "按下/选中激活底色" },
];

export const TEXT_AND_BORDER_TOKENS: TokenEntry[] = [
  { name: "Primary Text", cssVar: "--text-primary", utility: "text-fg", description: "主正文与标题文字" },
  { name: "Secondary Text", cssVar: "--text-secondary", utility: "text-fg-secondary", description: "辅助说明与次级文字" },
  { name: "Muted Text", cssVar: "--text-muted", utility: "text-fg-muted", description: "弱提示/占位符/元信息" },
  { name: "Hairline Border", cssVar: "--border-hairline", utility: "border-hairline", description: "默认极细分隔线" },
  { name: "Strong Border", cssVar: "--border-strong", utility: "border-strong", description: "输入框与强调边框" },
  { name: "Accent", cssVar: "--accent", utility: "text-accent / bg-accent", description: "品牌焦点与交互高亮" },
  { name: "Action Primary", cssVar: "--btn-primary-bg", utility: "bg-action", description: "主操作按钮底色" },
];

export const STATUS_TONES = [
  {
    tone: "success" as const,
    label: "Success / 完成",
    fgVar: "--status-success-fg",
    softVar: "--status-success-soft",
    borderVar: "--status-success-border",
    solidVar: "--status-success-solid",
  },
  {
    tone: "warning" as const,
    label: "Warning / 预警",
    fgVar: "--status-warning-fg",
    softVar: "--status-warning-soft",
    borderVar: "--status-warning-border",
    solidVar: "--status-warning-solid",
  },
  {
    tone: "danger" as const,
    label: "Danger / 阻塞与危险",
    fgVar: "--status-danger-fg",
    softVar: "--status-danger-soft",
    borderVar: "--status-danger-border",
    solidVar: "--status-danger-solid",
  },
  {
    tone: "info" as const,
    label: "Info / 提示",
    fgVar: "--status-info-fg",
    softVar: "--status-info-soft",
    borderVar: "--status-info-border",
    solidVar: "--status-info-solid",
  },
];

export const TYPOGRAPHY_SCALE = [
  { level: "display", className: "text-display font-semibold", size: "32px", usage: "大标题 / 核心数字读数 / 引导页主标题" },
  { level: "page-title", className: "text-page-title font-semibold", size: "24px", usage: "视图页面标题（PageHeader）" },
  { level: "section-title", className: "text-section-title font-semibold", size: "16px", usage: "卡片分组 / 弹窗与抽屉标题" },
  { level: "body", className: "text-body", size: "14px", usage: "标准正文与输入内容" },
  { level: "label", className: "text-label font-medium", size: "13px", usage: "表单标签 / 按钮 / 导航项" },
  { level: "caption", className: "text-caption", size: "12px", usage: "辅助说明 / 徽章 / 元数据" },
  { level: "micro", className: "text-micro font-medium", size: "11px", usage: "微型角标 / 甘特刻度 / 紧凑列头" },
] as const;

export const Z_INDEX_LADDER = [
  { name: "sticky", value: 20, utility: "z-sticky", usage: "吸顶表头与工具栏" },
  { name: "dropdown", value: 30, utility: "z-dropdown", usage: "下拉菜单与 Popover" },
  { name: "drawer", value: 40, utility: "z-drawer", usage: "右侧任务详情抽屉" },
  { name: "modal", value: 50, utility: "z-modal", usage: "居中模态框与确认弹窗" },
  { name: "command", value: 60, utility: "z-command", usage: "全局命令面板 (Cmd+K)" },
  { name: "toast", value: 70, utility: "z-toast", usage: "全局底部 Toast 通知条" },
] as const;

export const RADIUS_SCALE = [
  { name: "control", value: "8px", utility: "rounded-control", usage: "按钮 / 输入框 / 选择器 / 下拉项" },
  { name: "card", value: "14px", utility: "rounded-card", usage: "卡片 / 提示条 / 分组面板" },
  { name: "modal", value: "18px", utility: "rounded-modal", usage: "模态弹窗 / 认证主卡片" },
  { name: "pill", value: "9999px", utility: "rounded-pill", usage: "状态胶囊 / 头像 / 进度条" },
] as const;
