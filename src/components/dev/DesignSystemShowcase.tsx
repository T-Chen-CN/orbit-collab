"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronDown,
  Info,
  Layers,
  Moon,
  PanelRight,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import {
  AgentBadge,
  BlockerBadge,
  OrbitLogoMark,
  PriorityBadge,
  RoleTagBadge,
  StatusPill,
} from "@/components/domain";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonVariants,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Collapse,
  ConfirmDialog,
  Divider,
  Drawer,
  EmptyState,
  FadeIn,
  Field,
  Heading,
  IconButton,
  Input,
  MOTION_PRESETS_META,
  Modal,
  PageHeader,
  ProgressBar,
  RADIUS_SCALE,
  STATUS_TONES,
  SURFACE_TOKENS,
  Section,
  SegmentedControl,
  Select,
  Spinner,
  StaggerGroup,
  StaggerItem,
  TEXT_AND_BORDER_TOKENS,
  TYPOGRAPHY_SCALE,
  Tabs,
  Text,
  Textarea,
  ToastStack,
  Z_INDEX_LADDER,
} from "@/design-system";
import type { ToastItem } from "@/shared/types/orbit";

export function DesignSystemShowcase() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const [activeSection, setActiveSection] = useState<"tokens" | "components" | "motion">("tokens");
  const [segmentValue, setSegmentValue] = useState<"day" | "week" | "month">("week");
  const [collapseOpen, setCollapseOpen] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [staggerKey, setStaggerKey] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => setMounted(true), []);

  function pushDemoToast(variant: ToastItem["variant"], title: string, description?: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, variant, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4000);
  }

  return (
    <div className="min-h-screen bg-canvas text-fg">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-sticky border-b border-hairline bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <OrbitLogoMark size="md" />
            <div>
              <div className="flex items-center gap-2">
                <Heading level="section" as="h1">
                  Orbit Design System
                </Heading>
                <Badge tone="accent" size="xs">
                  DEV ONLY
                </Badge>
              </div>
              <Text variant="caption" tone="muted">
                Apple Clarity &amp; Obsidian 双主题单一数据源 · Tokens / Motion / UI Kit
              </Text>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link href="/" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回工作台</span>
            </Link>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {mounted && theme === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  <span>切换浅色 Paper</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" />
                  <span>切换深色 Obsidian</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-6 py-8">
        <PageHeader
          title="前端标准化资产总览"
          description="所有颜色、字阶、圆角、阴影、Z-Index、动效与基础交互组件统一由 src/design-system 管控，修改一处即全局同步。"
          actions={
            <SegmentedControl
              value={segmentValue}
              onChange={setSegmentValue}
              options={[
                { value: "day", label: "日视图" },
                { value: "week", label: "周视图" },
                { value: "month", label: "月视图" },
              ]}
            />
          }
        />

        <Tabs
          value={activeSection}
          onChange={setActiveSection}
          options={[
            { value: "tokens", label: "设计令牌 Tokens", icon: <Layers className="h-3.5 w-3.5" /> },
            { value: "components", label: "基础与业务组件", icon: <Plus className="h-3.5 w-3.5" /> },
            { value: "motion", label: "动效与浮层体验", icon: <Sparkles className="h-3.5 w-3.5" /> },
          ]}
        />

        {activeSection === "tokens" && (
          <FadeIn className="space-y-8">
            {/* Surfaces */}
            <Section title="表面层级 Surface Tokens" count={SURFACE_TOKENS.length}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {SURFACE_TOKENS.map((t) => (
                  <Card key={t.name} padding="sm" className="space-y-2">
                    <div
                      className="h-12 w-full rounded-control border border-hairline"
                      style={{ backgroundColor: `var(${t.cssVar})` }}
                    />
                    <div>
                      <Text variant="label">{t.name}</Text>
                      <Text variant="mono" tone="muted">
                        {t.utility}
                      </Text>
                      <Text variant="micro" tone="muted" className="mt-0.5">
                        {t.description}
                      </Text>
                    </div>
                  </Card>
                ))}
              </div>
            </Section>

            {/* Status Semantics */}
            <Section title="状态语义色 Status Palette" count={STATUS_TONES.length}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {STATUS_TONES.map((s) => (
                  <Card key={s.tone} padding="sm" className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <Text variant="label">{s.label}</Text>
                      <Badge tone={s.tone}>{s.tone}</Badge>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <div
                        title="fg"
                        className="h-7 rounded-md border border-hairline"
                        style={{ backgroundColor: `var(${s.fgVar})` }}
                      />
                      <div
                        title="solid"
                        className="h-7 rounded-md border border-hairline"
                        style={{ backgroundColor: `var(${s.solidVar})` }}
                      />
                      <div
                        title="soft"
                        className="h-7 rounded-md border border-hairline"
                        style={{ backgroundColor: `var(${s.softVar})` }}
                      />
                      <div
                        title="border"
                        className="h-7 rounded-md border border-hairline"
                        style={{ backgroundColor: `var(${s.borderVar})` }}
                      />
                    </div>
                    <Text variant="mono" tone="muted">
                      text-{s.tone} · bg-{s.tone}-soft
                    </Text>
                  </Card>
                ))}
              </div>
            </Section>

            {/* Text & Borders */}
            <Section title="文本、边框与强调色" count={TEXT_AND_BORDER_TOKENS.length}>
              <Card>
                <div className="divide-y divide-hairline">
                  {TEXT_AND_BORDER_TOKENS.map((t) => (
                    <div key={t.name} className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <span
                          className="h-5 w-5 rounded-md border border-hairline"
                          style={{ backgroundColor: `var(${t.cssVar})` }}
                        />
                        <div>
                          <Text variant="label">{t.name}</Text>
                          <Text variant="caption" tone="muted">
                            {t.description}
                          </Text>
                        </div>
                      </div>
                      <div className="text-right">
                        <Text variant="mono" tone="secondary">
                          {t.utility}
                        </Text>
                        <Text variant="micro" tone="muted" className="font-mono-code">
                          {t.cssVar}
                        </Text>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </Section>

            {/* Typography */}
            <Section title="排版字阶 Typography Scale" count={TYPOGRAPHY_SCALE.length}>
              <Card>
                <div className="divide-y divide-hairline">
                  {TYPOGRAPHY_SCALE.map((row) => (
                    <div
                      key={row.level}
                      className="flex flex-wrap items-baseline justify-between gap-4 px-5 py-3.5"
                    >
                      <div className={row.className}>Orbit 星轨协作 · {row.level}</div>
                      <div className="flex items-center gap-3">
                        <Badge tone="neutral" size="xs">
                          {row.size}
                        </Badge>
                        <Text variant="mono" tone="muted">
                          text-{row.level}
                        </Text>
                        <Text variant="caption" tone="secondary">
                          {row.usage}
                        </Text>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </Section>

            {/* Radii & Z-Index */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Section title="圆角阶梯 Radius Scale" count={RADIUS_SCALE.length}>
                <Card>
                  <div className="divide-y divide-hairline">
                    {RADIUS_SCALE.map((r) => (
                      <div key={r.name} className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div
                            className="h-8 w-8 border border-strong bg-subtle"
                            style={{ borderRadius: r.value }}
                          />
                          <div>
                            <Text variant="label">{r.name}</Text>
                            <Text variant="caption" tone="muted">
                              {r.usage}
                            </Text>
                          </div>
                        </div>
                        <Text variant="mono" tone="secondary">
                          {r.utility} ({r.value})
                        </Text>
                      </div>
                    ))}
                  </div>
                </Card>
              </Section>

              <Section title="全局层级 Z-Index Ladder" count={Z_INDEX_LADDER.length}>
                <Card>
                  <div className="divide-y divide-hairline">
                    {Z_INDEX_LADDER.map((z) => (
                      <div key={z.name} className="flex items-center justify-between gap-4 px-4 py-3">
                        <div>
                          <Text variant="label">{z.utility}</Text>
                          <Text variant="caption" tone="muted">
                            {z.usage}
                          </Text>
                        </div>
                        <Badge tone="neutral" size="sm" className="font-mono-code">
                          z = {z.value}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </Card>
              </Section>
            </div>
          </FadeIn>
        )}

        {activeSection === "components" && (
          <FadeIn className="space-y-8">
            {/* Buttons */}
            <Section title="按钮体系 Button & IconButton">
              <Card>
                <CardHeader title="变体与尺寸" subtitle="基于 CVA 统一管理全部按钮状态与微按压反馈" />
                <CardBody className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="primary">Primary</Button>
                    <Button variant="accent">Accent</Button>
                    <Button variant="secondary">Secondary</Button>
                    <Button variant="subtle">Subtle</Button>
                    <Button variant="ghost">Ghost</Button>
                    <Button variant="danger">Danger</Button>
                    <Button variant="dangerSoft">Danger Soft</Button>
                    <Button variant="successSoft">Success Soft</Button>
                    <Button variant="primary" loading>
                      提交中
                    </Button>
                  </div>
                  <Divider />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="xs">Size XS</Button>
                    <Button size="sm">Size SM</Button>
                    <Button size="md">Size MD</Button>
                    <Button size="lg">Size LG</Button>
                    <IconButton variant="secondary" size="sm" title="刷新">
                      <RefreshCw className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton variant="ghost" size="sm" title="提醒">
                      <Bell className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton variant="danger" size="sm" title="删除">
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                    <Spinner size="sm" />
                  </div>
                </CardBody>
              </Card>
            </Section>

            {/* Inputs & Form Controls */}
            <Section title="表单控件 Input / Select / Textarea / Field">
              <Card>
                <CardBody className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <Field label="标准输入框" required hint="统一焦点光环与过渡时长">
                    <Input placeholder="输入任务标题..." />
                  </Field>
                  <Field label="错误校验态" error="预估工时必须大于 0">
                    <Input invalid defaultValue="-4" />
                  </Field>
                  <Field label="下拉选择 Select">
                    <Select defaultValue="HIGH">
                      <option value="URGENT">紧急</option>
                      <option value="HIGH">高优先级</option>
                      <option value="MEDIUM">中优先级</option>
                    </Select>
                  </Field>
                  <Field label="禁用态">
                    <Input disabled defaultValue="仅管理员可修改" />
                  </Field>
                  <div className="md:col-span-2">
                    <Field label="多行文本 Textarea">
                      <Textarea rows={3} placeholder="补充验收标准或技术方案..." />
                    </Field>
                  </div>
                </CardBody>
                <CardFooter>
                  <Button variant="secondary">重置</Button>
                  <Button variant="primary">保存表单</Button>
                </CardFooter>
              </Card>
            </Section>

            {/* Badges, Avatars, Progress & Domain */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Section title="通用徽章、头像与进度条">
                <Card padding="md" className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="neutral">Neutral</Badge>
                    <Badge tone="primary">Primary</Badge>
                    <Badge tone="accent">Accent</Badge>
                    <Badge tone="success">Success</Badge>
                    <Badge tone="warning">Warning</Badge>
                    <Badge tone="danger">Danger</Badge>
                    <Badge tone="info">Info</Badge>
                    <Badge tone="success" shape="pill" dotColor="var(--status-success-solid)">
                      在线
                    </Badge>
                  </div>
                  <Divider />
                  <div className="flex items-center gap-2.5">
                    <Avatar name="陈涛" color="#2563eb" size="xs" />
                    <Avatar name="林清" color="#10b981" size="sm" />
                    <Avatar name="Alex Chen" color="#8b5cf6" size="md" />
                    <Avatar name="周明" color="#f59e0b" size="lg" />
                  </div>
                  <Divider />
                  <div className="space-y-2">
                    <ProgressBar percent={38} />
                    <ProgressBar percent={72} color="#8b5cf6" height="h-1.5" />
                    <ProgressBar percent={100} height="h-1.5" />
                  </div>
                </Card>
              </Section>

              <Section title="业务组件层 src/components/domain">
                <Card padding="md" className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <PriorityBadge priority="URGENT" />
                    <PriorityBadge priority="HIGH" />
                    <PriorityBadge priority="MEDIUM" />
                    <PriorityBadge priority="LOW" />
                  </div>
                  <Divider />
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill name="进行中" color="#3b82f6" />
                    <StatusPill name="待评审" color="#f59e0b" />
                    <StatusPill name="已完成" color="#10b981" />
                    <RoleTagBadge tag="前端" />
                    <RoleTagBadge tag="后端" />
                    <BlockerBadge reason="等待接口联调" />
                    <AgentBadge tokenName="Claude Code" />
                  </div>
                </Card>
              </Section>
            </div>

            {/* Alerts & Empty State */}
            <Section title="提示条 Alert 与空态 EmptyState">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Alert tone="info" icon={<Info className="h-4 w-4" />} title="信息提示">
                  所有提示条统一共享语义边框与浅底令牌。
                </Alert>
                <Alert tone="success" icon={<CheckCircle2 className="h-4 w-4" />} title="操作成功">
                  构建通过并已同步至工作区。
                </Alert>
                <Alert tone="warning" icon={<AlertTriangle className="h-4 w-4" />} title="风险预警">
                  当前有 2 条下游任务因前置依赖发生顺延。
                </Alert>
                <Alert tone="danger" icon={<ShieldAlert className="h-4 w-4" />} title="高危提醒">
                  该操作将永久移除记录，请确认后继续。
                </Alert>
              </div>
              <EmptyState
                dotColor="var(--status-success-solid)"
                title="目前没有被阻塞的任务"
                description="当列表数据为空时，统一使用 EmptyState 组件替代零散的空白占位。"
              />
            </Section>
          </FadeIn>
        )}

        {activeSection === "motion" && (
          <FadeIn className="space-y-8">
            <Section title="动效契约 Motion Tokens" count={MOTION_PRESETS_META.length}>
              <Card>
                <div className="divide-y divide-hairline">
                  {MOTION_PRESETS_META.map((m) => (
                    <div key={m.name} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <Badge tone="accent" size="xs">
                          {m.kind}
                        </Badge>
                        <Text variant="mono">{m.name}</Text>
                        <Text variant="caption" tone="secondary">
                          {m.usage}
                        </Text>
                      </div>
                      <Text variant="mono" tone="muted">
                        {m.spec}
                      </Text>
                    </div>
                  ))}
                </div>
              </Card>
            </Section>

            <Section title="实时动效体验区">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader title="浮层与反馈动效" subtitle="均由 AnimatePresence + 弹簧 Token 驱动进出场" />
                  <CardBody className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => setModalOpen(true)}>
                      打开 Modal 弹窗
                    </Button>
                    <Button variant="dangerSoft" onClick={() => setConfirmOpen(true)}>
                      打开 ConfirmDialog
                    </Button>
                    <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
                      <PanelRight className="h-3.5 w-3.5" />
                      <span>滑出右侧 Drawer</span>
                    </Button>
                    <Button
                      variant="successSoft"
                      onClick={() =>
                        pushDemoToast("success", "排期已同步更新", "已自动刷新甘特图与团队负载矩阵")
                      }
                    >
                      触发 Success Toast
                    </Button>
                    <Button
                      variant="subtle"
                      onClick={() =>
                        pushDemoToast("warning", "已级联顺延 2 条下游任务", "ORB-14 → 2026-12-18")
                      }
                    >
                      触发 Warning Toast
                    </Button>
                  </CardBody>
                </Card>

                <Card>
                  <CardHeader
                    title="折叠与列表交错入场"
                    action={
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setStaggerKey((k) => k + 1)}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>重播入场</span>
                      </Button>
                    }
                  />
                  <CardBody className="space-y-3">
                    <Button
                      variant="subtle"
                      size="xs"
                      onClick={() => setCollapseOpen((v) => !v)}
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-[var(--duration-normal)] ${
                          collapseOpen ? "rotate-180" : ""
                        }`}
                      />
                      <span>{collapseOpen ? "收起折叠面板" : "展开折叠面板"}</span>
                    </Button>
                    <Collapse open={collapseOpen}>
                      <div className="rounded-control border border-hairline bg-subtle p-3 text-caption text-fg-secondary">
                        使用统一 Collapse 原语实现高度与透明度的平滑展开收起，不再在业务代码里手写 max-height 技巧。
                      </div>
                    </Collapse>

                    <StaggerGroup key={staggerKey} className="grid grid-cols-3 gap-2 pt-1">
                      {["Token 驱动", "弹簧物理", "统一退场"].map((item) => (
                        <StaggerItem key={item}>
                          <div className="rounded-control border border-hairline bg-subtle px-3 py-2 text-center text-caption font-medium text-fg">
                            {item}
                          </div>
                        </StaggerItem>
                      ))}
                    </StaggerGroup>
                  </CardBody>
                </Card>
              </div>
            </Section>
          </FadeIn>
        )}
      </main>

      {/* Interactive Overlay Demos */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="标准模态弹窗 Modal"
        subtitle="基于 ScaleDialog + MOTION_SPRING.modal 统一驱动弹出与退场"
      >
        <div className="space-y-4">
          <Field label="示例字段">
            <Input placeholder="感受统一聚焦光环与圆角..." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setModalOpen(false);
                pushDemoToast("success", "弹窗操作已完成");
              }}
            >
              确认
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          pushDemoToast("error", "已执行高危确认演示");
        }}
        title="确认删除该条记录？"
        description="ConfirmDialog 统一封装了高危二次确认的弹窗结构、层级与按钮顺序。"
        confirmLabel="确认删除"
      />

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} widthClass="w-full max-w-md">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
          <div>
            <Heading level="section" as="h3">
              标准右侧抽屉 Drawer
            </Heading>
            <Text variant="caption" tone="muted">
              基于 SlideDrawer + MOTION_SPRING.drawer
            </Text>
          </div>
          <Button variant="ghost" size="xs" onClick={() => setDrawerOpen(false)}>
            关闭
          </Button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <Alert tone="info" icon={<Info className="h-4 w-4" />}>
            TaskDetailDrawer 等侧滑面板均共用同一套抽屉外壳、层级（z-drawer）与弹簧曲线。
          </Alert>
          <Field label="抽屉内表单示例">
            <Input defaultValue="ORB-102 统一设计系统" />
          </Field>
        </div>
      </Drawer>

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))}
      />
    </div>
  );
}
