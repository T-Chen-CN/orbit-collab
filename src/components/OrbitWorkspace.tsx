"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import {
  AlertOctagon,
  BarChart3,
  Bot,
  CalendarRange,
  FolderPlus,
  GitPullRequest,
  Kanban,
  Layers,
  LayoutDashboard,
  ListTree,
  LogOut,
  Moon,
  Plus,
  Radio,
  Search,
  Settings,
  Sun,
  Users,
} from "lucide-react";
import { LoginView } from "@/components/auth/LoginView";
import { SetupView } from "@/components/auth/SetupView";
import { CommandPalette } from "@/components/CommandPalette";
import { TaskDetailDrawer } from "@/components/drawer/TaskDetailDrawer";
import { Avatar, Modal, ProgressBar, ToastStack } from "@/components/ui/primitives";
import { BlockersView } from "@/components/views/BlockersView";
import { GanttNavTarget, GanttView } from "@/components/views/GanttView";
import { GitIntegrationView } from "@/components/views/GitIntegrationView";
import { HierarchyView } from "@/components/views/HierarchyView";
import { KanbanView } from "@/components/views/KanbanView";
import { McpCenterView } from "@/components/views/McpCenterView";
import { OverviewView } from "@/components/views/OverviewView";
import { SettingsView } from "@/components/views/SettingsView";
import { TimeReportView } from "@/components/views/TimeReportView";
import { WorkloadNavTarget, WorkloadView } from "@/components/views/WorkloadView";
import { ApiClientError, apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  ActiveTab,
  ProjectSummary,
  ProjectWorkspaceData,
  ToastItem,
  UserSummary,
} from "@/types/orbit";

