"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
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
  X,
} from "lucide-react";
import { PriorityBadge, StatusPill } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import {
  ActiveTab,
  ProjectSummary,
  ProjectWorkspaceData,
} from "@/types/orbit";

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
  { id: "workload", label: "人员负载矩阵", keywords: "workload 负荷 负载 人力 日历", icon: <Users className="h-4 w-4" /> },
  { id: "blockers", label: "风险与阻塞", keywords: "blockers risk 阻塞 风险 延期", icon: <AlertOctagon className="h-4 w-4" /> },
  { id: "reports", label: "工时复盘报表", keywords: "reports time csv 工时 复盘 报表 导出", icon: <BarChart3 className="h-4 w-4" /> },
  { id: "git", label: "Git 代码联动", keywords: "git github gitlab gitee webhook pr commit 代码", icon: <GitPullRequest className="h-4 w-4" /> },
  { id: "mcp", label: "开放 MCP 中心", keywords: "mcp agent oauth token api 接口", icon: <Bot className="h-4 w-4" /> },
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
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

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

    // 1. Matching tasks in active project
    if (workspace) {
      const matchedTasks = workspace.tasks
        .filter((t) => {
          if (!q) return true;
          const hay = `${t.key} ${t.title} ${t.assignee?.name ?? ""} ${t.roleTag ?? ""} ${t.status.name}`.toLowerCase();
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

    // 2. Quick Actions
    const actions: PaletteItem[] = [];
    if (canWrite && workspace) {
      actions.push({
        id: "action-new-task",
        group: "actions",
        title: `在「${workspace.project.name}」中新建任务`,
        subtitle: "快速录入任务并分配负责人与排期",
        keywords: "new task create 新建 创建 任务 c",
        shortcut: "C",
        icon: <Plus className="h-4 w-4 text-indigo-500" />,
        onSelect: () => {
          onClose();
          onOpenNewTask();
        },
      });
    }
    actions.push({
      id: "action-theme",
      group: "actions",
      title: isDark ? "切换为亮色外观模式" : "切换为深色外观模式",
      subtitle: "即时切换 Linear 风格浅色/深色主题",
      keywords: "theme dark light 主题 暗黑 亮色 深色 外观",
      icon: isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-500" />,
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
      icon: <BarChart3 className="h-4 w-4 text-emerald-500" />,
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

    // 3. Views
    for (const v of VIEW_ENTRIES) {
      if (!q || `${v.label} ${v.keywords}`.toLowerCase().includes(q)) {
        list.push({
          id: `view-${v.id}`,
          group: "views",
          title: `前往：${v.label}`,
          keywords: v.keywords,
          icon: <span className="text-[var(--text-secondary)]">{v.icon}</span>,
          onSelect: () => {
            onNavigateTab(v.id);
            onClose();
          },
        });
      }
    }

    // 4. Projects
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
    if (!open) return;
    const el = itemRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  if (!open) return null;

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      onClose();
      return;
    }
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
    if (e.key === "Enter" && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].onSelect();
    }
  }

  // Group items preserving flat index mapping for arrow keys
  const grouped: { group: PaletteItem["group"]; entries: { item: PaletteItem; flatIndex: number }[] }[] = [];
  items.forEach((item, flatIndex) => {
    let bucket = grouped.find((g) => g.group === item.group);
    if (!bucket) {
      bucket = { group: item.group, entries: [] };
      grouped.push(bucket);
    }
    bucket.entries.push({ item, flatIndex });
  });

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局命令面板"
        onKeyDown={handleKeyDown}
        className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索任务编号（如 CORE-8）、切换视图、项目或输入指令..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--text-muted)]">
              没有找到匹配「{query}」的任务或指令
            </div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {GROUP_LABELS[section.group]}
                </div>
                <div className="space-y-0.5">
                  {section.entries.map(({ item, flatIndex }) => {
                    const selected = flatIndex === activeIndex;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          itemRefs.current[flatIndex] = el;
                        }}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={item.onSelect}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                          selected
                            ? "bg-indigo-500/15 text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0">{item.icon}</span>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--text-primary)]">
                              {item.title}
                            </div>
                            {item.subtitle && (
                              <div className="truncate text-[11px] text-[var(--text-muted)]">
                                {item.subtitle}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.badge}
                          {item.shortcut && (
                            <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)]">
                              {item.shortcut}
                            </kbd>
                          )}
                          {selected && (
                            <CornerDownLeft className="h-3.5 w-3.5 text-indigo-500" />
                          )}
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
        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-4 py-2 text-[10px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span>↑↓ 移动光标</span>
            <span>Enter 执行</span>
            <span>Esc 关闭</span>
          </div>
          <span>工作台按 C 可快速新建任务</span>
        </div>
      </div>
    </div>
  );
}
