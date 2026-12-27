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
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Users,
  Workflow,
} from "lucide-react";
import { LoginView } from "@/components/auth/LoginView";
import { SetupView } from "@/components/auth/SetupView";
import { CommandPalette } from "@/components/CommandPalette";
import { TaskDetailDrawer } from "@/components/drawer/TaskDetailDrawer";
import { OrbitLogoMark } from "@/components/domain";
import {
  Avatar,
  Button,
  Drawer,
  Field,
  hasOpenOverlay,
  IconButton,
  Input,
  Modal,
  ProgressBar,
  Select,
  Spinner,
  TabIndicator,
  Text,
  Textarea,
  ToastStack,
} from "@/design-system";
import { BlockersView } from "@/components/views/BlockersView";
import { DependencyGraphView } from "@/components/views/DependencyGraphView";
import { GanttNavTarget, GanttView } from "@/components/views/GanttView";
import { GitIntegrationView } from "@/components/views/GitIntegrationView";
import { HierarchyView } from "@/components/views/HierarchyView";
import { KanbanView } from "@/components/views/KanbanView";
import { McpCenterView } from "@/components/views/McpCenterView";
import { OverviewView } from "@/components/views/OverviewView";
import { ProfileView } from "@/components/views/ProfileView";
import { SettingsView } from "@/components/views/SettingsView";
import { TimeReportView } from "@/components/views/TimeReportView";
import { WorkloadNavTarget, WorkloadView } from "@/components/views/WorkloadView";
import {
  ApiClientError,
  authApi,
  projectsApi,
  subscribeRealtimeEvents,
  subscribeUnauthorized,
  systemApi,
  tasksApi,
  usersApi,
} from "@/client/api";
import { cn } from "@/shared/utils";
import {
  ActiveTab,
  Priority,
  ProjectSummary,
  ProjectWorkspaceData,
  SystemVersionPayload,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";

interface NavItemDef {
  id: ActiveTab;
  label: string;
  icon: React.ReactNode;
  badge?: number | string;
  badgeTone?: string;
}

class ViewErrorBoundary extends React.Component<
  { children: React.ReactNode; onReset?: () => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; onReset?: () => void }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "视图渲染发生意外异常",
    };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-modal border border-danger-border bg-danger-soft text-danger">
            <AlertOctagon className="h-5 w-5" />
          </div>
          <Text variant="body" className="font-semibold">
            当前视图渲染失败
          </Text>
          <Text variant="caption" tone="secondary" className="max-w-md">
            {this.state.message}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              this.setState({ hasError: false, message: "" });
              this.props.onReset?.();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>重新加载视图</span>
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface ToastTimerEntry {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
}

