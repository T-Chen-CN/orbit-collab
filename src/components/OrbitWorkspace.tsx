"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import {
  AlertOctagon,
  BarChart3,
  Bot,
  CalendarRange,
  Check,
  ChevronsUpDown,
  FolderPlus,
  GitPullRequest,
  Kanban,
  LayoutDashboard,
  ListTree,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Users,
} from "lucide-react";
import { LoginView } from "@/components/auth/LoginView";
import { SetupView } from "@/components/auth/SetupView";
import { CommandPalette } from "@/components/CommandPalette";
import { TaskDetailDrawer } from "@/components/drawer/TaskDetailDrawer";
import {
  Avatar,
  Modal,
  OrbitLogoMark,
  ProgressBar,
  ToastStack,
} from "@/components/ui/primitives";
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

interface NavItemDef {
  id: ActiveTab;
  label: string;
  icon: React.ReactNode;
  badge?: number | string;
  badgeTone?: string;
}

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
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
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
  const [npColor, setNpColor] = useState("#2563eb");

  useEffect(() => setMounted(true), []);

  // Close project switcher popover on outside click / Escape
  useEffect(() => {
    if (!projectMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) {
        setProjectMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProjectMenuOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [projectMenuOpen]);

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

  const activeUsers = useMemo(() => users.filter((u) => !u.isDisabled), [users]);

  // Stable SSE connection per logged-in user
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
        <div className="flex items-center gap-2.5">
          <OrbitLogoMark size="sm" />
          <span>正在初始化 Orbit 工作台...</span>
        </div>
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

  const navGroups: { label: string; items: NavItemDef[] }[] = [
    {
      label: "规划与执行",
      items: [
        { id: "overview", label: "项目总览", icon: <LayoutDashboard className="h-[15px] w-[15px]" /> },
        { id: "hierarchy", label: "WBS 层级拆解", icon: <ListTree className="h-[15px] w-[15px]" /> },
        { id: "kanban", label: "执行看板", icon: <Kanban className="h-[15px] w-[15px]" /> },
        { id: "gantt", label: "甘特排期", icon: <CalendarRange className="h-[15px] w-[15px]" /> },
      ],
    },
    {
      label: "人力与洞察",
      items: [
        { id: "workload", label: "人员负载矩阵", icon: <Users className="h-[15px] w-[15px]" /> },
        {
          id: "blockers",
          label: "风险与阻塞",
          icon: <AlertOctagon className="h-[15px] w-[15px]" />,
          badge: riskBadgeCount > 0 ? riskBadgeCount : undefined,
          badgeTone:
            "bg-rose-500/12 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400",
        },
        { id: "reports", label: "工时复盘报表", icon: <BarChart3 className="h-[15px] w-[15px]" /> },
      ],
    },
    {
      label: "集成与配置",
      items: [
        { id: "git", label: "Git 代码联动", icon: <GitPullRequest className="h-[15px] w-[15px]" /> },
        {
          id: "mcp",
          label: "开放 MCP 中心",
          icon: <Bot className="h-[15px] w-[15px]" />,
          badge: "MCP",
          badgeTone: "bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-hairline)]",
        },
        { id: "settings", label: "团队与工作流", icon: <Settings className="h-[15px] w-[15px]" /> },
      ],
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const hasNoProjects = projectsLoaded && projects.length === 0;

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Navigation Sidebar */}
      <aside className="flex w-[236px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        {/* Brand + Theme Toggle */}
        <div className="flex h-12 shrink-0 items-center justify-between px-3.5">
          <div className="flex items-center gap-2">
            <OrbitLogoMark size="sm" />
            <span className="text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
              Orbit
            </span>
            {appVersion && (
              <span
                title={`Orbit v${appVersion.version} (${appVersion.commitSha})`}
                className="font-mono-code rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-muted)]"
              >
                v{appVersion.version}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title={mounted && theme === "dark" ? "切换为浅色外观" : "切换为深色外观"}
            className="rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {mounted && theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Compact Project Switcher Dropdown */}
        <div ref={projectMenuRef} className="relative px-2.5 pb-2">
          <button
            type="button"
            onClick={() => setProjectMenuOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left shadow-xs transition-colors hover:border-[var(--border-strong)]"
          >
            {activeProject ? (
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                  style={{ backgroundColor: activeProject.color }}
                />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {activeProject.name}
                  </div>
                  <div className="flex items-center gap-1.5 font-mono-code text-[10px] tabular-nums text-[var(--text-muted)]">
                    <span>{activeProject.key}</span>
                    <span>·</span>
                    <span>{activeProject.progress.percent}%</span>
                  </div>
                </div>
              </div>
            ) : (
              <span className="text-xs text-[var(--text-muted)]">
                {hasNoProjects ? "暂无研发项目" : "加载项目中..."}
              </span>
            )}
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          </button>

          {projectMenuOpen && (
            <div className="orbit-popover absolute left-2.5 right-2.5 top-[calc(100%-2px)] z-40 rounded-xl p-1.5">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                研发项目 ({projects.length})
              </div>
              <div className="max-h-60 space-y-0.5 overflow-y-auto">
                {projects.map((p) => {
                  const active = p.id === activeProjectId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setActiveProjectId(p.id);
                        setProjectMenuOpen(false);
                      }}
                      className={cn(
                        "w-full rounded-lg px-2 py-2 text-left transition-colors",
                        active
                          ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-[2px]"
                            style={{ backgroundColor: p.color }}
                          />
                          <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                            {p.name}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="font-mono-code text-[10px] tabular-nums text-[var(--text-muted)]">
                            {p.progress.percent}%
                          </span>
                          {active && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                        </span>
                      </div>
                      <ProgressBar
                        percent={p.progress.percent}
                        color="var(--accent)"
                        height="h-1"
                        className="mt-1.5"
                      />
                    </button>
                  );
                })}
                {hasNoProjects && (
                  <div className="px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
                    尚未创建项目
                  </div>
                )}
              </div>
              {isAdmin && (
                <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      setNewProjectOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>新建研发项目</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Grouped Navigation Links */}
        <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-2">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="mb-1 px-2 text-[10px] font-semibold tracking-wider text-[var(--text-muted)]">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={cn(
                        "group relative flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors",
                        active
                          ? "bg-[var(--bg-hover)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/60 hover:text-[var(--text-primary)]"
                      )}
                    >
                      {active && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[var(--accent)]" />
                      )}
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            "transition-colors",
                            active
                              ? "text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]"
                          )}
                        >
                          {item.icon}
                        </span>
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span
                          className={cn(
                            "rounded-md px-1.5 py-0.5 font-mono-code text-[10px] font-semibold leading-none tabular-nums",
                            item.badgeTone
                          )}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Compact User Footer with subtle SSE live dot */}
        <div className="border-t border-[var(--border-hairline)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative shrink-0">
                <Avatar name={currentUser.name} color={currentUser.avatarColor} size="sm" />
                <span
                  title={sseConnected ? "SSE 实时协同已连接" : "正在重连实时推送..."}
                  className={cn(
                    "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-sidebar)]",
                    sseConnected ? "bg-emerald-500" : "bg-amber-500"
                  )}
                />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                  {currentUser.name}
                </div>
                <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                  {currentUser.title}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="切换账号 / 退出登录"
              className="rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Slim Top Header */}
        <header className="relative z-30 isolate flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            {workspace ? (
              <>
                <span
                  className="h-2 w-2 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: workspace.project.color }}
                />
                <span className="font-mono-code font-medium text-[var(--text-muted)]">
                  {workspace.project.key}
                </span>
                <span className="text-[var(--border-strong)]">/</span>
                <span className="truncate font-semibold text-[var(--text-primary)]">
                  {allNavItems.find((n) => n.id === activeTab)?.label}
                </span>
              </>
            ) : (
              <span className="font-semibold text-[var(--text-primary)]">
                {allNavItems.find((n) => n.id === activeTab)?.label}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="打开全局命令面板 (Ctrl+K)"
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-muted)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">搜索任务或指令...</span>
              <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] leading-none text-[var(--text-muted)]">
                ⌘K
              </kbd>
            </button>

            {canWrite && workspace && (
              <button
                type="button"
                onClick={openNewTaskModal}
                title="新建任务 (快捷键 C)"
                className="orbit-btn-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建任务</span>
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
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-xs">
                <FolderPlus className="h-5 w-5" />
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
                  type="button"
                  onClick={() => setNewProjectOpen(true)}
                  className="orbit-btn-primary mt-1 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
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

      {/* Right Slide-Over Task Detail Drawer */}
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
        <form onSubmit={handleCreateTask} className="space-y-3.5 text-xs">
          <div>
            <label className="mb-1.5 block font-medium text-[var(--text-primary)]">任务标题</label>
            <input
              required
              autoFocus
              value={ntTitle}
              onChange={(e) => setNtTitle(e.target.value)}
              placeholder="例如：实现 Webhook 签名校验中间件"
              className="orbit-input h-9 w-full rounded-lg px-3 text-[13px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">所属功能模块</label>
              <select
                value={ntModuleId}
                onChange={(e) => setNtModuleId(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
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
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">负责人</label>
              <select
                value={ntAssigneeId}
                onChange={(e) => setNtAssigneeId(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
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
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">优先级</label>
              <select
                value={ntPriority}
                onChange={(e) => setNtPriority(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
              >
                <option value="URGENT">紧急</option>
                <option value="HIGH">高</option>
                <option value="MEDIUM">中</option>
                <option value="LOW">低</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">角色标签</label>
              <input
                value={ntRoleTag}
                onChange={(e) => setNtRoleTag(e.target.value)}
                placeholder="后端/前端/测试"
                className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">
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
                className="orbit-input h-9 w-full rounded-lg px-2.5 font-mono-code text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">开始日期</label>
              <input
                type="date"
                value={ntStart}
                onChange={(e) => setNtStart(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 font-mono-code text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">截止日期</label>
              <input
                type="date"
                value={ntDue}
                onChange={(e) => setNtDue(e.target.value)}
                className="orbit-input h-9 w-full rounded-lg px-2.5 font-mono-code text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
            <button
              type="button"
              onClick={() => setNewTaskOpen(false)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="orbit-btn-primary rounded-lg px-4 py-1.5 font-medium"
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
        <form onSubmit={handleCreateProject} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">项目 Key</label>
              <input
                required
                value={npKey}
                onChange={(e) => setNpKey(e.target.value.toUpperCase())}
                placeholder="如 PAY"
                className="orbit-input h-9 w-full rounded-lg px-3 font-mono-code uppercase"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">项目名称</label>
              <input
                required
                value={npName}
                onChange={(e) => setNpName(e.target.value)}
                placeholder="例如：支付结算引擎重构"
                className="orbit-input h-9 w-full rounded-lg px-3"
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block font-medium text-[var(--text-primary)]">项目说明</label>
            <textarea
              rows={2}
              value={npDesc}
              onChange={(e) => setNpDesc(e.target.value)}
              className="orbit-input w-full rounded-lg px-3 py-2"
            />
          </div>
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-3.5">
            <label className="flex items-center gap-2 text-[var(--text-secondary)]">
              <span>标识色</span>
              <input
                type="color"
                value={npColor}
                onChange={(e) => setNpColor(e.target.value)}
                className="h-7 w-9 cursor-pointer rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNewProjectOpen(false)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="orbit-btn-primary rounded-lg px-4 py-1.5 font-medium"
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
