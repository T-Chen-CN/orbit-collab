"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FolderCog,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FadeIn,
  Field,
  IconButton,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  Select,
  Spinner,
  Text,
  Textarea,
} from "@/design-system";
import { projectsApi, systemApi, usersApi } from "@/client/api";
import { cn } from "@/shared/utils";
import {
  ProjectWorkspaceData,
  SystemVersionPayload,
  ToastItem,
  UpdaterJobInfo,
  UpdaterStatusPayload,
  UserRole,
  UserSummary,
  WorkflowStatusItem,
} from "@/shared/types/orbit";

type StatusCategory = WorkflowStatusItem["category"];

function formatPollInterval(minutes: number, enabled: boolean): string {
  if (!enabled || minutes <= 0) return "后台巡检已关闭";
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? "每天自动巡检" : `每 ${days} 天自动巡检`;
  }
  if (minutes % 60 === 0) {
    return `每 ${minutes / 60} 小时自动巡检`;
  }
  return `每 ${minutes} 分钟自动巡检`;
}

function formatShortTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function computeJobProgress(job: UpdaterJobInfo): number {
  if (job.status === "succeeded") return 100;
  if (!job.steps.length) return job.status === "running" ? 10 : 0;
  let score = 0;
  for (const step of job.steps) {
    if (step.status === "done") score += 1;
    else if (step.status === "running") score += 0.45;
  }
  return Math.min(98, Math.round((score / job.steps.length) * 100));
}

