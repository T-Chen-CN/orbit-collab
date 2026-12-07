"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  BarChart3,
  Bot,
  CalendarRange,
  CornerDownLeft,
  FolderKanban,
  GitPullRequest,
  Kanban,
  LayoutDashboard,
  ListTree,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { PriorityBadge, StatusPill } from "@/components/domain";
import {
  IconButton,
  registerOverlay,
  ScaleDialog,
  Text,
  useOverlayFocusTrap,
} from "@/design-system";
import type { ActiveTab, ProjectSummary, ProjectWorkspaceData } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

interface PaletteItem {
  id: string;
  group: "tasks" | "actions" | "views" | "projects";
  title: string;
  subtitle?: string;
  keywords: string;
  shortcut?: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  onSelect: () => void;
}

const VIEW_ENTRIES: {
  id: ActiveTab;
  label: string;
  keywords: string;
  icon: React.ReactNode;
}[] = [
  { id: "overview", label: "项目总览", keywords: "overview zonglan 仪表盘 概览", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "hierarchy", label: "WBS 层级拆解", keywords: "wbs hierarchy 里程碑 模块 子任务 拆解", icon: <ListTree className="h-4 w-4" /> },
  { id: "kanban", label: "执行看板", keywords: "kanban board 拖拽 列", icon: <Kanban className="h-4 w-4" /> },
  { id: "gantt", label: "甘特排期", keywords: "gantt timeline 排期 依赖 顺延", icon: <CalendarRange className="h-4 w-4" /> },
  { id: "graph", label: "关联画布", keywords: "graph canvas dependency dag 画布 关联 依赖 拓扑 上下游 链路", icon: <Workflow className="h-4 w-4" /> },
  { id: "workload", label: "人员负载矩阵", keywords: "workload 负荷 负载 人力 日历", icon: <Users className="h-4 w-4" /> },
  { id: "blockers", label: "风险与阻塞", keywords: "blockers risk 阻塞 风险 延期", icon: <AlertOctagon className="h-4 w-4" /> },
  { id: "reports", label: "工时复盘报表", keywords: "reports time csv 工时 复盘 报表 导出", icon: <BarChart3 className="h-4 w-4" /> },
  { id: "git", label: "GitHub 代码联动", keywords: "git github webhook pr commit repo 代码 仓库 绑定", icon: <GitPullRequest className="h-4 w-4" /> },
  { id: "mcp", label: "AI 插件与接入中心", keywords: "mcp plugin 插件 agent oauth token api 接口", icon: <Bot className="h-4 w-4" /> },
  { id: "settings", label: "团队与工作流", keywords: "settings 团队 成员 权限 状态列 设置", icon: <Settings className="h-4 w-4" /> },
];

const GROUP_LABELS: Record<PaletteItem["group"], string> = {
  tasks: "当前项目任务",
  actions: "快捷指令",
  views: "切换工作视图",
  projects: "切换研发项目",
};