export function OrbitWorkspace() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const [authChecked, setAuthChecked] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [appVersion, setAppVersion] = useState<{ version: string; commitSha: string } | null>(null);
  const [currentUser, setCurrentUser] = useState<UserSummary | null>(null);
  const [demoUsers, setDemoUsers] = useState<
    { id: string; email: string; name: string; title: string; avatarColor: string; role: string }[]
  >([]);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<ProjectWorkspaceData | null>(null);
  const [users, setUsers] = useState<UserSummary[]>([]);

  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [ganttNavTarget, setGanttNavTarget] = useState<GanttNavTarget | null>(null);
  const [workloadNavTarget, setWorkloadNavTarget] = useState<WorkloadNavTarget | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const workspaceReqSeq = useRef(0);
  const sseDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshInFlight = useRef<Promise<void> | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  // Quick new task modal fields
  const [ntTitle, setNtTitle] = useState("");
  const [ntModuleId, setNtModuleId] = useState("");
  const [ntAssigneeId, setNtAssigneeId] = useState("");
  const [ntPriority, setNtPriority] = useState("MEDIUM");
  const [ntRoleTag, setNtRoleTag] = useState("");
  const [ntStart, setNtStart] = useState("");
  const [ntDue, setNtDue] = useState("");
  const [ntHours, setNtHours] = useState("8");

  // New project modal fields
  const [npKey, setNpKey] = useState("");
  const [npName, setNpName] = useState("");
  const [npDesc, setNpDesc] = useState("");
  const [npColor, setNpColor] = useState("#6366f1");

  useEffect(() => setMounted(true), []);

  const pushToast = useCallback((toast: Omit<ToastItem, "id">) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, toast.actionLabel ? 9000 : 4500);
  }, []);

  const notifyMessage = useCallback(
    (msg: string, variant?: ToastItem["variant"]) => {
      pushToast({ title: msg, variant });
    },
    [pushToast]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleAuthFailure = useCallback(
    (err: unknown) => {
      if (err instanceof ApiClientError && err.status === 401) {
        setCurrentUser(null);
        setWorkspace(null);
        setSelectedTaskId(null);
        pushToast({ title: "登录会话已失效，请重新登录", variant: "warning" });
        return true;
      }
      return false;
    },
    [pushToast]
  );

  const loadSession = useCallback(async () => {
    try {
      const res = await apiFetch<{
        user: UserSummary | null;
        demoUsers: {
          id: string;
          email: string;
          name: string;
          title: string;
          avatarColor: string;
          role: string;
        }[];
        needsSetup?: boolean;
        appVersion?: { version: string; commitSha: string };
      }>("/api/auth/me");
      setCurrentUser(res.user);
      setDemoUsers(res.demoUsers);
      setNeedsSetup(Boolean(res.needsSetup));
      if (res.appVersion) setAppVersion(res.appVersion);
    } catch {
      setCurrentUser(null);
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const loadProjectsAndUsers = useCallback(async () => {
    if (!currentUser) return;
    try {
      const [projRes, userRes] = await Promise.all([
        apiFetch<{ projects: ProjectSummary[] }>("/api/projects"),
        apiFetch<{ users: UserSummary[] }>("/api/users?includeDisabled=true"),
      ]);
      setProjects(projRes.projects);
      setUsers(userRes.users);
      setActiveProjectId((prev) => {
        if (prev && projRes.projects.some((p) => p.id === prev)) return prev;
        return projRes.projects[0]?.id ?? null;
      });
      if (projRes.projects.length === 0) {
        setWorkspace(null);
      }
    } catch (err) {
      if (!handleAuthFailure(err)) {
        pushToast({
          title: err instanceof Error ? err.message : "加载项目与成员列表失败",
          variant: "error",
        });
      }
    } finally {
      setProjectsLoaded(true);
    }
  }, [currentUser, handleAuthFailure, pushToast]);

  const loadWorkspace = useCallback(async () => {
    if (!currentUser || !activeProjectId) return;
    const seq = ++workspaceReqSeq.current;
    try {
      const ws = await apiFetch<ProjectWorkspaceData>(`/api/projects/${activeProjectId}`);
      if (seq === workspaceReqSeq.current) {
        setWorkspace(ws);
      }
    } catch (err) {
      if (seq === workspaceReqSeq.current && !handleAuthFailure(err)) {
        pushToast({
          title: err instanceof Error ? err.message : "加载项目工作区失败",
          variant: "error",
        });
      }
    }
  }, [currentUser, activeProjectId, handleAuthFailure, pushToast]);

  const refreshAll = useCallback(async () => {
    if (refreshInFlight.current) {
      return refreshInFlight.current;
    }
    const job = (async () => {
      await Promise.all([loadProjectsAndUsers(), loadWorkspace()]);
      setRefreshSignal((s) => s + 1);
    })().finally(() => {
      refreshInFlight.current = null;
    });
    refreshInFlight.current = job;
    return job;
  }, [loadProjectsAndUsers, loadWorkspace]);

  const refreshAllRef = useRef(refreshAll);
  const pushToastRef = useRef(pushToast);
  useEffect(() => {
    refreshAllRef.current = refreshAll;
    pushToastRef.current = pushToast;
  }, [refreshAll, pushToast]);

  // Reset main scroll position whenever switching views or projects
  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [activeTab, activeProjectId]);

  useEffect(() => {
    if (currentUser) {
      setProjectsLoaded(false);
      loadProjectsAndUsers();
    }
  }, [currentUser, loadProjectsAndUsers]);

  useEffect(() => {
    if (currentUser && activeProjectId) {
      loadWorkspace();
    }
  }, [currentUser, activeProjectId, loadWorkspace]);

  // Active (non-disabled) users for task assignee pickers
  const activeUsers = useMemo(() => users.filter((u) => !u.isDisabled), [users]);

  // Stable SSE connection per logged-in user with debounced refresh to coalesce rapid echoes
  const userId = currentUser?.id;
  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    const es = new EventSource("/api/events");

    es.addEventListener("connected", () => {
      if (!disposed) setSseConnected(true);
    });
    es.addEventListener("revoked", () => {
      if (disposed) return;
      es.close();
      setCurrentUser(null);
      setWorkspace(null);
      setSelectedTaskId(null);
      pushToastRef.current({
        title: "当前账号会话已被吊销，请重新登录",
        variant: "warning",
      });
    });
    es.addEventListener("update", (ev) => {
      if (disposed) return;
      try {
        const data = JSON.parse(ev.data) as {
          actorType?: "HUMAN" | "AGENT";
          actorName?: string;
          summary?: string;
        };
        if (data.actorType === "AGENT") {
          pushToastRef.current({
            title: `MCP Agent 实时更新（${data.actorName ?? "Agent"}）`,
            description: data.summary,
            variant: "default",
          });
        }
      } catch {
        // ignore parse errors
      }
      if (sseDebounceTimer.current) clearTimeout(sseDebounceTimer.current);
      sseDebounceTimer.current = setTimeout(() => {
        if (!disposed) {
          void refreshAllRef.current();
        }
      }, 220);
    });
    es.onerror = () => {
      if (!disposed) setSseConnected(false);
    };

    return () => {
      disposed = true;
      if (sseDebounceTimer.current) clearTimeout(sseDebounceTimer.current);
      es.close();
      setSseConnected(false);
    };
  }, [userId]);

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" });
    setCurrentUser(null);
    setWorkspace(null);
    setSelectedTaskId(null);
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace) return;
    const parsedHours = Number(ntHours);
    if (!Number.isFinite(parsedHours) || parsedHours <= 0) {
      pushToast({ title: "预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    try {
      await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          projectId: workspace.project.id,
          // Respect explicit "暂不归属模块" (empty string -> null)
          moduleId: ntModuleId || null,
          assigneeId: ntAssigneeId || null,
          title: ntTitle,
          priority: ntPriority,
          roleTag: ntRoleTag || null,
          startDate: ntStart || null,
          dueDate: ntDue || null,
          estimatedHours: parsedHours,
        }),
      });
      setNtTitle("");
      setNtRoleTag("");
      setNtAssigneeId("");
      setNtPriority("MEDIUM");
      setNtStart("");
      setNtDue("");
      setNtHours("8");
      setNewTaskOpen(false);
      pushToast({ title: "新任务已创建", variant: "success" });
      await refreshAll();
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ project: { id: string; name: string } }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          key: npKey,
          name: npName,
          description: npDesc,
          color: npColor,
        }),
      });
      setNpKey("");
      setNpName("");
      setNpDesc("");
      setNewProjectOpen(false);
      await loadProjectsAndUsers();
      setActiveProjectId(res.project.id);
      setActiveTab("overview");
      pushToast({ title: `项目「${res.project.name}」已创建`, variant: "success" });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    }
  }

  const openNewTaskModal = useCallback(() => {
    if (!workspace) return;
    setNtModuleId(workspace.modules[0]?.id ?? "");
    setNtHours("8");
    setNewTaskOpen(true);
  }, [workspace]);

  const handleOpenTaskCrossProject = useCallback(
    (taskId: string, taskProjectId?: string) => {
      if (taskProjectId && taskProjectId !== activeProjectId) {
        setActiveProjectId(taskProjectId);
      }
      setSelectedTaskId(taskId);
    },
    [activeProjectId]
  );

  const handleOpenWorkloadForMember = useCallback(
    (userId: string, startDate?: string) => {
      setWorkloadNavTarget({ focusUserId: userId, startDate, nonce: Date.now() });
      setActiveTab("workload");
    },
    []
  );

  const handleOpenGanttForMember = useCallback((userId: string) => {
    setGanttNavTarget({
      groupBy: "assignee",
      focusAssigneeId: userId,
      nonce: Date.now(),
    });
    setActiveTab("gantt");
  }, []);

  useEffect(() => {
    if (activeTab !== "gantt" && ganttNavTarget) {
      setGanttNavTarget(null);
    }
    if (activeTab !== "workload" && workloadNavTarget) {
      setWorkloadNavTarget(null);
    }
  }, [activeTab, ganttNavTarget, workloadNavTarget]);

  // Global keyboard shortcuts: Ctrl+K / Cmd+K for Command Palette, C for New Task
  useEffect(() => {
    if (!currentUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === "c" &&
        !commandPaletteOpen &&
        !newTaskOpen &&
        !newProjectOpen &&
        !selectedTaskId &&
        currentUser.role !== "VIEWER" &&
        workspace
      ) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toUpperCase();
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target?.isContentEditable
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        window.setTimeout(() => openNewTaskModal(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    commandPaletteOpen,
    currentUser,
    newProjectOpen,
    newTaskOpen,
    openNewTaskModal,
    selectedTaskId,
    workspace,
  ]);

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--bg-canvas)] text-xs text-[var(--text-muted)]">
        正在初始化 Orbit 工作台...
      </div>
    );
  }

  if (!currentUser) {
    if (needsSetup) {
      return (
        <SetupView
          onInitialized={(u) => {
            setNeedsSetup(false);
            setCurrentUser(u);
            pushToast({
              title: `工作台初始化完成，欢迎 ${u.name}`,
              description: "初始化入口已自动永久锁定",
              variant: "success",
            });
          }}
          onAlreadyInitialized={() => {
            setNeedsSetup(false);
            loadSession();
          }}
        />
      );
    }

    return (
      <LoginView
        demoUsers={demoUsers}
        onLoggedIn={(u) => {
          setCurrentUser(u);
          pushToast({ title: `欢迎回来，${u.name}`, variant: "success" });
        }}
      />
    );
  }

  const canWrite = currentUser.role !== "VIEWER";
  const isAdmin = currentUser.role === "ADMIN";

  const riskBadgeCount = workspace
    ? workspace.risks.uniqueAlertCount ??
      new Set([
        ...workspace.risks.blockedTasks.map((t) => t.id),
        ...workspace.risks.overdueTasks.map((t) => t.id),
      ]).size
    : 0;

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.ReactNode;
    badge?: number | string;
    badgeTone?: string;
  }[] = [
    { id: "overview", label: "项目总览", icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: "hierarchy", label: "WBS 层级拆解", icon: <ListTree className="h-4 w-4" /> },
    { id: "kanban", label: "执行看板", icon: <Kanban className="h-4 w-4" /> },
    { id: "gantt", label: "甘特排期", icon: <CalendarRange className="h-4 w-4" /> },
    { id: "workload", label: "人员负载矩阵", icon: <Users className="h-4 w-4" /> },
    {
      id: "blockers",
      label: "风险与阻塞",
      icon: <AlertOctagon className="h-4 w-4" />,
      badge: riskBadgeCount > 0 ? riskBadgeCount : undefined,
      badgeTone: "bg-rose-500/20 text-rose-400",
    },
    { id: "reports", label: "工时复盘报表", icon: <BarChart3 className="h-4 w-4" /> },
    { id: "git", label: "Git 代码联动", icon: <GitPullRequest className="h-4 w-4" /> },
    {
      id: "mcp",
      label: "开放 MCP 中心",
      icon: <Bot className="h-4 w-4" />,
      badge: "API",
      badgeTone: "bg-violet-500/20 text-violet-400",
    },
    { id: "settings", label: "团队与工作流", icon: <Settings className="h-4 w-4" /> },
  ];

  const hasNoProjects = projectsLoaded && projects.length === 0;

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Linear-Style Sidebar */}
      <aside className="flex w-[236px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        {/* Brand + Theme Toggle */}
        <div className="flex h-12 items-center justify-between border-b border-[var(--border-hairline)] px-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 text-white shadow-xs">
              <Layers className="h-3.5 w-3.5" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight">Orbit 星轨</span>
          </div>

          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title="切换亮色/深色主题"
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {mounted && theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Project Switcher */}
        <div className="border-b border-[var(--border-hairline)] p-3">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <span>研发项目 ({projects.length})</span>
            {isAdmin && (
              <button
                onClick={() => setNewProjectOpen(true)}
                title="新建研发项目"
                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="space-y-1">
            {projects.map((p) => {
              const active = p.id === activeProjectId;
              return (
                <button
                  key={p.id}
                  onClick={() => setActiveProjectId(p.id)}
                  className={cn(
                    "w-full rounded-lg px-2.5 py-2 text-left transition-colors",
                    active
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/60"
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-xs"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="truncate text-xs font-medium">{p.name}</span>
                    </span>
                    <span className="shrink-0 font-mono-code text-[10px] tabular-nums text-[var(--text-muted)]">
                      {p.progress.percent}%
                    </span>
                  </div>
                  <ProgressBar
                    percent={p.progress.percent}
                    color={p.color}
                    height="h-1"
                    className="mt-1.5"
                  />
                </button>
              );
            })}
            {hasNoProjects && (
              <div className="rounded-lg border border-dashed border-[var(--border-strong)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
                暂无研发项目
              </div>
            )}
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2.5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={cn(
                  "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                  active
                    ? "bg-indigo-500/15 text-indigo-400"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                )}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 font-mono-code text-[10px] font-semibold",
                      item.badgeTone
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer: SSE status + Current User */}
        <div className="border-t border-[var(--border-hairline)] p-3">
          <div className="mb-2 flex items-center justify-between gap-1.5 text-[10px] text-[var(--text-muted)]">
            <span className="flex items-center gap-1.5">
              <Radio
                className={cn("h-3 w-3", sseConnected ? "text-emerald-400" : "text-amber-400")}
              />
              <span>{sseConnected ? "SSE 实时协同已连接" : "正在重连实时推送..."}</span>
            </span>
            {appVersion && (
              <span
                title={`Orbit v${appVersion.version} (${appVersion.commitSha})`}
                className="font-mono-code text-[10px] opacity-75"
              >
                v{appVersion.version}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar name={currentUser.name} color={currentUser.avatarColor} size="sm" />
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                  {currentUser.name}
                </div>
                <div className="truncate text-[10px] text-[var(--text-muted)]">
                  {currentUser.role} · {currentUser.title}
                </div>
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="切换账号 / 退出登录"
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Slim Header */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5">
          <div className="flex items-center gap-2.5 text-xs">
            {workspace ? (
              <>
                <span className="font-mono-code font-semibold text-[var(--text-muted)]">
                  {workspace.project.key}
                </span>
                <span className="text-[var(--text-muted)]">/</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {navItems.find((n) => n.id === activeTab)?.label}
                </span>
              </>
            ) : (
              <span className="font-semibold text-[var(--text-primary)]">
                {navItems.find((n) => n.id === activeTab)?.label}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCommandPaletteOpen(true)}
              title="打开全局命令面板 (Ctrl+K)"
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span className="hidden md:inline">搜索任务 / 指令</span>
              <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[10px] leading-none text-[var(--text-muted)]">
                Ctrl K
              </kbd>
            </button>
            {workspace && (
              <span className="hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-2.5 py-1 font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)] sm:inline-flex">
                总进度 {workspace.project.progress.percent}% ({workspace.project.progress.completed}/
                {workspace.project.progress.total})
              </span>
            )}
            {canWrite && workspace && (
              <button
                onClick={openNewTaskModal}
                title="新建任务 (快捷键 C)"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" />
                新建任务
              </button>
            )}
          </div>
        </header>

        {/* Active View Canvas */}
        <main ref={mainScrollRef} className="min-h-0 flex-1 overflow-auto">
          {activeTab === "mcp" ? (
            <McpCenterView
              currentUser={currentUser}
              projects={projects}
              refreshSignal={refreshSignal}
              onRefreshProject={refreshAll}
              onToast={pushToast}
            />
          ) : activeTab === "settings" ? (
            <SettingsView
              workspace={workspace}
              currentUser={currentUser}
              users={users}
              onRefreshAll={refreshAll}
              onToast={pushToast}
            />
          ) : hasNoProjects ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-500">
                <FolderPlus className="h-6 w-6" />
              </div>
              <div className="text-sm font-semibold text-[var(--text-primary)]">
                工作台还没有任何研发项目
              </div>
              <p className="max-w-md text-xs text-[var(--text-secondary)]">
                {isAdmin
                  ? "点击下方按钮创建你的第一个研发项目，或前往「团队与工作流」添加团队成员、配置自定义工作流。"
                  : "请联系管理员先创建研发项目，再开始协作。"}
              </p>
              {isAdmin && (
                <button
                  onClick={() => setNewProjectOpen(true)}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <FolderPlus className="h-4 w-4" />
                  创建第一个项目
                </button>
              )}
            </div>
          ) : !workspace ? (
            <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
              正在加载项目数据...
            </div>
          ) : activeTab === "overview" ? (
            <OverviewView
              workspace={workspace}
              onSelectTask={setSelectedTaskId}
              onNavigateTab={(t) => setActiveTab(t)}
            />
          ) : activeTab === "hierarchy" ? (
            <HierarchyView
              workspace={workspace}
              currentUser={currentUser}
              users={activeUsers}
              onSelectTask={setSelectedTaskId}
              onRefresh={refreshAll}
              onToast={pushToast}
            />
          ) : activeTab === "kanban" ? (
            <KanbanView
              workspace={workspace}
              currentUser={currentUser}
              users={activeUsers}
              onSelectTask={setSelectedTaskId}
              onRefresh={refreshAll}
              onToast={pushToast}
            />
          ) : activeTab === "gantt" ? (
            <GanttView
              workspace={workspace}
              currentUser={currentUser}
              users={activeUsers}
              navTarget={ganttNavTarget}
              onSelectTask={setSelectedTaskId}
              onOpenWorkloadForMember={handleOpenWorkloadForMember}
              onRefresh={refreshAll}
              onToast={pushToast}
            />
          ) : activeTab === "workload" ? (
            <WorkloadView
              projectId={workspace.project.id}
              currentUser={currentUser}
              navTarget={workloadNavTarget}
              onOpenGanttForMember={handleOpenGanttForMember}
              onSelectTask={handleOpenTaskCrossProject}
              onRefreshProject={refreshAll}
              onToast={pushToast}
              refreshSignal={refreshSignal}
            />
          ) : activeTab === "blockers" ? (
            <BlockersView
              workspace={workspace}
              currentUser={currentUser}
              onSelectTask={setSelectedTaskId}
              onRefresh={refreshAll}
              onToast={pushToast}
            />
          ) : activeTab === "reports" ? (
            <TimeReportView
              projectId={workspace.project.id}
              projectKey={workspace.project.key}
              refreshSignal={refreshSignal}
              onOpenTask={handleOpenTaskCrossProject}
              onNotify={notifyMessage}
            />
          ) : activeTab === "git" ? (
            <GitIntegrationView
              workspace={workspace}
              currentUser={currentUser}
              refreshSignal={refreshSignal}
              onSelectTask={setSelectedTaskId}
              onToast={pushToast}
            />
          ) : null}
        </main>
      </div>

      {/* Right Slide-Over Task Detail Drawer (uses task's own project statuses/modules!) */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        currentUser={currentUser}
        users={activeUsers}
        refreshSignal={refreshSignal}
        onClose={() => setSelectedTaskId(null)}
        onSelectTask={setSelectedTaskId}
        onRefresh={refreshAll}
        onToast={pushToast}
      />

      {/* Global New Task Modal */}
      <Modal
        open={newTaskOpen}
        onClose={() => setNewTaskOpen(false)}
        title={`新建任务 · ${workspace?.project.name ?? ""}`}
      >
        <form onSubmit={handleCreateTask} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block text-[var(--text-secondary)]">任务标题</label>
            <input
              required
              autoFocus
              value={ntTitle}
              onChange={(e) => setNtTitle(e.target.value)}
              placeholder="例如：实现 Webhook 签名校验中间件"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-indigo-500"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">所属功能模块</label>
              <select
                value={ntModuleId}
                onChange={(e) => setNtModuleId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 outline-none"
              >
                <option value="">暂不归属模块</option>
                {workspace?.modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">负责人</label>
              <select
                value={ntAssigneeId}
                onChange={(e) => setNtAssigneeId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 outline-none"
              >
                <option value="">未指派</option>
                {activeUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}（{u.title}）
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">优先级</label>
              <select
                value={ntPriority}
                onChange={(e) => setNtPriority(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-2 outline-none"
              >
                <option value="URGENT">紧急</option>
                <option value="HIGH">高</option>
                <option value="MEDIUM">中</option>
                <option value="LOW">低</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">角色标签</label>
              <input
                value={ntRoleTag}
                onChange={(e) => setNtRoleTag(e.target.value)}
                placeholder="后端/前端/测试"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">
                预估工时 (h) <span className="text-rose-500">*</span>
              </label>
              <input
                required
                type="number"
                min="0.5"
                max="10000"
                step="0.5"
                value={ntHours}
                onChange={(e) => setNtHours(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 outline-none focus:border-indigo-500"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">开始日期</label>
              <input
                type="date"
                value={ntStart}
                onChange={(e) => setNtStart(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono-code outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">截止日期</label>
              <input
                type="date"
                value={ntDue}
                onChange={(e) => setNtDue(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono-code outline-none"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewTaskOpen(false)}
              className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-500"
            >
              创建任务
            </button>
          </div>
        </form>
      </Modal>

      {/* New Project Modal */}
      <Modal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        title="创建新研发项目"
      >
        <form onSubmit={handleCreateProject} className="space-y-3 text-xs">
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[var(--text-secondary)]">项目 Key</label>
              <input
                required
                value={npKey}
                onChange={(e) => setNpKey(e.target.value.toUpperCase())}
                placeholder="如 PAY"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-code uppercase outline-none"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-[var(--text-secondary)]">项目名称</label>
              <input
                required
                value={npName}
                onChange={(e) => setNpName(e.target.value)}
                placeholder="例如：支付结算引擎重构"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[var(--text-secondary)]">项目说明</label>
            <textarea
              rows={2}
              value={npDesc}
              onChange={(e) => setNpDesc(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none"
            />
          </div>
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 text-[var(--text-secondary)]">
              标识色：
              <input
                type="color"
                value={npColor}
                onChange={(e) => setNpColor(e.target.value)}
                className="h-7 w-10 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNewProjectOpen(false)}
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-500"
              >
                创建项目
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        workspace={workspace}
        projects={projects}
        activeProjectId={activeProjectId}
        canWrite={canWrite}
        isDark={mounted && theme === "dark"}
        onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
        onNavigateTab={setActiveTab}
        onSwitchProject={setActiveProjectId}
        onOpenTask={setSelectedTaskId}
        onOpenNewTask={openNewTaskModal}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