export function OrbitWorkspace() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const [authChecked, setAuthChecked] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [appVersion, setAppVersion] = useState<{ version: string; commitSha: string } | null>(null);
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserSummary | null>(null);
  const [demoUsers, setDemoUsers] = useState<
    {
      id: string;
      email: string;
      name: string;
      title: string;
      avatarColor: string;
      avatarUrl?: string | null;
      role: string;
    }[]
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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const workspaceReqSeq = useRef(0);
  const sseDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const refreshPendingRef = useRef(false);
  const toastTimersRef = useRef<Map<string, ToastTimerEntry>>(new Map());
  const currentUserRef = useRef<UserSummary | null>(currentUser);
  currentUserRef.current = currentUser;

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);

  // Quick new task modal fields
  const [ntTitle, setNtTitle] = useState("");
  const [ntModuleId, setNtModuleId] = useState("");
  const [ntAssigneeId, setNtAssigneeId] = useState("");
  const [ntPriority, setNtPriority] = useState<Priority>("MEDIUM");
  const [ntRoleTag, setNtRoleTag] = useState("");
  const [ntStart, setNtStart] = useState("");
  const [ntDue, setNtDue] = useState("");
  const [ntHours, setNtHours] = useState("8");

  // New project modal fields
  const [npKey, setNpKey] = useState("");
  const [npName, setNpName] = useState("");
  const [npDesc, setNpDesc] = useState("");
  const [npColor, setNpColor] = useState("#2563eb");

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.has("gitee_oauth") || params.has("gitee_error")) {
        setActiveTab("git");
      }
    }
  }, []);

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

  const clearToastTimer = useCallback((id: string) => {
    const entry = toastTimersRef.current.get(id);
    if (entry?.timer) clearTimeout(entry.timer);
    toastTimersRef.current.delete(id);
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearToastTimer(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    },
    [clearToastTimer]
  );

  const scheduleToastDismiss = useCallback(
    (id: string, durationMs: number) => {
      const existing = toastTimersRef.current.get(id);
      if (existing?.timer) clearTimeout(existing.timer);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
      toastTimersRef.current.set(id, {
        timer,
        remainingMs: durationMs,
        startedAt: Date.now(),
      });
    },
    []
  );

  const pauseToastTimer = useCallback((id: string) => {
    const entry = toastTimersRef.current.get(id);
    if (!entry || !entry.timer) return;
    clearTimeout(entry.timer);
    const elapsed = Date.now() - entry.startedAt;
    entry.timer = null;
    entry.remainingMs = Math.max(800, entry.remainingMs - elapsed);
  }, []);

  const resumeToastTimer = useCallback(
    (id: string) => {
      const entry = toastTimersRef.current.get(id);
      if (!entry || entry.timer !== null) return;
      scheduleToastDismiss(id, entry.remainingMs);
    },
    [scheduleToastDismiss]
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const entry of timers.values()) {
        if (entry.timer) clearTimeout(entry.timer);
      }
      timers.clear();
    };
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, "id">) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const durationMs = toast.actionLabel ? 9000 : 4500;
      setToasts((prev) => {
        if (prev.length >= 4) {
          for (const evicted of prev.slice(0, prev.length - 3)) {
            clearToastTimer(evicted.id);
          }
        }
        return [...prev.slice(-3), { ...toast, id }];
      });
      scheduleToastDismiss(id, durationMs);
    },
    [clearToastTimer, scheduleToastDismiss]
  );

  const notifyMessage = useCallback(
    (msg: string, variant?: ToastItem["variant"]) => {
      pushToast({ title: msg, variant });
    },
    [pushToast]
  );

  const resetWorkspaceState = useCallback(() => {
    workspaceReqSeq.current += 1;
    setCurrentUser(null);
    setWorkspace(null);
    setSelectedTaskId(null);
    setProjects([]);
    setUsers([]);
    setActiveProjectId(null);
    setProjectsLoaded(false);
    setActiveTab("overview");
    setGanttNavTarget(null);
    setWorkloadNavTarget(null);
    setProjectMenuOpen(false);
    setMobileNavOpen(false);
    setNewTaskOpen(false);
    setNewProjectOpen(false);
    setCommandPaletteOpen(false);
  }, []);

  const handleAuthFailure = useCallback(
    (err: unknown) => {
      if (err instanceof ApiClientError && err.status === 401) {
        if (currentUserRef.current) {
          resetWorkspaceState();
          pushToast({ title: "登录会话已失效，请重新登录", variant: "warning" });
        }
        return true;
      }
      return false;
    },
    [pushToast, resetWorkspaceState]
  );

  // Global 401 handler across all views and modals
  useEffect(() => {
    return subscribeUnauthorized(() => {
      if (!currentUserRef.current) return;
      resetWorkspaceState();
      pushToastRef.current({ title: "登录会话已失效，请重新登录", variant: "warning" });
    });
  }, [resetWorkspaceState]);

  const loadSession = useCallback(async () => {
    try {
      const res = await authApi.getSession();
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
        projectsApi.list(),
        usersApi.list({ includeDisabled: currentUser.role === "ADMIN" }),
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
      const ws = await projectsApi.getWorkspace(activeProjectId);
      if (seq === workspaceReqSeq.current) {
        setWorkspace(ws);
      }
    } catch (err) {
      if (seq === workspaceReqSeq.current && !handleAuthFailure(err)) {
        if (err instanceof ApiClientError && err.status === 404) {
          void loadProjectsAndUsers();
          return;
        }
        pushToast({
          title: err instanceof Error ? err.message : "加载项目工作区失败",
          variant: "error",
        });
      }
    }
  }, [currentUser, activeProjectId, handleAuthFailure, loadProjectsAndUsers, pushToast]);

  const handleProjectDeleted = useCallback(
    async (deletedProjectId: string): Promise<void> => {
      if (!currentUser) return;
      setSelectedTaskId(null);
      workspaceReqSeq.current += 1;
      try {
        const [projRes, userRes] = await Promise.all([
          projectsApi.list(),
          usersApi.list({ includeDisabled: currentUser.role === "ADMIN" }),
        ]);
        const remaining = projRes.projects.filter((p) => p.id !== deletedProjectId);
        const nextId = remaining[0]?.id ?? null;
        setProjects(remaining);
        setUsers(userRes.users);
        setActiveProjectId(nextId);
        if (!nextId) {
          setWorkspace(null);
          setActiveTab("overview");
        } else {
          const ws = await projectsApi.getWorkspace(nextId);
          setWorkspace(ws);
        }
        setRefreshSignal((s) => s + 1);
      } catch (err) {
        if (!handleAuthFailure(err)) {
          pushToast({
            title: err instanceof Error ? err.message : "刷新剩余项目列表失败",
            variant: "error",
          });
        }
      }
    },
    [currentUser, handleAuthFailure, pushToast]
  );

  const refreshAll = useCallback(async (): Promise<void> => {
    if (refreshInFlight.current) {
      refreshPendingRef.current = true;
      return refreshInFlight.current;
    }
    const job = (async () => {
      await Promise.all([loadProjectsAndUsers(), loadWorkspace()]);
      setRefreshSignal((s) => s + 1);
    })().finally(() => {
      refreshInFlight.current = null;
      if (refreshPendingRef.current && currentUserRef.current) {
        refreshPendingRef.current = false;
        void refreshAllRef.current();
      }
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
  const assignableUsers = useMemo(
    () => activeUsers.filter((u) => u.role !== "VIEWER"),
    [activeUsers]
  );

  const syncAdminUpdateStatus = useCallback(async () => {
    if (currentUserRef.current?.role !== "ADMIN") return;
    try {
      const info = await systemApi.getVersion({ skipUnauthorizedHook: true });
      setAppVersion({ version: info.current.version, commitSha: info.current.commitSha });
      setAvailableUpdateVersion(
        info.release.status === "update_available" ? info.release.latestVersion : null
      );
    } catch {
      // silent background check for sidebar indicator
    }
  }, []);

  const handleSystemVersionChange = useCallback((info: SystemVersionPayload) => {
    setAppVersion({ version: info.current.version, commitSha: info.current.commitSha });
    setAvailableUpdateVersion(
      info.release.status === "update_available" ? info.release.latestVersion : null
    );
  }, []);

  // Sync admin release update indicator on login and periodically as a lightweight fallback
  const currentUserRole = currentUser?.role;
  useEffect(() => {
    if (currentUserRole !== "ADMIN") {
      setAvailableUpdateVersion(null);
      return;
    }
    void syncAdminUpdateStatus();
    const timer = setInterval(() => {
      void syncAdminUpdateStatus();
    }, 30 * 60_000);
    return () => clearInterval(timer);
  }, [currentUserRole, syncAdminUpdateStatus]);

  // Stable SSE connection per logged-in user
  const userId = currentUser?.id;
  useEffect(() => {
    if (!userId) return;
    let disposed = false;

    const unsubscribe = subscribeRealtimeEvents({
      onConnected: ({ reconnected }) => {
        if (disposed) return;
        setSseConnected(true);
        if (reconnected) {
          void refreshAllRef.current();
          void syncAdminUpdateStatus();
        }
      },
      onRevoked: () => {
        if (disposed) return;
        resetWorkspaceState();
        pushToastRef.current({
          title: "当前账号会话已被吊销，请重新登录",
          variant: "warning",
        });
      },
      onUpdate: (data) => {
        if (disposed) return;
        if (data.type === "SYSTEM_UPDATE_AVAILABLE") {
          void syncAdminUpdateStatus();
          pushToastRef.current({
            title: data.summary || "发现 Orbit 新版本可升级",
            description: "前往「团队与工作流 → 系统版本与安全升级」可一键安全升级。",
            variant: "success",
            actionLabel: "前往升级",
            onAction: () => setActiveTab("settings"),
          });
          return;
        }
        if (data.actorType === "AGENT") {
          pushToastRef.current({
            title: `MCP Agent 实时更新（${data.actorName ?? "Agent"}）`,
            description: data.summary,
            variant: "default",
          });
        }
        if (sseDebounceTimer.current) clearTimeout(sseDebounceTimer.current);
        sseDebounceTimer.current = setTimeout(() => {
          if (!disposed) {
            void refreshAllRef.current();
          }
        }, 220);
      },
      onError: () => {
        if (!disposed) setSseConnected(false);
      },
    });

    return () => {
      disposed = true;
      if (sseDebounceTimer.current) clearTimeout(sseDebounceTimer.current);
      unsubscribe();
      setSseConnected(false);
    };
  }, [userId, resetWorkspaceState, syncAdminUpdateStatus]);

  async function handleLogout() {
    try {
      await authApi.logout();
    } catch {
      // Always clear local session state even if network logout fails
    } finally {
      resetWorkspaceState();
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace || !currentUser || creatingTask) return;
    const parsedHours = Number(ntHours);
    if (!Number.isFinite(parsedHours) || parsedHours <= 0) {
      pushToast({ title: "预估工时为必填项，且必须大于 0", variant: "error" });
      return;
    }
    setCreatingTask(true);
    try {
      const effectiveAssigneeId =
        currentUser.role === "ADMIN" ? ntAssigneeId || null : currentUser.id;
      await tasksApi.create({
        projectId: workspace.project.id,
        moduleId: ntModuleId || null,
        assigneeId: effectiveAssigneeId,
        title: ntTitle,
        priority: ntPriority,
        roleTag: ntRoleTag || null,
        startDate: ntStart || null,
        dueDate: ntDue || null,
        estimatedHours: parsedHours,
      });
      setNtTitle("");
      setNtRoleTag("");
      setNtAssigneeId(currentUser.role === "ADMIN" ? "" : currentUser.id);
      setNtPriority("MEDIUM");
      setNtStart("");
      setNtDue("");
      setNtHours("8");
      setNewTaskOpen(false);
      pushToast({ title: "新任务已创建", variant: "success" });
      await refreshAll();
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "创建失败", variant: "error" });
    } finally {
      setCreatingTask(false);
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (creatingProject) return;
    setCreatingProject(true);
    try {
      const res = await projectsApi.create({
        key: npKey,
        name: npName,
        description: npDesc,
        color: npColor,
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
    } finally {
      setCreatingProject(false);
    }
  }

  const openNewTaskModal = useCallback(() => {
    if (!workspace || !currentUser) return;
    setNtModuleId(workspace.modules[0]?.id ?? "");
    setNtAssigneeId(currentUser.role === "ADMIN" ? "" : currentUser.id);
    setNtHours("8");
    setNewTaskOpen(true);
  }, [workspace, currentUser]);

  const handleCloseCommandPalette = useCallback(() => {
    setCommandPaletteOpen(false);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  }, [resolvedTheme, setTheme]);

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
        activeTab !== "graph" &&
        !hasOpenOverlay() &&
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
    activeTab,
    currentUser,
    newProjectOpen,
    newTaskOpen,
    openNewTaskModal,
    selectedTaskId,
    workspace,
  ]);

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-canvas text-caption text-fg-muted">
        <div className="flex items-center gap-2.5">
          <OrbitLogoMark size="sm" />
          <Spinner size="xs" />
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
        { id: "overview", label: "项目总览", icon: <LayoutDashboard className="h-4 w-4" /> },
        { id: "hierarchy", label: "WBS 层级拆解", icon: <ListTree className="h-4 w-4" /> },
        { id: "kanban", label: "执行看板", icon: <Kanban className="h-4 w-4" /> },
        { id: "gantt", label: "甘特排期", icon: <CalendarRange className="h-4 w-4" /> },
        { id: "graph", label: "关联画布", icon: <Workflow className="h-4 w-4" /> },
      ],
    },
    {
      label: "人力与洞察",
      items: [
        { id: "workload", label: "人员负载矩阵", icon: <Users className="h-4 w-4" /> },
        {
          id: "blockers",
          label: "风险与阻塞",
          icon: <AlertOctagon className="h-4 w-4" />,
          badge: riskBadgeCount > 0 ? riskBadgeCount : undefined,
          badgeTone: "bg-danger-soft text-danger",
        },
        { id: "reports", label: "工时复盘报表", icon: <BarChart3 className="h-4 w-4" /> },
      ],
    },
    {
      label: "集成与配置",
      items: [
        { id: "git", label: "代码仓联动", icon: <GitPullRequest className="h-4 w-4" /> },
        {
          id: "mcp",
          label: "AI 插件中心",
          icon: <Bot className="h-4 w-4" />,
        },
        {
          id: "settings",
          label: "团队与工作流",
          icon: <Settings className="h-4 w-4" />,
          badge: isAdmin && availableUpdateVersion ? `v${availableUpdateVersion}` : undefined,
          badgeTone: "bg-accent-soft text-accent",
        },
      ],
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const hasNoProjects = projectsLoaded && projects.length === 0;

  const renderSidebarContent = (isMobileDrawer: boolean) => (
    <>
      {/* Brand + Theme Toggle */}
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2.5">
          <OrbitLogoMark size="sm" />
          <Text as="span" variant="body" className="font-semibold tracking-tight">
            Orbit
          </Text>
          {appVersion &&
            (isAdmin && availableUpdateVersion ? (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("settings");
                  if (isMobileDrawer) setMobileNavOpen(false);
                }}
                title={`当前 v${appVersion.version}，发现新版本 v${availableUpdateVersion}，点击前往升级`}
                className="inline-flex items-center gap-1 rounded-pill bg-accent-soft px-2 py-0.5 font-mono-code text-micro font-medium text-accent transition-colors hover:bg-accent/15"
              >
                <span className="h-1.5 w-1.5 rounded-pill bg-accent" />
                <span>v{appVersion.version}</span>
              </button>
            ) : (
              <Text
                as="span"
                variant="micro"
                tone="muted"
                title={`Orbit v${appVersion.version} (${appVersion.commitSha})`}
                className="font-mono-code"
              >
                v{appVersion.version}
              </Text>
            ))}
        </div>

        <IconButton
          size="sm"
          onClick={handleToggleTheme}
          title={mounted && resolvedTheme === "dark" ? "切换为浅色外观" : "切换为深色外观"}
        >
          {mounted && resolvedTheme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </IconButton>
      </div>

      {/* Compact Project Switcher Dropdown */}
      <div ref={isMobileDrawer ? undefined : projectMenuRef} className="relative px-3 pb-3">
        <button
          type="button"
          onClick={() => setProjectMenuOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 rounded-control border border-hairline bg-surface px-3 py-2.5 text-left shadow-ds-xs transition-colors duration-[var(--duration-fast)] hover:border-strong"
        >
          {activeProject ? (
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                style={{ backgroundColor: activeProject.color }}
              />
              <div className="min-w-0">
                <Text variant="label" className="truncate">
                  {activeProject.name}
                </Text>
                <div className="flex items-center gap-1.5 font-mono-code text-micro tabular-nums text-fg-muted">
                  <span>{activeProject.key}</span>
                  <span>·</span>
                  <span>{activeProject.progress.percent}%</span>
                </div>
              </div>
            </div>
          ) : (
            <Text as="span" variant="caption" tone="muted">
              {hasNoProjects ? "暂无研发项目" : "加载项目中..."}
            </Text>
          )}
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        </button>

        {projectMenuOpen && (
          <div className="absolute left-2.5 right-2.5 top-[calc(100%-2px)] z-dropdown rounded-card bg-elevated p-1.5 shadow-ds-popover">
            <div className="px-2 py-1 text-micro font-semibold uppercase tracking-wider text-fg-muted">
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
                      if (isMobileDrawer) setMobileNavOpen(false);
                    }}
                    className={cn(
                      "w-full rounded-control px-2 py-2 text-left transition-colors duration-[var(--duration-fast)]",
                      active ? "bg-hover text-fg" : "text-fg-secondary hover:bg-subtle"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-[2px]"
                          style={{ backgroundColor: p.color }}
                        />
                        <Text as="span" variant="label" className="truncate">
                          {p.name}
                        </Text>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <Text as="span" variant="micro" tone="muted" className="font-mono-code tabular-nums">
                          {p.progress.percent}%
                        </Text>
                        {active && <Check className="h-3.5 w-3.5 text-accent" />}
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
                <div className="px-2 py-3 text-center text-caption text-fg-muted">
                  尚未创建项目
                </div>
              )}
            </div>
            {isAdmin && (
              <div className="mt-1 space-y-0.5 border-t border-hairline pt-1">
                {activeProject && (
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      if (isMobileDrawer) setMobileNavOpen(false);
                      setActiveTab("settings");
                    }}
                    className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-caption font-medium text-fg-secondary transition-colors duration-[var(--duration-fast)] hover:bg-hover hover:text-fg"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    <span>当前项目设置与删除</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setProjectMenuOpen(false);
                    if (isMobileDrawer) setMobileNavOpen(false);
                    setNewProjectOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-caption font-medium text-fg-secondary transition-colors duration-[var(--duration-fast)] hover:bg-hover hover:text-fg"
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
      <nav aria-label="主导航" className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {navGroups.map((group) => (
          <div key={group.label}>
            <div className="mb-1.5 px-2.5 text-caption font-medium text-fg-muted">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      if (isMobileDrawer) setMobileNavOpen(false);
                    }}
                    className={cn(
                      "group relative flex w-full items-center justify-between rounded-control px-2.5 py-2 text-label transition-colors duration-[var(--duration-fast)]",
                      active
                        ? "font-medium text-fg"
                        : "text-fg-secondary hover:bg-hover/70 hover:text-fg"
                    )}
                  >
                    {active && !isMobileDrawer && (
                      <TabIndicator
                        layoutId="orbit-sidebar-nav-indicator"
                        className="absolute inset-0 rounded-control bg-surface shadow-ds-xs dark:bg-hover dark:shadow-none"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2.5">
                      <span
                        className={cn(
                          "transition-colors duration-[var(--duration-fast)]",
                          active ? "text-accent" : "text-fg-muted group-hover:text-fg-secondary"
                        )}
                      >
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={cn(
                          "relative z-10 rounded-pill px-2 py-0.5 font-mono-code text-micro font-semibold leading-none tabular-nums",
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

      {/* Compact User Footer — click avatar/name to open ProfileView */}
      <div className="border-t border-hairline px-2.5 py-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab("profile");
              if (isMobileDrawer) setMobileNavOpen(false);
            }}
            title="打开个人主页（自定义头像、名称与修改密码）"
            aria-current={activeTab === "profile" ? "page" : undefined}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2.5 rounded-control px-1.5 py-1 text-left transition-colors duration-[var(--duration-fast)]",
              activeTab === "profile"
                ? "bg-surface text-fg shadow-ds-xs"
                : "hover:bg-hover/70"
            )}
          >
            <div className="relative shrink-0">
              <Avatar
                name={currentUser.name}
                color={currentUser.avatarColor}
                src={currentUser.avatarUrl}
                size="sm"
              />
              <span
                role="status"
                aria-label={sseConnected ? "实时协同已连接" : "正在重连实时推送"}
                title={sseConnected ? "SSE 实时协同已连接" : "正在重连实时推送..."}
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-pill ring-2 ring-sidebar",
                  sseConnected ? "bg-success-solid" : "bg-warning-solid"
                )}
              />
            </div>
            <div className="min-w-0 flex-1">
              <Text variant="label" className="truncate font-medium">
                {currentUser.name}
              </Text>
              <Text variant="micro" tone="muted" className="truncate">
                {currentUser.title}
              </Text>
            </div>
          </button>
          <IconButton
            size="sm"
            onClick={handleLogout}
            title="切换账号 / 退出登录"
          >
            <LogOut className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-fg">
      {/* Left Navigation Sidebar (Desktop) */}
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-hairline bg-sidebar md:flex">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Navigation Drawer */}
      <Drawer
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        side="left"
        widthClass="w-[272px]"
        ariaLabel="主导航菜单"
        className="bg-sidebar"
      >
        {renderSidebarContent(true)}
      </Drawer>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Slim Top Header */}
        <header className="relative z-dropdown isolate flex h-14 shrink-0 items-center justify-between border-b border-hairline bg-canvas/85 px-5 backdrop-blur-md md:px-7">
          <div className="flex min-w-0 items-center gap-2 text-label">
            <IconButton
              size="sm"
              onClick={() => setMobileNavOpen(true)}
              title="打开导航菜单"
              aria-label="打开导航菜单"
              className="md:hidden"
            >
              <Menu className="h-4 w-4" />
            </IconButton>
            {activeTab === "profile" ? (
              <Text as="span" variant="body" className="font-semibold">
                个人主页
              </Text>
            ) : workspace ? (
              <>
                <span
                  className="h-2 w-2 shrink-0 rounded-[3px]"
                  style={{ backgroundColor: workspace.project.color }}
                />
                <Text as="span" variant="mono" tone="muted" className="font-medium">
                  {workspace.project.key}
                </Text>
                <span className="text-strong">/</span>
                <Text as="span" variant="body" className="truncate font-semibold">
                  {allNavItems.find((n) => n.id === activeTab)?.label}
                </Text>
              </>
            ) : (
              <Text as="span" variant="body" className="font-semibold">
                {allNavItems.find((n) => n.id === activeTab)?.label}
              </Text>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              variant="subtle"
              size="sm"
              onClick={() => setCommandPaletteOpen(true)}
              title="打开全局命令面板 (Ctrl+K)"
              className="gap-2.5 px-3 text-fg-muted hover:not-disabled:text-fg"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">搜索任务或指令</span>
              <kbd className="rounded bg-surface px-1.5 py-0.5 font-mono-code text-micro leading-none text-fg-muted shadow-ds-xs">
                ⌘K
              </kbd>
            </Button>

            {canWrite && workspace && (
              <Button
                variant="accent"
                size="sm"
                onClick={openNewTaskModal}
                title="新建任务 (快捷键 C)"
              >
                <Plus className="h-4 w-4" />
                <span>新建任务</span>
              </Button>
            )}
          </div>
        </header>

        {/* Active View Canvas */}
        <main ref={mainScrollRef} className="min-h-0 flex-1 overflow-auto">
          <ViewErrorBoundary
            key={`${activeTab}-${workspace?.project.id ?? "none"}`}
            onReset={() => void refreshAll()}
          >
            {activeTab === "profile" ? (
              <ProfileView
                currentUser={currentUser}
                onProfileUpdated={(updatedUser) => {
                  setCurrentUser(updatedUser);
                  setUsers((prev) =>
                    prev.map((u) => (u.id === updatedUser.id ? { ...u, ...updatedUser } : u))
                  );
                  void refreshAll();
                }}
                onNavigateTab={setActiveTab}
                onLogout={handleLogout}
                onToast={pushToast}
              />
            ) : activeTab === "mcp" ? (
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
                onProjectDeleted={handleProjectDeleted}
                onToast={pushToast}
                onSystemVersionChange={handleSystemVersionChange}
              />
            ) : hasNoProjects ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-modal border border-hairline bg-surface text-fg-secondary shadow-ds-xs">
                  <FolderPlus className="h-5 w-5" />
                </div>
                <Text variant="body" className="font-semibold">
                  工作台还没有任何研发项目
                </Text>
                <Text variant="caption" tone="secondary" className="max-w-md">
                  {isAdmin
                    ? "点击下方按钮创建你的第一个研发项目，或前往「团队与工作流」添加团队成员、配置自定义工作流。"
                    : "请联系管理员先创建研发项目，再开始协作。"}
                </Text>
                {isAdmin && (
                  <Button variant="primary" size="md" onClick={() => setNewProjectOpen(true)} className="mt-1">
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>创建第一个项目</span>
                  </Button>
                )}
              </div>
            ) : !workspace ? (
              <div className="flex h-full items-center justify-center gap-2 text-caption text-fg-muted">
                <Spinner size="sm" />
                <span>正在加载项目数据...</span>
              </div>
            ) : activeTab === "overview" ? (
              <OverviewView
                key={workspace.project.id}
                workspace={workspace}
                onSelectTask={setSelectedTaskId}
                onNavigateTab={(t) => setActiveTab(t)}
              />
            ) : activeTab === "hierarchy" ? (
              <HierarchyView
                key={workspace.project.id}
                workspace={workspace}
                currentUser={currentUser}
                users={activeUsers}
                onSelectTask={setSelectedTaskId}
                onRefresh={refreshAll}
                onToast={pushToast}
              />
            ) : activeTab === "kanban" ? (
              <KanbanView
                key={workspace.project.id}
                workspace={workspace}
                currentUser={currentUser}
                users={activeUsers}
                onSelectTask={setSelectedTaskId}
                onRefresh={refreshAll}
                onToast={pushToast}
              />
            ) : activeTab === "gantt" ? (
              <GanttView
                key={workspace.project.id}
                workspace={workspace}
                currentUser={currentUser}
                users={activeUsers}
                navTarget={ganttNavTarget}
                onSelectTask={setSelectedTaskId}
                onOpenWorkloadForMember={handleOpenWorkloadForMember}
                onRefresh={refreshAll}
                onToast={pushToast}
              />
            ) : activeTab === "graph" ? (
              <DependencyGraphView
                key={workspace.project.id}
                workspace={workspace}
                currentUser={currentUser}
                users={assignableUsers}
                onSelectTask={setSelectedTaskId}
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
                key={workspace.project.id}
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
                key={workspace.project.id}
                workspace={workspace}
                currentUser={currentUser}
                refreshSignal={refreshSignal}
                onSelectTask={setSelectedTaskId}
                onRefresh={refreshAll}
                onToast={pushToast}
              />
            ) : null}
          </ViewErrorBoundary>
        </main>
      </div>

      {/* Right Slide-Over Task Detail Drawer */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        currentUser={currentUser}
        users={activeUsers}
        refreshSignal={refreshSignal}
        disableEscape={commandPaletteOpen}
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
        <form onSubmit={handleCreateTask} className="space-y-3.5">
          <Field label="任务标题" required>
            <Input
              required
              autoFocus
              value={ntTitle}
              onChange={(e) => setNtTitle(e.target.value)}
              placeholder="例如：实现 Webhook 签名校验中间件"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="所属功能模块">
              <Select value={ntModuleId} onChange={(e) => setNtModuleId(e.target.value)}>
                <option value="">暂不归属模块</option>
                {workspace?.modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={isAdmin ? "负责人" : "负责人（默认指派本人）"}>
              <Select
                disabled={!isAdmin}
                value={isAdmin ? ntAssigneeId : currentUser.id}
                onChange={(e) => setNtAssigneeId(e.target.value)}
              >
                {isAdmin && <option value="">未指派</option>}
                {assignableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}（{u.title}）
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="优先级">
              <Select
                value={ntPriority}
                onChange={(e) => setNtPriority(e.target.value as Priority)}
              >
                <option value="URGENT">紧急</option>
                <option value="HIGH">高</option>
                <option value="MEDIUM">中</option>
                <option value="LOW">低</option>
              </Select>
            </Field>
            <Field label="角色标签">
              <Input
                value={ntRoleTag}
                onChange={(e) => setNtRoleTag(e.target.value)}
                placeholder="后端/前端/测试"
              />
            </Field>
            <Field label="预估工时 (h)" required>
              <Input
                required
                type="number"
                min="0.5"
                max="10000"
                step="0.5"
                value={ntHours}
                onChange={(e) => setNtHours(e.target.value)}
                className="font-mono-code"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="开始日期">
              <Input
                type="date"
                value={ntStart}
                onChange={(e) => setNtStart(e.target.value)}
                className="font-mono-code"
              />
            </Field>
            <Field label="截止日期">
              <Input
                type="date"
                value={ntDue}
                onChange={(e) => setNtDue(e.target.value)}
                className="font-mono-code"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button variant="secondary" disabled={creatingTask} onClick={() => setNewTaskOpen(false)}>
              取消
            </Button>
            <Button type="submit" variant="primary" loading={creatingTask}>
              {creatingTask ? "创建中..." : "创建任务"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Project Modal */}
      <Modal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        title="创建新研发项目"
      >
        <form onSubmit={handleCreateProject} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="项目 Key" required>
              <Input
                required
                value={npKey}
                onChange={(e) => setNpKey(e.target.value.toUpperCase())}
                placeholder="如 PAY"
                className="font-mono-code uppercase"
              />
            </Field>
            <Field label="项目名称" required className="col-span-2">
              <Input
                required
                value={npName}
                onChange={(e) => setNpName(e.target.value)}
                placeholder="例如：支付结算引擎重构"
              />
            </Field>
          </div>
          <Field label="项目说明">
            <Textarea
              rows={2}
              value={npDesc}
              onChange={(e) => setNpDesc(e.target.value)}
            />
          </Field>
          <div className="flex items-center justify-between border-t border-hairline pt-3.5">
            <label className="flex items-center gap-2 text-caption text-fg-secondary">
              <span>标识色</span>
              <input
                type="color"
                value={npColor}
                onChange={(e) => setNpColor(e.target.value)}
                className="h-7 w-9 cursor-pointer rounded-md border border-strong bg-surface p-0.5"
              />
            </label>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={creatingProject} onClick={() => setNewProjectOpen(false)}>
                取消
              </Button>
              <Button type="submit" variant="primary" loading={creatingProject}>
                {creatingProject ? "创建中..." : "创建项目"}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={handleCloseCommandPalette}
        workspace={workspace}
        projects={projects}
        activeProjectId={activeProjectId}
        canWrite={canWrite}
        isDark={mounted && resolvedTheme === "dark"}
        onToggleTheme={handleToggleTheme}
        onNavigateTab={setActiveTab}
        onSwitchProject={setActiveProjectId}
        onOpenTask={setSelectedTaskId}
        onOpenNewTask={openNewTaskModal}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        onPause={pauseToastTimer}
        onResume={resumeToastTimer}
      />
    </div>
  );
}