export function SettingsView({
  workspace,
  currentUser,
  users,
  onRefreshAll,
  onProjectDeleted,
  onToast,
  onSystemVersionChange,
}: {
  workspace: ProjectWorkspaceData | null;
  currentUser: UserSummary;
  users: UserSummary[];
  onRefreshAll: () => Promise<void>;
  onProjectDeleted?: (deletedProjectId: string) => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
  onSystemVersionChange?: (info: SystemVersionPayload) => void;
}) {
  const isAdmin = currentUser.role === "ADMIN";

  // Project basic settings & anti-misdeletion state
  const [projName, setProjName] = useState(workspace?.project.name ?? "");
  const [projDesc, setProjDesc] = useState(workspace?.project.description ?? "");
  const [projColor, setProjColor] = useState(workspace?.project.color ?? "#6366f1");
  const [projStartDate, setProjStartDate] = useState(workspace?.project.startDate ?? "");
  const [projTargetDate, setProjTargetDate] = useState(workspace?.project.targetDate ?? "");
  const [projEdited, setProjEdited] = useState(false);
  const [savingProject, setSavingProject] = useState(false);
  const syncedProjectIdRef = useRef<string | null>(null);

  const [deleteProjectOpen, setDeleteProjectOpen] = useState(false);
  const [deleteAckChecked, setDeleteAckChecked] = useState(false);
  const [deleteConfirmPhrase, setDeleteConfirmPhrase] = useState("");
  const [pasteBlockedNotice, setPasteBlockedNotice] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);

  useEffect(() => {
    if (!workspace) {
      syncedProjectIdRef.current = null;
      setProjEdited(false);
      return;
    }
    const switchedProject = syncedProjectIdRef.current !== workspace.project.id;
    if (switchedProject || !projEdited) {
      syncedProjectIdRef.current = workspace.project.id;
      setProjName(workspace.project.name);
      setProjDesc(workspace.project.description ?? "");
      setProjColor(workspace.project.color || "#6366f1");
      setProjStartDate(workspace.project.startDate ?? "");
      setProjTargetDate(workspace.project.targetDate ?? "");
      if (switchedProject) {
        setProjEdited(false);
        setDeleteProjectOpen(false);
      }
    }
  }, [workspace, projEdited]);

  // Add member form state
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [role, setRole] = useState<UserRole>("MEMBER");
  const [password, setPassword] = useState("");
  const [capacity, setCapacity] = useState("8");
  const [addingMember, setAddingMember] = useState(false);

  // Controlled per-member capacity drafts so SSE updates stay synchronized
  // without clobbering the input currently being edited by the admin.
  const [capacityDrafts, setCapacityDrafts] = useState<Record<string, string>>({});
  const focusedCapacityUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    setCapacityDrafts((prev) => {
      const next: Record<string, string> = {};
      const focusedId = focusedCapacityUserIdRef.current;
      for (const u of users) {
        if (focusedId && u.id === focusedId && prev[u.id] !== undefined) {
          next[u.id] = prev[u.id];
        } else {
          next[u.id] = String(u.dailyCapacityHours);
        }
      }
      return next;
    });
  }, [users]);

  // Admin reset password modal & delete user modal
  const [resetTarget, setResetTarget] = useState<UserSummary | null>(null);
  const [resetNewPwd, setResetNewPwd] = useState("");
  const [resettingPwd, setResettingPwd] = useState(false);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserSummary | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);

  // Workflow status management state
  const [stName, setStName] = useState("");
  const [stCat, setStCat] = useState<StatusCategory>("IN_PROGRESS");
  const [stColor, setStColor] = useState("#6366f1");
  const [addingStatus, setAddingStatus] = useState(false);
  const [editingStatus, setEditingStatus] = useState<{
    id: string;
    name: string;
    category: StatusCategory;
    color: string;
  } | null>(null);
  const [savingStatusEdit, setSavingStatusEdit] = useState(false);
  const [reorderingStatus, setReorderingStatus] = useState(false);
  const [deleteStatusTarget, setDeleteStatusTarget] = useState<WorkflowStatusItem | null>(null);
  const [deletingStatus, setDeletingStatus] = useState(false);

  // Admin system version, polling & one-click upgrade state
  const [versionInfo, setVersionInfo] = useState<SystemVersionPayload | null>(null);
  const [versionError, setVersionError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [confirmUpgradeOpen, setConfirmUpgradeOpen] = useState(false);
  const [confirmRollbackOpen, setConfirmRollbackOpen] = useState(false);
  const [startingUpgrade, setStartingUpgrade] = useState(false);
  const [startingRollback, setStartingRollback] = useState(false);
  const [upgradeJob, setUpgradeJob] = useState<UpdaterJobInfo | null>(null);
  const [pollingJob, setPollingJob] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectElapsedSec, setReconnectElapsedSec] = useState(0);
  const [reconnectTimedOut, setReconnectTimedOut] = useState(false);
  const [needsPageReload, setNeedsPageReload] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const versionAbortRef = useRef<AbortController | null>(null);
  const versionSeqRef = useRef(0);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const reconnectStartRef = useRef<number | null>(null);
  const onToastRef = useRef(onToast);
  const onSystemVersionChangeRef = useRef(onSystemVersionChange);
  useEffect(() => {
    onToastRef.current = onToast;
    onSystemVersionChangeRef.current = onSystemVersionChange;
  }, [onToast, onSystemVersionChange]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadSystemVersion = useCallback(
    async (forceRefresh = false) => {
      if (!isAdmin) return;
      versionAbortRef.current?.abort();
      const controller = new AbortController();
      versionAbortRef.current = controller;
      const seq = ++versionSeqRef.current;

      setCheckingUpdate(true);
      setVersionError(null);
      try {
        const res = await systemApi.getVersion({
          forceRefresh,
          signal: controller.signal,
        });
        if (seq !== versionSeqRef.current) return;
        setVersionInfo(res);
        setVersionError(null);
        onSystemVersionChangeRef.current?.(res);
        if (res.updater.job && res.updater.job.status !== "idle") {
          setUpgradeJob(res.updater.job);
          if (res.updater.job.status === "running") {
            setPollingJob(true);
          }
        }
        if (forceRefresh) {
          onToastRef.current({
            title: res.release.message,
            variant: res.release.status === "update_available" ? "success" : "default",
          });
        }
      } catch (err) {
        if (controller.signal.aborted || seq !== versionSeqRef.current) return;
        const msg = err instanceof Error ? err.message : "检查更新失败";
        setVersionError(msg);
        if (forceRefresh) {
          onToastRef.current({
            title: msg,
            variant: "error",
          });
        }
      } finally {
        if (seq === versionSeqRef.current) {
          setCheckingUpdate(false);
        }
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    if (isAdmin) {
      void loadSystemVersion(false);
    }
    return () => {
      versionAbortRef.current?.abort();
    };
  }, [isAdmin, loadSystemVersion]);

  // Auto-scroll upgrade log console as new lines arrive
  const jobLogCount = upgradeJob?.logs.length ?? 0;
  useEffect(() => {
    if (jobLogCount > 0 && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [jobLogCount]);

  // Resilient live progress polling during upgrade/rollback (survives orbit container restart)
  useEffect(() => {
    if (!isAdmin || !pollingJob) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const MAX_RECONNECT_MS = 150_000;

    const scheduleNext = (delayMs: number) => {
      if (disposed) return;
      timer = setTimeout(() => {
        void pollOnce();
      }, delayMs);
    };

    const applyUpdaterPayload = (status: UpdaterStatusPayload) => {
      reconnectStartRef.current = null;
      setReconnecting(false);
      setReconnectElapsedSec(0);
      setReconnectTimedOut(false);

      setVersionInfo((prev) => (prev ? { ...prev, updater: status } : prev));
      if (status.job) {
        setUpgradeJob(status.job);
      }

      const jobStatus = status.job?.status;
      if (jobStatus === "succeeded") {
        setPollingJob(false);
        setNeedsPageReload(true);
        void loadSystemVersion(false);
        onToastRef.current({
          title:
            status.job?.type === "rollback"
              ? `回滚完成：已恢复至 ${status.job?.targetVersion ?? "上一版本"}`
              : `升级成功！Orbit 已运行 v${status.job?.targetVersion ?? ""}`,
          description: "建议点击「立即刷新界面」加载新版前端资源。",
          variant: "success",
        });
        return;
      }

      if (jobStatus === "failed") {
        setPollingJob(false);
        void loadSystemVersion(false);
        onToastRef.current({
          title:
            status.job?.type === "rollback"
              ? "系统回滚失败"
              : status.job?.autoRolledBack
                ? "升级失败，已自动回滚至原版本"
                : "系统升级失败",
          description: status.job?.error ?? undefined,
          variant: "error",
        });
        return;
      }

      if (jobStatus === "idle") {
        setPollingJob(false);
        void loadSystemVersion(false);
        return;
      }

      scheduleNext(1800);
    };

    const pollOnce = async () => {
      if (disposed) return;
      try {
        const status = await systemApi.getUpgradeStatus({
          timeoutMs: 5_000,
          skipUnauthorizedHook: true,
        });
        if (disposed) return;

        // If updater became transiently unavailable during container cutover, keep waiting
        if (!status.available) {
          throw new Error(status.reason || "updater unavailable");
        }
        applyUpdaterPayload(status);
      } catch {
        if (disposed) return;
        const now = Date.now();
        if (reconnectStartRef.current === null) {
          reconnectStartRef.current = now;
        }
        const elapsed = now - reconnectStartRef.current;
        setReconnecting(true);
        setReconnectElapsedSec(Math.max(1, Math.round(elapsed / 1000)));
        if (elapsed >= MAX_RECONNECT_MS) {
          setReconnectTimedOut(true);
          setPollingJob(false);
          return;
        }
        scheduleNext(2000);
      }
    };

    scheduleNext(1200);

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [isAdmin, pollingJob, loadSystemVersion]);

  async function handleConfirmOneClickUpgrade() {
    const targetVersion = versionInfo?.release.latestVersion;
    if (!targetVersion) return;
    setStartingUpgrade(true);
    try {
      const res = await systemApi.triggerUpgrade(targetVersion);
      setConfirmUpgradeOpen(false);
      setNeedsPageReload(false);
      setReconnectTimedOut(false);
      setUpgradeJob(res.job);
      setPollingJob(true);
      onToast({
        title: `已开始一键升级至 v${targetVersion}`,
        description: "系统将自动拉取镜像、备份数据库并平滑切换容器。",
        variant: "default",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "启动一键升级失败",
        variant: "error",
      });
    } finally {
      setStartingUpgrade(false);
    }
  }

  async function handleConfirmOneClickRollback() {
    setStartingRollback(true);
    try {
      const res = await systemApi.triggerRollback();
      setConfirmRollbackOpen(false);
      setNeedsPageReload(false);
      setReconnectTimedOut(false);
      setUpgradeJob(res.job);
      setPollingJob(true);
      onToast({
        title: "已开始一键回滚至上一版本",
        description: "容器切换期间服务将短暂中断数秒。",
        variant: "warning",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "启动一键回滚失败",
        variant: "error",
      });
    } finally {
      setStartingRollback(false);
    }
  }

  async function copyUpgradeCommand(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      setCopiedCmd(key);
      copyTimerRef.current = setTimeout(() => {
        setCopiedCmd(null);
        copyTimerRef.current = null;
      }, 2000);
      onToast({ title: "升级命令已复制到剪贴板", variant: "success" });
    } catch {
      onToast({ title: "复制失败，请手动选中命令复制", variant: "error" });
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (addingMember) return;
    setAddingMember(true);
    try {
      await usersApi.create({
        email,
        name,
        title,
        role,
        password,
        dailyCapacityHours: Number(capacity) || 8,
      });
      setEmail("");
      setName("");
      setTitle("");
      setPassword("");
      setCapacity("8");
      onToast({ title: `已添加成员 ${name}`, variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "添加失败", variant: "error" });
    } finally {
      setAddingMember(false);
    }
  }

  async function handleUpdateMember(
    userId: string,
    patch: { role?: string; dailyCapacityHours?: number; disabled?: boolean }
  ) {
    try {
      await usersApi.update(userId, patch);
      onToast({
        title:
          patch.disabled === true
            ? "已停用账号并吊销其全部会话与令牌"
            : patch.disabled === false
              ? "已重新启用账号"
              : "已更新成员配置",
        variant: "success",
      });
      await onRefreshAll();
    } catch (err) {
      if (patch.dailyCapacityHours !== undefined) {
        const target = users.find((item) => item.id === userId);
        if (target) {
          setCapacityDrafts((prev) => ({
            ...prev,
            [userId]: String(target.dailyCapacityHours),
          }));
        }
      }
      onToast({ title: err instanceof Error ? err.message : "更新失败", variant: "error" });
    }
  }

  async function handleAdminResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget || resettingPwd) return;
    setResettingPwd(true);
    try {
      await usersApi.resetPassword(resetTarget.id, resetNewPwd);
      onToast({
        title: `已重置「${resetTarget.name}」的登录密码`,
        description: "该账号的既有登录会话已自动失效",
        variant: "success",
      });
      setResetTarget(null);
      setResetNewPwd("");
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "重置失败", variant: "error" });
    } finally {
      setResettingPwd(false);
    }
  }

  async function handleConfirmDeleteUser() {
    if (!deleteUserTarget || deletingUser) return;
    setDeletingUser(true);
    try {
      await usersApi.delete(deleteUserTarget.id);
      onToast({ title: `已删除账号「${deleteUserTarget.name}」`, variant: "success" });
      setDeleteUserTarget(null);
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "删除失败", variant: "error" });
    } finally {
      setDeletingUser(false);
    }
  }

  async function handleAddStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace || addingStatus) return;
    setAddingStatus(true);
    try {
      await projectsApi.createStatus(workspace.project.id, {
        name: stName,
        category: stCat,
        color: stColor,
      });
      setStName("");
      onToast({ title: "工作流状态已添加", variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "添加失败", variant: "error" });
    } finally {
      setAddingStatus(false);
    }
  }

  async function handleSaveStatusEdit() {
    if (!workspace || !editingStatus || savingStatusEdit) return;
    setSavingStatusEdit(true);
    try {
      await projectsApi.updateStatus(workspace.project.id, editingStatus.id, {
        name: editingStatus.name,
        category: editingStatus.category,
        color: editingStatus.color,
      });
      setEditingStatus(null);
      onToast({ title: "状态列已更新", variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "更新失败", variant: "error" });
    } finally {
      setSavingStatusEdit(false);
    }
  }

  async function handleMoveStatus(index: number, dir: -1 | 1) {
    if (!workspace || reorderingStatus) return;
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= workspace.statuses.length) return;
    const nextIds = workspace.statuses.map((s) => s.id);
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIdx, 0, moved);
    setReorderingStatus(true);
    try {
      await projectsApi.reorderStatuses(workspace.project.id, nextIds);
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "调整顺序失败", variant: "error" });
    } finally {
      setReorderingStatus(false);
    }
  }

  async function handleConfirmDeleteStatus() {
    if (!workspace || !deleteStatusTarget || deletingStatus) return;
    setDeletingStatus(true);
    try {
      await projectsApi.deleteStatus(workspace.project.id, deleteStatusTarget.id);
      setDeleteStatusTarget(null);
      onToast({ title: "状态列已删除", variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "删除失败", variant: "error" });
    } finally {
      setDeletingStatus(false);
    }
  }

  function resetProjectDraft() {
    if (!workspace) return;
    setProjName(workspace.project.name);
    setProjDesc(workspace.project.description ?? "");
    setProjColor(workspace.project.color || "#6366f1");
    setProjStartDate(workspace.project.startDate ?? "");
    setProjTargetDate(workspace.project.targetDate ?? "");
    setProjEdited(false);
  }

  const isProjectDirty = Boolean(
    workspace &&
      (projName.trim() !== workspace.project.name ||
        projDesc.trim() !== (workspace.project.description ?? "").trim() ||
        projColor.toLowerCase() !== (workspace.project.color || "#6366f1").toLowerCase() ||
        (projStartDate || null) !== (workspace.project.startDate || null) ||
        (projTargetDate || null) !== (workspace.project.targetDate || null))
  );

  async function handleSaveProjectSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace || !isAdmin || savingProject) return;
    const trimmedName = projName.trim();
    if (!trimmedName) {
      onToast({ title: "项目名称不能为空", variant: "error" });
      return;
    }
    if (projStartDate && projTargetDate && projTargetDate < projStartDate) {
      onToast({ title: "项目目标交付日期不能早于开始日期", variant: "error" });
      return;
    }

    setSavingProject(true);
    try {
      await projectsApi.update(workspace.project.id, {
        name: trimmedName,
        description: projDesc.trim(),
        color: projColor,
        startDate: projStartDate || null,
        targetDate: projTargetDate || null,
      });
      setProjEdited(false);
      onToast({
        title: `已保存项目「${trimmedName}」设置`,
        variant: "success",
      });
      await onRefreshAll();
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "保存项目设置失败",
        variant: "error",
      });
    } finally {
      setSavingProject(false);
    }
  }

  function openDeleteProjectModal() {
    if (!workspace || !isAdmin) return;
    setDeleteAckChecked(false);
    setDeleteConfirmPhrase("");
    setPasteBlockedNotice(false);
    setDeleteProjectOpen(true);
  }

  const expectedDeletePhrase = workspace ? `DELETE ${workspace.project.key}` : "";
  const canConfirmDeleteProject =
    Boolean(workspace) &&
    isAdmin &&
    deleteAckChecked &&
    deleteConfirmPhrase.trim() === expectedDeletePhrase;

  async function handleConfirmDeleteProject(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace || !canConfirmDeleteProject || deletingProject) return;
    const targetId = workspace.project.id;
    const targetKey = workspace.project.key;
    const targetName = workspace.project.name;

    setDeletingProject(true);
    try {
      const res = await projectsApi.delete(targetId, {
        confirmKey: targetKey,
        confirmPhrase: deleteConfirmPhrase.trim(),
      });
      setDeleteProjectOpen(false);
      onToast({
        title: `已永久删除项目「${targetName} (${targetKey})」`,
        description:
          res.webhookWarnings.length > 0
            ? `已清理 ${res.deletedTaskCount} 条任务；注意：${res.webhookWarnings[0]}`
            : `已清理该项目下全部 ${res.deletedTaskCount} 条任务及关联数据。`,
        variant: res.webhookWarnings.length > 0 ? "warning" : "success",
      });
      if (onProjectDeleted) {
        await onProjectDeleted(targetId);
      } else {
        await onRefreshAll();
      }
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "删除项目失败",
        variant: "error",
      });
    } finally {
      setDeletingProject(false);
    }
  }

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-8 px-6 py-8 md:px-8">
      <PageHeader
        title="项目、团队成员与工作流设置"
        description="管理当前项目基本信息与生命周期、团队成员角色与日产能、以及自定义工作流状态列。成员角色同时作为网页端权限与个人 MCP Token 的最高权限上限。"
      />

      {/* Current Project Basic Settings & Danger Zone */}
      {workspace && (
        <Card padding="md" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderCog className="h-4 w-4 text-fg-muted" />
              <h2 className="text-label font-semibold text-fg">
                当前项目基本设置（{workspace.project.name}）
              </h2>
              <Badge tone="neutral" size="xs" className="font-mono-code">
                {workspace.project.key}
              </Badge>
            </div>
            {!isAdmin && (
              <Text as="span" variant="caption" tone="muted">
                仅管理员可修改项目设置或删除项目
              </Text>
            )}
          </div>

          <form onSubmit={handleSaveProjectSettings} className="space-y-4">
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
              <Field
                label="项目标识 Key"
                hint="用于任务编号前缀与 Webhook 地址，创建后不可修改"
                className="md:col-span-3"
              >
                <Input
                  size="sm"
                  disabled
                  value={workspace.project.key}
                  className="font-mono-code uppercase"
                />
              </Field>

              <Field label="项目名称" required className="md:col-span-6">
                <Input
                  size="sm"
                  required
                  maxLength={100}
                  disabled={!isAdmin || savingProject}
                  value={projName}
                  onChange={(e) => {
                    setProjName(e.target.value);
                    setProjEdited(true);
                  }}
                  placeholder="输入项目名称"
                />
              </Field>

              <Field label="项目标识色" className="md:col-span-3">
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    disabled={!isAdmin || savingProject}
                    value={projColor}
                    onChange={(e) => {
                      setProjColor(e.target.value);
                      setProjEdited(true);
                    }}
                    className="h-8 w-10 shrink-0 cursor-pointer rounded-control border border-strong bg-surface p-0.5 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <code className="flex-1 rounded-control border border-hairline bg-sidebar px-2.5 py-1.5 font-mono-code text-caption uppercase text-fg-secondary">
                    {projColor}
                  </code>
                </div>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              <Field label="计划开始日期">
                <Input
                  size="sm"
                  type="date"
                  disabled={!isAdmin || savingProject}
                  value={projStartDate}
                  onChange={(e) => {
                    setProjStartDate(e.target.value);
                    setProjEdited(true);
                  }}
                  className="font-mono-code"
                />
              </Field>

              <Field label="目标交付日期">
                <Input
                  size="sm"
                  type="date"
                  disabled={!isAdmin || savingProject}
                  value={projTargetDate}
                  onChange={(e) => {
                    setProjTargetDate(e.target.value);
                    setProjEdited(true);
                  }}
                  className="font-mono-code"
                />
              </Field>
            </div>

            <Field label="项目简介与目标说明">
              <Textarea
                rows={3}
                maxLength={2000}
                disabled={!isAdmin || savingProject}
                value={projDesc}
                onChange={(e) => {
                  setProjDesc(e.target.value);
                  setProjEdited(true);
                }}
                placeholder="填写项目业务目标、核心范围或协作约定（可选）"
              />
            </Field>

            {isAdmin && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-3.5">
                {isProjectDirty && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={savingProject}
                    onClick={resetProjectDraft}
                  >
                    放弃修改
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!isProjectDirty}
                  loading={savingProject}
                >
                  {!savingProject && <Save className="h-3.5 w-3.5" />}
                  <span>{savingProject ? "保存中..." : "保存项目设置"}</span>
                </Button>
              </div>
            )}
          </form>

          {isAdmin && (
            <div className="flex flex-col gap-3 rounded-card border border-danger-border/70 bg-danger-soft/20 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 text-caption font-semibold text-danger">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>危险操作区 · 永久删除此项目</span>
                </div>
                <Text variant="caption" tone="secondary" className="leading-relaxed">
                  永久销毁项目「{workspace.project.name}（{workspace.project.key}）」及其下属的全部{" "}
                  <strong className="font-semibold text-fg">{workspace.tasks.length}</strong>{" "}
                  条任务、里程碑、功能模块、工时记录与代码仓归属数据。此操作不可恢复（AI 插件亦无权调用）。
                </Text>
              </div>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={openDeleteProjectModal}
                className="shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>删除此项目...</span>
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Team Members */}
      <Card padding="md">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
            <Shield className="h-4 w-4 text-fg-muted" />
            团队成员列表 ({users.length})
          </h2>
          {!isAdmin && (
            <Text as="span" variant="caption" tone="muted">
              仅管理员可增改成员角色、重置密码与停用账号
            </Text>
          )}
        </div>

        <Card elevation="flat" className="mt-4 divide-y divide-hairline overflow-hidden">
          {users.map((u) => (
            <div
              key={u.id}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-caption",
                u.isDisabled && "bg-subtle/50 opacity-65"
              )}
            >
              <div className="flex items-center gap-3">
                <Avatar name={u.name} color={u.avatarColor} src={u.avatarUrl} size="md" />
                <div>
                  <div className="flex items-center gap-1.5 font-medium text-fg">
                    <span>{u.name}</span>
                    <span className="font-normal text-fg-muted">· {u.title}</span>
                    {u.isDisabled && (
                      <Badge tone="danger" size="xs">
                        已停用
                      </Badge>
                    )}
                  </div>
                  <Text variant="mono" tone="muted">
                    {u.email}
                  </Text>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <Text as="span" variant="caption" tone="muted">
                    日产能
                  </Text>
                  <Input
                    size="sm"
                    disabled={!isAdmin || u.isDisabled}
                    type="number"
                    min="0.5"
                    max="24"
                    step="0.5"
                    value={capacityDrafts[u.id] ?? String(u.dailyCapacityHours)}
                    onFocus={() => {
                      focusedCapacityUserIdRef.current = u.id;
                    }}
                    onChange={(e) =>
                      setCapacityDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                    }
                    onBlur={() => {
                      if (focusedCapacityUserIdRef.current === u.id) {
                        focusedCapacityUserIdRef.current = null;
                      }
                      const val = Number(capacityDrafts[u.id]);
                      if (Number.isFinite(val) && val > 0 && val <= 24) {
                        if (val !== u.dailyCapacityHours) {
                          void handleUpdateMember(u.id, { dailyCapacityHours: val });
                        }
                      } else {
                        setCapacityDrafts((prev) => ({
                          ...prev,
                          [u.id]: String(u.dailyCapacityHours),
                        }));
                      }
                    }}
                    className="w-16 px-2 font-mono-code"
                  />
                  <Text as="span" variant="caption" tone="muted">
                    h
                  </Text>
                </div>

                <Select
                  size="sm"
                  disabled={!isAdmin || u.id === currentUser.id || u.isDisabled}
                  value={u.role}
                  onChange={(e) => void handleUpdateMember(u.id, { role: e.target.value })}
                  className="w-36 px-2"
                >
                  <option value="ADMIN">ADMIN (管理员)</option>
                  <option value="MEMBER">MEMBER (开发成员)</option>
                  <option value="VIEWER">VIEWER (只读访客)</option>
                </Select>

                {isAdmin && (
                  <div className="flex items-center gap-1.5">
                    {u.id !== currentUser.id && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          title="重置密码"
                          onClick={() => {
                            setResetTarget(u);
                            setResetNewPwd("");
                          }}
                          className="border-hairline px-2.5 text-caption text-fg-secondary"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>重置密码</span>
                        </Button>

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void handleUpdateMember(u.id, { disabled: !u.isDisabled })
                          }
                          title={u.isDisabled ? "重新启用账号" : "停用账号并吊销所有会话和令牌"}
                          className={cn(
                            "border-hairline px-2.5 text-caption",
                            u.isDisabled
                              ? "text-success hover:border-success-border"
                              : "text-warning hover:border-warning-border"
                          )}
                        >
                          {u.isDisabled ? (
                            <>
                              <RotateCcw className="h-3 w-3" />
                              <span>启用</span>
                            </>
                          ) : (
                            <>
                              <Ban className="h-3 w-3" />
                              <span>停用</span>
                            </>
                          )}
                        </Button>
                      </>
                    )}

                    {u.canDelete && (
                      <IconButton
                        variant="danger"
                        size="md"
                        onClick={() => setDeleteUserTarget(u)}
                        title="物理删除无历史记录账号"
                        className="border border-hairline bg-surface"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </IconButton>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </Card>

        {isAdmin && (
          <form
            onSubmit={handleAddMember}
            className="mt-4 grid grid-cols-2 gap-2.5 rounded-card border border-hairline bg-sidebar p-3.5 md:grid-cols-7"
          >
            <Input
              size="sm"
              required
              placeholder="姓名"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              size="sm"
              required
              type="email"
              placeholder="邮箱"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              size="sm"
              placeholder="岗位职责"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Select
              size="sm"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
            >
              <option value="MEMBER">MEMBER</option>
              <option value="ADMIN">ADMIN</option>
              <option value="VIEWER">VIEWER</option>
            </Select>
            <Input
              size="sm"
              required
              type="number"
              min="0.5"
              max="24"
              step="0.5"
              title="每日标准产能(h)"
              placeholder="日产能h"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              className="font-mono-code"
            />
            <Input
              size="sm"
              required
              minLength={8}
              type="password"
              placeholder="初始密码(≥8位)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" variant="primary" size="sm" loading={addingMember}>
              {!addingMember && <UserPlus className="h-3.5 w-3.5" />}
              <span>{addingMember ? "添加中..." : "新增成员"}</span>
            </Button>
          </form>
        )}
      </Card>

      {/* Project Workflow Status Columns */}
      {workspace && (
        <Card padding="md">
          <Text variant="label" className="font-semibold">
            当前项目看板状态列（{workspace.project.name}）
          </Text>
          <Card elevation="flat" className="mt-3.5 divide-y divide-hairline overflow-hidden bg-sidebar">
            {workspace.statuses.map((s, idx) => {
              const isEditing = editingStatus?.id === s.id;
              return (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-caption"
                >
                  {isEditing ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        type="color"
                        value={editingStatus.color}
                        onChange={(e) =>
                          setEditingStatus({ ...editingStatus, color: e.target.value })
                        }
                        className="h-8 w-9 cursor-pointer rounded-md border border-strong bg-surface p-0.5"
                      />
                      <Input
                        size="sm"
                        value={editingStatus.name}
                        onChange={(e) =>
                          setEditingStatus({ ...editingStatus, name: e.target.value })
                        }
                        className="min-w-[140px] flex-1"
                      />
                      <Select
                        size="sm"
                        value={editingStatus.category}
                        onChange={(e) =>
                          setEditingStatus({
                            ...editingStatus,
                            category: e.target.value as StatusCategory,
                          })
                        }
                        className="w-auto"
                      >
                        <option value="BACKLOG">BACKLOG</option>
                        <option value="TODO">TODO</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="REVIEW">REVIEW</option>
                        <option value="DONE">DONE</option>
                      </Select>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={savingStatusEdit}
                        onClick={() => void handleSaveStatusEdit()}
                      >
                        {!savingStatusEdit && <Check className="h-3.5 w-3.5" />}
                        <span>{savingStatusEdit ? "保存中..." : "保存"}</span>
                      </Button>
                      <IconButton
                        variant="secondary"
                        size="md"
                        disabled={savingStatusEdit}
                        onClick={() => setEditingStatus(null)}
                        title="取消编辑"
                      >
                        <X className="h-3.5 w-3.5" />
                      </IconButton>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-2 w-2 rounded-pill"
                          style={{ backgroundColor: s.color }}
                        />
                        <Text as="span" variant="label">
                          {s.name}
                        </Text>
                        <Badge tone="neutral" size="xs" className="bg-surface font-mono-code">
                          {s.category}
                        </Badge>
                        {s.isDefault && (
                          <Badge tone="accent" size="xs">
                            默认列
                          </Badge>
                        )}
                      </div>
                      {isAdmin && (
                        <div className="flex items-center gap-1">
                          <IconButton
                            size="xs"
                            disabled={reorderingStatus || idx === 0}
                            onClick={() => void handleMoveStatus(idx, -1)}
                            title="上移"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            size="xs"
                            disabled={reorderingStatus || idx === workspace.statuses.length - 1}
                            onClick={() => void handleMoveStatus(idx, 1)}
                            title="下移"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            size="xs"
                            onClick={() =>
                              setEditingStatus({
                                id: s.id,
                                name: s.name,
                                category: s.category,
                                color: s.color,
                              })
                            }
                            title="编辑状态列"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            variant="danger"
                            size="xs"
                            disabled={workspace.statuses.length <= 1}
                            onClick={() => setDeleteStatusTarget(s)}
                            title={
                              workspace.statuses.length <= 1
                                ? "项目至少保留 1 个状态列"
                                : "删除状态列"
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </IconButton>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </Card>

          {isAdmin && (
            <form onSubmit={handleAddStatus} className="mt-3.5 flex flex-wrap gap-2">
              <Input
                required
                value={stName}
                onChange={(e) => setStName(e.target.value)}
                placeholder="新增状态列名称..."
                className="flex-1"
              />
              <Select
                value={stCat}
                onChange={(e) => setStCat(e.target.value as StatusCategory)}
                className="w-auto"
              >
                <option value="BACKLOG">BACKLOG (待规划)</option>
                <option value="TODO">TODO (待开始)</option>
                <option value="IN_PROGRESS">IN_PROGRESS (进行中)</option>
                <option value="REVIEW">REVIEW (评审/测试)</option>
                <option value="DONE">DONE (计入完成率)</option>
              </Select>
              <input
                type="color"
                value={stColor}
                onChange={(e) => setStColor(e.target.value)}
                className="h-9 w-10 cursor-pointer rounded-control border border-strong bg-surface p-0.5"
              />
              <Button type="submit" variant="primary" size="md" loading={addingStatus}>
                {!addingStatus && <Plus className="h-3.5 w-3.5" />}
                <span>{addingStatus ? "添加中..." : "添加状态"}</span>
              </Button>
            </form>
          )}
        </Card>
      )}

      {/* System Version & Upgrade Center (ADMIN only) */}
      {isAdmin && (
        <Card padding="md">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-label font-semibold text-fg">
                <Download className="h-4 w-4 text-fg-muted" />
                系统版本与一键安全升级
              </h3>
              <Text variant="caption" tone="secondary" className="mt-0.5">
                后台定时轮询 GitHub Releases 正式版本，支持面板一键拉取镜像、自动备份数据库、平滑替换与失败自动回滚。
              </Text>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={checkingUpdate || pollingJob}
                onClick={() => void loadSystemVersion(true)}
              >
                <RefreshCw className={cn("h-3.5 w-3.5", checkingUpdate && "animate-spin")} />
                <span>{checkingUpdate ? "正在检查..." : "立即检查新版本"}</span>
              </Button>
              {versionInfo?.updater.available &&
                versionInfo.release.status === "update_available" &&
                versionInfo.release.latestVersion &&
                !pollingJob && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setConfirmUpgradeOpen(true)}
                  >
                    <Rocket className="h-3.5 w-3.5" />
                    <span>一键升级至 v{versionInfo.release.latestVersion}</span>
                  </Button>
                )}
            </div>
          </div>

          {versionInfo ? (
            <div className="mt-4 space-y-3 text-caption">
              <div className="grid grid-cols-1 divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-sidebar sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="p-3.5">
                  <Text variant="caption" tone="muted">
                    当前运行版本
                  </Text>
                  <div className="mt-1 flex items-center gap-2 font-mono-code text-body font-semibold text-fg">
                    <span>v{versionInfo.current.version}</span>
                    <Badge tone="neutral" size="xs" className="bg-surface font-mono-code font-normal">
                      {versionInfo.current.commitSha}
                    </Badge>
                  </div>
                  {versionInfo.current.buildTime && (
                    <Text variant="micro" tone="muted" className="mt-1 font-mono-code">
                      构建于 {versionInfo.current.buildTime}
                    </Text>
                  )}
                </div>

                <div className="p-3.5">
                  <Text variant="caption" tone="muted">
                    Release 版本状态
                  </Text>
                  <div className="mt-1 flex items-center gap-1.5 text-caption font-medium">
                    {versionInfo.release.status === "update_available" ? (
                      <span className="inline-flex items-center gap-1 text-accent">
                        <Sparkles className="h-3.5 w-3.5" />
                        发现新版本 v{versionInfo.release.latestVersion}
                      </span>
                    ) : versionInfo.release.status === "up_to_date" ? (
                      <span className="inline-flex items-center gap-1 text-success">
                        <Check className="h-3.5 w-3.5" />
                        已是最新正式版本
                      </span>
                    ) : (
                      <Text as="span" variant="caption" tone="secondary">
                        {versionInfo.release.status === "no_release"
                          ? "暂无正式 Release"
                          : versionInfo.release.status === "rate_limited"
                            ? "API 频次受限"
                            : "离线或暂不可达"}
                      </Text>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <a
                      href={versionInfo.release.releaseUrl ?? `${versionInfo.current.repoUrl}/releases`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono-code text-micro text-accent hover:underline"
                    >
                      {versionInfo.current.repo}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                <div className="p-3.5">
                  <Text variant="caption" tone="muted">
                    定时轮询与更新服务
                  </Text>
                  <div className="mt-1 flex items-center gap-1.5 font-medium text-fg">
                    <Clock className="h-3.5 w-3.5 text-fg-muted" />
                    <span>
                      {formatPollInterval(
                        versionInfo.polling.intervalMinutes,
                        versionInfo.polling.enabled
                      )}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-fg-muted">
                    {formatShortTime(versionInfo.polling.lastCheckedAt) && (
                      <span>上次 {formatShortTime(versionInfo.polling.lastCheckedAt)}</span>
                    )}
                    {versionInfo.polling.enabled &&
                      formatShortTime(versionInfo.polling.nextCheckAt) && (
                        <span>· 下次 {formatShortTime(versionInfo.polling.nextCheckAt)}</span>
                      )}
                  </div>
                </div>
              </div>

              {/* Release summary & changelog */}
              <div
                className={cn(
                  "relative overflow-hidden rounded-card border px-4 py-2.5 pl-5 text-caption",
                  versionInfo.release.status === "update_available"
                    ? "border-accent-border bg-accent-soft text-fg"
                    : versionInfo.release.status === "up_to_date"
                      ? "border-success-border bg-success-soft text-fg"
                      : "border-hairline bg-sidebar text-fg-secondary"
                )}
              >
                <span
                  className={cn(
                    "absolute inset-y-0 left-0 w-[3px]",
                    versionInfo.release.status === "update_available"
                      ? "bg-accent"
                      : versionInfo.release.status === "up_to_date"
                        ? "bg-success-solid"
                        : "bg-strong"
                  )}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{versionInfo.release.message}</span>
                  {versionInfo.release.publishedAt && (
                    <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                      发布于 {formatShortTime(versionInfo.release.publishedAt)}
                    </Text>
                  )}
                </div>
                {versionInfo.release.status === "update_available" &&
                  versionInfo.release.releaseNotes && (
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-hairline bg-surface p-2.5 font-sans text-caption leading-relaxed text-fg-secondary">
                      {versionInfo.release.releaseNotes}
                    </pre>
                  )}
              </div>

              {/* Built-in Isolated Updater Control & Live Progress Panel */}
              <div className="rounded-card border border-hairline bg-sidebar p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Text as="span" variant="caption" className="font-semibold text-fg">
                      内置隔离更新服务
                    </Text>
                    {pollingJob || upgradeJob?.status === "running" ? (
                      <Badge tone="accent" size="xs">
                        {reconnecting ? "容器切换重连中..." : "正在执行更新"}
                      </Badge>
                    ) : versionInfo.updater.available ? (
                      <Badge tone="success" size="xs">
                        已就绪
                      </Badge>
                    ) : (
                      <Badge tone="neutral" size="xs">
                        未连接
                      </Badge>
                    )}
                    {versionInfo.updater.updaterVersion && (
                      <Badge tone="neutral" size="xs" className="font-mono-code">
                        updater v{versionInfo.updater.updaterVersion}
                        {versionInfo.updater.updaterCommitSha
                          ? ` · ${versionInfo.updater.updaterCommitSha}`
                          : ""}
                      </Badge>
                    )}
                    {versionInfo.updater.imageRepo && (
                      <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                        {versionInfo.updater.imageRepo}
                      </Text>
                    )}
                  </div>

                  {versionInfo.updater.available && !pollingJob && (
                    <div className="flex flex-wrap items-center gap-2">
                      {versionInfo.updater.rollback.available &&
                        versionInfo.updater.rollback.previousVersion &&
                        versionInfo.updater.rollback.previousVersion !==
                          versionInfo.current.version && (
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => setConfirmRollbackOpen(true)}
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>
                              一键回滚至 v{versionInfo.updater.rollback.previousVersion}
                            </span>
                          </Button>
                        )}
                      {versionInfo.release.status === "update_available" &&
                        versionInfo.release.latestVersion && (
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => setConfirmUpgradeOpen(true)}
                          >
                            <Rocket className="h-3 w-3" />
                            <span>一键升级至 v{versionInfo.release.latestVersion}</span>
                          </Button>
                        )}
                    </div>
                  )}
                </div>

                {!versionInfo.updater.available && !pollingJob && !upgradeJob && (
                  <Text variant="caption" tone="muted">
                    {versionInfo.updater.reason ||
                      "当前未检测到内置 updater 容器（本地开发模式或仅手动部署模式）。生产环境使用 docker-compose.prod.yml 启动后即可在网页端一键升级。"}
                  </Text>
                )}

                {versionInfo.updater.available &&
                  !pollingJob &&
                  (!upgradeJob || upgradeJob.status === "idle") && (
                    <Text variant="caption" tone="muted">
                      安全隔离架构：Web 容器零宿主机 Docker 权限，升级由内网隔离的{" "}
                      <span className="font-mono-code text-fg-secondary">updater</span>{" "}
                      容器拉取 GHCR 正式发布镜像并自动完成数据库备份、校验、容器替换与失败自动回滚。
                    </Text>
                  )}

                {/* Reconnect Notice during Container Cutover */}
                {reconnecting && (
                  <Alert
                    tone="warning"
                    icon={<Spinner size="xs" className="text-warning" />}
                    title={`正在切换新版本容器并执行数据库迁移，等待服务恢复（已等待 ${reconnectElapsedSec} 秒）...`}
                  >
                    容器切换期间短时断开属于正常现象，请勿关闭页面，服务就绪后将自动续接进度。
                  </Alert>
                )}

                {reconnectTimedOut && (
                  <Alert
                    tone="danger"
                    icon={<AlertCircle className="h-4 w-4" />}
                    title="等待新容器恢复超时"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        服务未在预期时间内重新响应，请点击重试检查状态，或在服务器查看{" "}
                        <span className="font-mono-code">docker compose logs orbit updater</span>。
                      </span>
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => {
                          setReconnectTimedOut(false);
                          reconnectStartRef.current = null;
                          setPollingJob(true);
                        }}
                      >
                        重新连接检查
                      </Button>
                    </div>
                  </Alert>
                )}

                {/* Active or Latest Job Stepper & Live Logs */}
                {upgradeJob && upgradeJob.status !== "idle" && (
                  <div className="space-y-3 rounded-card border border-hairline bg-surface p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Text as="span" variant="label" className="font-semibold text-fg">
                          {upgradeJob.type === "rollback" ? "回滚任务" : "升级任务"}：
                          {upgradeJob.fromVersion ? `v${upgradeJob.fromVersion} → ` : ""}
                          {upgradeJob.targetVersion ? `v${upgradeJob.targetVersion}` : ""}
                        </Text>
                        <Badge
                          tone={
                            upgradeJob.status === "succeeded"
                              ? "success"
                              : upgradeJob.status === "failed"
                                ? "danger"
                                : "accent"
                          }
                          size="xs"
                        >
                          {upgradeJob.status === "succeeded"
                            ? "已完成"
                            : upgradeJob.status === "failed"
                              ? upgradeJob.autoRolledBack
                                ? "失败（已自动回滚）"
                                : "失败"
                              : `执行中 (${upgradeJob.currentStep}/${upgradeJob.totalSteps})`}
                        </Badge>
                      </div>
                      {upgradeJob.startedAt && (
                        <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                          开始于 {formatShortTime(upgradeJob.startedAt)}
                        </Text>
                      )}
                    </div>

                    <ProgressBar
                      percent={computeJobProgress(upgradeJob)}
                      color={
                        upgradeJob.status === "failed"
                          ? "var(--status-danger-solid)"
                          : undefined
                      }
                      height="h-1.5"
                      ariaLabel="系统升级进度"
                    />

                    {upgradeJob.steps.length > 0 && (
                      <div
                        className={cn(
                          "grid grid-cols-1 gap-1.5 sm:grid-cols-2",
                          upgradeJob.steps.length === 6
                            ? "lg:grid-cols-3 xl:grid-cols-6"
                            : upgradeJob.steps.length === 3
                              ? "lg:grid-cols-3"
                              : "lg:grid-cols-5"
                        )}
                      >
                        {upgradeJob.steps.map((step, idx) => (
                          <div
                            key={step.key}
                            className={cn(
                              "flex items-center gap-1.5 rounded-control border px-2.5 py-1.5 text-micro",
                              step.status === "done"
                                ? "border-success-border bg-success-soft text-fg"
                                : step.status === "running"
                                  ? "border-accent-border bg-accent-soft font-medium text-fg"
                                  : step.status === "failed"
                                    ? "border-danger-border bg-danger-soft text-danger"
                                    : "border-hairline bg-sidebar text-fg-muted"
                            )}
                          >
                            {step.status === "done" ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                            ) : step.status === "running" ? (
                              <Spinner size="xs" className="shrink-0 text-accent" />
                            ) : step.status === "failed" ? (
                              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
                            ) : (
                              <Circle className="h-3 w-3 shrink-0 text-fg-muted" />
                            )}
                            <span className="truncate" title={`${idx + 1}. ${step.label}`}>
                              {idx + 1}. {step.label}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {upgradeJob.status === "succeeded" && (
                      <Alert
                        tone="success"
                        icon={<CheckCircle2 className="h-4 w-4" />}
                        title={
                          upgradeJob.type === "rollback"
                            ? `回滚完成！当前服务已恢复至 v${upgradeJob.targetVersion ?? versionInfo.current.version}`
                            : `升级成功！Orbit 已切换至 v${upgradeJob.targetVersion ?? versionInfo.current.version}`
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {needsPageReload
                              ? "请刷新当前页面以加载新版本的前端资源。"
                              : "服务健康检查已全部通过，升级前数据库备份已保存在更新器持久卷中。"}
                          </span>
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => window.location.reload()}
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>立即刷新界面</span>
                          </Button>
                        </div>
                      </Alert>
                    )}

                    {upgradeJob.status === "failed" && upgradeJob.error && (
                      <Alert
                        tone="danger"
                        icon={<AlertCircle className="h-4 w-4" />}
                        title={
                          upgradeJob.autoRolledBack
                            ? "新版本启动异常，系统已自动回滚至原健康版本"
                            : "升级任务执行失败"
                        }
                      >
                        <span>{upgradeJob.error}</span>
                      </Alert>
                    )}

                    {upgradeJob.logs.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-micro font-medium text-fg-muted">
                          <Terminal className="h-3 w-3" />
                          <span>执行日志</span>
                        </div>
                        <div
                          ref={logContainerRef}
                          className="max-h-48 overflow-auto rounded-control border border-hairline bg-sidebar p-2.5 font-mono-code text-micro leading-relaxed"
                        >
                          {upgradeJob.logs.map((entry, idx) => (
                            <div
                              key={`${entry.at}-${idx}`}
                              className={cn(
                                "whitespace-pre-wrap break-words",
                                entry.level === "error"
                                  ? "text-danger"
                                  : entry.level === "warning"
                                    ? "text-warning"
                                    : entry.level === "success"
                                      ? "text-success"
                                      : "text-fg-secondary"
                              )}
                            >
                              <span className="mr-2 select-none text-fg-muted">
                                [{formatLogTime(entry.at)}]
                              </span>
                              <span>{entry.message}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* CLI Fallback Upgrade Helper (always open when updater unavailable, collapsible when updater ready) */}
              {(() => {
                const targetTag =
                  versionInfo.release.status === "update_available" &&
                  versionInfo.release.latestVersion
                    ? ` v${versionInfo.release.latestVersion}`
                    : "";
                const upgradeCmd = `./deploy/upgrade.sh${targetTag}`;
                const rollbackCmd = `./deploy/upgrade.sh --rollback`;

                const cliContent = (
                  <div className="space-y-2 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Text as="span" variant="caption" tone="secondary">
                        如需同步更新宿主机 Caddyfile / docker-compose.prod.yml 或在未启用 updater 的环境升级，可执行宿主机脚本：
                      </Text>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="xs"
                          className="h-6 border-hairline px-2"
                          onClick={() => void copyUpgradeCommand("upgrade", upgradeCmd)}
                        >
                          {copiedCmd === "upgrade" ? (
                            <Check className="h-3 w-3 text-success" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>复制升级</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          className="h-6 border-hairline px-2"
                          onClick={() => void copyUpgradeCommand("rollback", rollbackCmd)}
                        >
                          {copiedCmd === "rollback" ? (
                            <Check className="h-3 w-3 text-success" />
                          ) : (
                            <RotateCcw className="h-3 w-3" />
                          )}
                          <span>复制回滚</span>
                        </Button>
                      </div>
                    </div>
                    <pre className="overflow-x-auto rounded-control border border-hairline bg-surface px-3 py-2 font-mono-code text-caption text-fg">
                      {upgradeCmd}
                    </pre>
                  </div>
                );

                if (versionInfo.updater.available) {
                  return (
                    <details className="rounded-card border border-hairline bg-sidebar px-3.5 py-2.5">
                      <summary className="cursor-pointer select-none text-caption font-medium text-fg-secondary hover:text-fg">
                        宿主机命令行备选升级方式（./deploy/upgrade.sh）
                      </summary>
                      {cliContent}
                    </details>
                  );
                }

                return (
                  <div className="rounded-card border border-hairline bg-sidebar p-3.5">
                    <Text as="span" variant="caption" className="font-medium text-fg">
                      宿主机命令行安全升级脚本（自动备份数据库并保留上一版镜像）
                    </Text>
                    {cliContent}
                  </div>
                );
              })()}
            </div>
          ) : versionError ? (
            <Alert
              tone="danger"
              icon={<AlertCircle className="h-4 w-4" />}
              title="读取当前版本信息失败"
              className="mt-4 items-center"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{versionError}</span>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={checkingUpdate}
                  onClick={() => void loadSystemVersion(false)}
                >
                  <RefreshCw className={cn("h-3 w-3", checkingUpdate && "animate-spin")} />
                  <span>重试</span>
                </Button>
              </div>
            </Alert>
          ) : (
            <div className="mt-3 flex items-center gap-2 text-caption text-fg-muted">
              <Spinner size="xs" />
              <span>正在读取当前版本信息...</span>
            </div>
          )}
        </Card>
      )}

      {/* Admin Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => {
          if (!resettingPwd) setResetTarget(null);
        }}
        title={`重置成员密码 · ${resetTarget?.name ?? ""}`}
        subtitle="重置后该成员在所有设备上的既有登录态都会立即失效。"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAdminResetPassword} className="space-y-3.5">
          <Field label="新密码（至少 8 位）" required>
            <Input
              required
              minLength={8}
              type="password"
              autoFocus
              value={resetNewPwd}
              onChange={(e) => setResetNewPwd(e.target.value)}
              placeholder="输入新的临时或正式密码"
            />
          </Field>
          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              disabled={resettingPwd}
              onClick={() => setResetTarget(null)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={resettingPwd}>
              {resettingPwd ? "重置中..." : "确认重置密码"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Unused User Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        onConfirm={handleConfirmDeleteUser}
        loading={deletingUser}
        title={`确认删除账号「${deleteUserTarget?.name ?? ""}」`}
        description="该账号暂无任何历史任务、工时或操作日志，可安全物理删除。"
        confirmLabel="确认物理删除"
        variant="danger"
      />

      {/* Delete Workflow Status Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteStatusTarget)}
        onClose={() => setDeleteStatusTarget(null)}
        onConfirm={handleConfirmDeleteStatus}
        loading={deletingStatus}
        title={`确认删除状态列「${deleteStatusTarget?.name ?? ""}」`}
        description="若该状态列下无任务，删除后会自动清理关联的 Git 流转规则引用。"
        confirmLabel="确认删除"
        variant="danger"
      />

      {/* One-Click Upgrade Confirmation Modal */}
      <Modal
        open={confirmUpgradeOpen}
        onClose={() => {
          if (!startingUpgrade) setConfirmUpgradeOpen(false);
        }}
        closable={!startingUpgrade}
        title={`确认一键升级至 v${versionInfo?.release.latestVersion ?? ""}`}
        subtitle="由内网隔离更新服务自动执行备份、切换与健康校验，失败将自动回滚。"
        maxWidth="max-w-md"
      >
        <div className="space-y-3.5 text-caption">
          <div className="rounded-card border border-hairline bg-sidebar p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <Text as="span" variant="caption" tone="muted">
                版本变更
              </Text>
              <span className="font-mono-code font-semibold text-fg">
                v{versionInfo?.current.version} → v{versionInfo?.release.latestVersion}
              </span>
            </div>
            {versionInfo?.updater.imageRepo && versionInfo.release.latestVersion && (
              <div className="flex items-center justify-between gap-2">
                <Text as="span" variant="caption" tone="muted" className="shrink-0">
                  目标镜像
                </Text>
                <span className="truncate font-mono-code text-micro text-fg-secondary">
                  {versionInfo.updater.imageRepo}:{versionInfo.release.latestVersion}
                </span>
              </div>
            )}
          </div>

          <ul className="space-y-1 text-caption text-fg-secondary">
            <li>1. 先拉取 GHCR 预构建镜像，期间不影响团队正常访问。</li>
            <li>2. 容器切换前强制执行 PostgreSQL 逻辑备份与归档校验，并保存回滚镜像快照。</li>
            <li>3. 容器切换与数据库迁移约中断 5~15 秒，页面将自动等待并重连。</li>
            <li>4. 若新版本健康检查失败，更新服务会自动恢复原容器运行。</li>
          </ul>

          <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={startingUpgrade}
              onClick={() => setConfirmUpgradeOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={startingUpgrade}
              onClick={() => void handleConfirmOneClickUpgrade()}
            >
              {!startingUpgrade && <Rocket className="h-3.5 w-3.5" />}
              <span>{startingUpgrade ? "正在启动..." : "确认立即升级"}</span>
            </Button>
          </div>
        </div>
      </Modal>

      {/* Multi-Gate Anti-Misdeletion Project Delete Modal */}
      <Modal
        open={deleteProjectOpen && Boolean(workspace)}
        onClose={() => {
          if (!deletingProject) setDeleteProjectOpen(false);
        }}
        closable={!deletingProject}
        title={workspace ? `永久删除项目 · ${workspace.project.name}` : "永久删除项目"}
        subtitle="高危不可逆操作：需勾选风险确认并手动键入删除确认指令"
        maxWidth="max-w-lg"
      >
        {workspace && (
          <form onSubmit={handleConfirmDeleteProject} className="space-y-4 text-caption">
            <Alert
              tone="danger"
              icon={<AlertTriangle className="h-4 w-4" />}
              title="此操作将永久销毁以下项目数据且无法撤销"
            >
              删除后，该项目下的任务、排期依赖、工时流水与 Git 归属关系将从数据库物理级联清除；已自动托管的远端仓库 Webhook 也将同步尝试卸载。
            </Alert>

            <div className="grid grid-cols-2 gap-2.5 rounded-card border border-hairline bg-sidebar p-3.5 sm:grid-cols-4">
              <div>
                <Text variant="micro" tone="muted">
                  项目标识
                </Text>
                <div className="mt-0.5 font-mono-code text-label font-semibold text-fg">
                  {workspace.project.key}
                </div>
              </div>
              <div>
                <Text variant="micro" tone="muted">
                  将被删除任务
                </Text>
                <div className="mt-0.5 font-mono-code text-label font-semibold text-danger tabular-nums">
                  {workspace.tasks.length} 条
                </div>
              </div>
              <div>
                <Text variant="micro" tone="muted">
                  里程碑 / 模块
                </Text>
                <div className="mt-0.5 font-mono-code text-label font-semibold text-fg tabular-nums">
                  {workspace.milestones.length} / {workspace.modules.length}
                </div>
              </div>
              <div>
                <Text variant="micro" tone="muted">
                  依赖连线
                </Text>
                <div className="mt-0.5 font-mono-code text-label font-semibold text-fg tabular-nums">
                  {workspace.dependencies.length} 条
                </div>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-card border border-hairline bg-sidebar px-3.5 py-2.5">
              <input
                type="checkbox"
                disabled={deletingProject}
                checked={deleteAckChecked}
                onChange={(e) => setDeleteAckChecked(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-danger"
              />
              <span className="leading-relaxed text-fg-secondary">
                我已知晓此操作无法恢复，确认永久销毁项目{" "}
                <strong className="font-semibold text-fg">
                  {workspace.project.name}（{workspace.project.key}）
                </strong>{" "}
                下的全部业务数据。
              </span>
            </label>

            <div className="space-y-1.5">
              <label className="block text-caption font-medium text-fg">
                请手动输入{" "}
                <code className="select-none rounded border border-danger-border bg-danger-soft px-1.5 py-0.5 font-mono-code font-semibold text-danger">
                  {expectedDeletePhrase}
                </code>{" "}
                以解锁删除按钮：
              </label>
              <Input
                autoComplete="off"
                spellCheck={false}
                disabled={deletingProject}
                value={deleteConfirmPhrase}
                onPaste={(e) => {
                  e.preventDefault();
                  setPasteBlockedNotice(true);
                }}
                onChange={(e) => setDeleteConfirmPhrase(e.target.value)}
                placeholder={`手动键入 ${expectedDeletePhrase}`}
                className="font-mono-code"
              />
              {pasteBlockedNotice ? (
                <Text variant="micro" className="text-warning">
                  为防止误粘剪贴板内容导致误删，请手动键入「{expectedDeletePhrase}」。
                </Text>
              ) : (
                <Text variant="micro" tone="muted">
                  严格区分大小写，且禁用剪贴板粘贴防误触。
                </Text>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-hairline pt-3.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deletingProject}
                onClick={() => setDeleteProjectOpen(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                disabled={!canConfirmDeleteProject}
                loading={deletingProject}
              >
                {!deletingProject && <Trash2 className="h-3.5 w-3.5" />}
                <span>{deletingProject ? "正在永久删除..." : "确认永久删除项目"}</span>
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* One-Click Rollback Confirmation Modal */}
      <ConfirmDialog
        open={confirmRollbackOpen}
        onClose={() => {
          if (!startingRollback) setConfirmRollbackOpen(false);
        }}
        onConfirm={handleConfirmOneClickRollback}
        loading={startingRollback}
        title={`确认一键回滚至 v${versionInfo?.updater.rollback.previousVersion ?? "上一版本"}`}
        description="系统将切回上一健康版本的容器镜像并执行健康校验（容器切换约中断数秒）。此操作不会覆盖当前数据库中的新增业务数据；升级前数据库归档仍保留在更新器数据卷中。"
        confirmLabel="确认立即回滚"
        variant="danger"
      />
    </FadeIn>
  );
}