export function CommandPalette({
  open,
  onClose,
  workspace,
  projects,
  activeProjectId,
  canWrite,
  isDark,
  onToggleTheme,
  onNavigateTab,
  onSwitchProject,
  onOpenTask,
  onOpenNewTask,
}: {
  open: boolean;
  onClose: () => void;
  workspace: ProjectWorkspaceData | null;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  canWrite: boolean;
  isDark: boolean;
  onToggleTheme: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onSwitchProject: (projectId: string) => void;
  onOpenTask: (taskId: string) => void;
  onOpenNewTask: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listboxId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useOverlayFocusTrap(open, panelRef);

  useEffect(() => {
    if (!open) return;
    return registerOverlay({
      id: `command-palette-${listboxId}`,
      onEscape: () => onCloseRef.current(),
      lockScroll: true,
    });
  }, [open, listboxId]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    if (workspace) {
      const matchedTasks = workspace.tasks
        .filter((t) => {
          if (!q) return true;
          const hay =
            `${t.key} ${t.title} ${t.assignee?.name ?? ""} ${t.roleTag ?? ""} ${t.status.name}`.toLowerCase();
          return hay.includes(q);
        })
        .sort((a, b) => {
          if (q) {
            const aExact = a.key.toLowerCase().startsWith(q) ? 1 : 0;
            const bExact = b.key.toLowerCase().startsWith(q) ? 1 : 0;
            if (aExact !== bExact) return bExact - aExact;
          }
          return Number(b.isBlocked) - Number(a.isBlocked);
        })
        .slice(0, q ? 10 : 5);

      for (const t of matchedTasks) {
        list.push({
          id: `task-${t.id}`,
          group: "tasks",
          title: `${t.key} · ${t.title}`,
          subtitle: t.assignee ? `负责人：${t.assignee.name}` : "未指派",
          keywords: `${t.key} ${t.title}`,
          icon: <PriorityBadge priority={t.priority} compact />,
          badge: <StatusPill name={t.status.name} color={t.status.color} />,
          onSelect: () => {
            onClose();
            onOpenTask(t.id);
          },
        });
      }
    }

    const actions: PaletteItem[] = [];
    if (canWrite && workspace) {
      actions.push({
        id: "action-new-task",
        group: "actions",
        title: `在「${workspace.project.name}」中新建任务`,
        subtitle: "快速录入任务并分配负责人与排期",
        keywords: "new task create 新建 创建 任务 c",
        shortcut: "C",
        icon: <Plus className="h-4 w-4 text-accent" />,
        onSelect: () => {
          onClose();
          onOpenNewTask();
        },
      });
    }
    actions.push({
      id: "action-theme",
      group: "actions",
      title: isDark ? "切换为浅色外观（Paper）" : "切换为深色外观（Obsidian）",
      subtitle: "即时切换工作台明暗主题",
      keywords: "theme dark light 主题 暗黑 亮色 深色 外观",
      icon: isDark ? (
        <Sun className="h-4 w-4 text-fg-secondary" />
      ) : (
        <Moon className="h-4 w-4 text-fg-secondary" />
      ),
      onSelect: () => {
        onToggleTheme();
        onClose();
      },
    });
    actions.push({
      id: "action-export-report",
      group: "actions",
      title: "打开工时复盘与 CSV 导出",
      subtitle: "查看模块/成员预估与实际工时偏差",
      keywords: "report csv export 工时 复盘 导出",
      icon: <BarChart3 className="h-4 w-4 text-fg-secondary" />,
      onSelect: () => {
        onNavigateTab("reports");
        onClose();
      },
    });

    for (const act of actions) {
      if (!q || `${act.title} ${act.subtitle ?? ""} ${act.keywords}`.toLowerCase().includes(q)) {
        list.push(act);
      }
    }

    for (const v of VIEW_ENTRIES) {
      if (!q || `${v.label} ${v.keywords}`.toLowerCase().includes(q)) {
        list.push({
          id: `view-${v.id}`,
          group: "views",
          title: `前往：${v.label}`,
          keywords: v.keywords,
          icon: <span className="text-fg-muted">{v.icon}</span>,
          onSelect: () => {
            onNavigateTab(v.id);
            onClose();
          },
        });
      }
    }

    for (const p of projects) {
      if (p.id === activeProjectId && !q) continue;
      if (!q || `${p.key} ${p.name} 项目 project`.toLowerCase().includes(q)) {
        list.push({
          id: `project-${p.id}`,
          group: "projects",
          title: `切换项目：${p.key} · ${p.name}`,
          subtitle: `当前进度 ${p.progress.percent}% (${p.progress.completed}/${p.progress.total})`,
          keywords: `${p.key} ${p.name}`,
          icon: <FolderKanban className="h-4 w-4" style={{ color: p.color }} />,
          onSelect: () => {
            onSwitchProject(p.id);
            onClose();
          },
        });
      }
    }

    return list;
  }, [
    activeProjectId,
    canWrite,
    isDark,
    onClose,
    onNavigateTab,
    onOpenNewTask,
    onOpenTask,
    onSwitchProject,
    onToggleTheme,
    projects,
    query,
    workspace,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (items.length === 0) {
      if (activeIndex !== 0) setActiveIndex(0);
    } else if (activeIndex >= items.length) {
      setActiveIndex(items.length - 1);
    }
  }, [items.length, activeIndex]);

  const safeActiveIndex = items.length === 0 ? -1 : Math.min(activeIndex, items.length - 1);

  useEffect(() => {
    if (!open || safeActiveIndex < 0) return;
    const el = itemRefs.current[safeActiveIndex];
    if (el) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [safeActiveIndex, open]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (items.length === 0 ? 0 : (prev + 1) % items.length));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        items.length === 0 ? 0 : (prev - 1 + items.length) % items.length
      );
      return;
    }
    if (e.key === "Enter" && safeActiveIndex >= 0 && items[safeActiveIndex]) {
      e.preventDefault();
      items[safeActiveIndex].onSelect();
    }
  }

  const grouped: {
    group: PaletteItem["group"];
    entries: { item: PaletteItem; flatIndex: number }[];
  }[] = [];
  items.forEach((item, flatIndex) => {
    let bucket = grouped.find((g) => g.group === item.group);
    if (!bucket) {
      bucket = { group: item.group, entries: [] };
      grouped.push(bucket);
    }
    bucket.entries.push({ item, flatIndex });
  });

  return (
    <ScaleDialog
      open={open}
      onBackdropClick={onClose}
      zIndexClass="z-command"
      align="top"
      panelRef={panelRef}
      ariaLabel="全局命令面板"
      panelClassName="flex max-h-[68vh] w-full max-w-xl flex-col overflow-hidden rounded-modal bg-elevated shadow-ds-modal"
    >
      <div onKeyDown={handleKeyDown} className="flex max-h-[68vh] flex-col">
        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-hairline px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-label="搜索任务、视图、项目或指令"
            aria-activedescendant={
              safeActiveIndex >= 0 ? `${listboxId}-opt-${items[safeActiveIndex].id}` : undefined
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索任务编号（如 CORE-8）、切换视图、项目或输入指令..."
            className="flex-1 bg-transparent text-body text-fg placeholder:text-fg-muted outline-none"
          />
          {query && (
            <IconButton size="xs" onClick={() => setQuery("")} title="清空搜索">
              <X className="h-3.5 w-3.5" />
            </IconButton>
          )}
          <kbd className="rounded-md border border-hairline bg-subtle px-1.5 py-0.5 font-mono-code text-micro text-fg-muted">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div
          id={listboxId}
          role="listbox"
          aria-label="命令面板结果"
          className="flex-1 overflow-y-auto p-2"
        >
          {grouped.length === 0 ? (
            <div className="py-12 text-center text-caption text-fg-muted">
              没有找到匹配「{query}」的任务或指令
            </div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} role="group" aria-label={GROUP_LABELS[section.group]} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1.5 text-micro font-semibold uppercase tracking-wider text-fg-muted">
                  {GROUP_LABELS[section.group]}
                </div>
                <div className="space-y-0.5">
                  {section.entries.map(({ item, flatIndex }) => {
                    const selected = flatIndex === safeActiveIndex;
                    return (
                      <button
                        key={item.id}
                        id={`${listboxId}-opt-${item.id}`}
                        role="option"
                        aria-selected={selected}
                        type="button"
                        ref={(el) => {
                          itemRefs.current[flatIndex] = el;
                        }}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={item.onSelect}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 rounded-control px-2.5 py-2 text-left text-caption transition-colors duration-[var(--duration-fast)]",
                          selected
                            ? "bg-hover text-fg"
                            : "text-fg-secondary hover:bg-subtle"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                            {item.icon}
                          </span>
                          <div className="min-w-0">
                            <Text variant="label" className="truncate">
                              {item.title}
                            </Text>
                            {item.subtitle && (
                              <Text variant="caption" tone="muted" className="truncate">
                                {item.subtitle}
                              </Text>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.badge}
                          {item.shortcut && (
                            <kbd className="rounded border border-hairline bg-subtle px-1.5 py-0.5 font-mono-code text-micro text-fg-muted">
                              {item.shortcut}
                            </kbd>
                          )}
                          {selected && <CornerDownLeft className="h-3.5 w-3.5 text-fg-muted" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-hairline bg-sidebar px-4 py-2 text-micro text-fg-muted">
          <div className="flex items-center gap-3">
            <span>↑↓ 移动</span>
            <span>Enter 执行</span>
            <span>Esc 关闭</span>
          </div>
          {canWrite && <span>工作台按 C 快速新建任务</span>}
        </div>
      </div>
    </ScaleDialog>
  );
}
