"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { Avatar, Modal } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  ProjectWorkspaceData,
  ToastItem,
  UserRole,
  UserSummary,
  WorkflowStatusItem,
} from "@/types/orbit";

type StatusCategory = WorkflowStatusItem["category"];

interface SystemVersionPayload {
  current: {
    version: string;
    commitSha: string;
    buildTime: string | null;
    repo: string;
    repoUrl: string;
  };
  release: {
    status: "update_available" | "up_to_date" | "no_release" | "rate_limited" | "unreachable";
    checkedAt: string;
    cached: boolean;
    latestVersion: string | null;
    releaseName: string | null;
    releaseNotes: string | null;
    releaseUrl: string | null;
    publishedAt: string | null;
    message: string;
  };
}

export function SettingsView({
  workspace,
  currentUser,
  users,
  onRefreshAll,
  onToast,
}: {
  workspace: ProjectWorkspaceData | null;
  currentUser: UserSummary;
  users: UserSummary[];
  onRefreshAll: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const isAdmin = currentUser.role === "ADMIN";

  // Personal password change state
  const [curPwd, setCurPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);

  // Add member form state
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [role, setRole] = useState<UserRole>("MEMBER");
  const [password, setPassword] = useState("");
  const [capacity, setCapacity] = useState("8");

  // Controlled per-member capacity drafts so SSE updates stay synchronized
  const [capacityDrafts, setCapacityDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const u of users) next[u.id] = String(u.dailyCapacityHours);
    setCapacityDrafts(next);
  }, [users]);

  // Admin reset password modal & delete user modal
  const [resetTarget, setResetTarget] = useState<UserSummary | null>(null);
  const [resetNewPwd, setResetNewPwd] = useState("");
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserSummary | null>(null);

  // Workflow status management state
  const [stName, setStName] = useState("");
  const [stCat, setStCat] = useState<StatusCategory>("IN_PROGRESS");
  const [stColor, setStColor] = useState("#6366f1");
  const [editingStatus, setEditingStatus] = useState<{
    id: string;
    name: string;
    category: StatusCategory;
    color: string;
  } | null>(null);
  const [deleteStatusTarget, setDeleteStatusTarget] = useState<WorkflowStatusItem | null>(null);

  // Admin system version & update checker state
  const [versionInfo, setVersionInfo] = useState<SystemVersionPayload | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const loadSystemVersion = useCallback(
    async (forceRefresh = false) => {
      if (!isAdmin) return;
      setCheckingUpdate(true);
      try {
        const res = await apiFetch<SystemVersionPayload>(
          `/api/system/version${forceRefresh ? "?refresh=true" : ""}`
        );
        setVersionInfo(res);
        if (forceRefresh) {
          onToast({
            title: res.release.message,
            variant: res.release.status === "update_available" ? "success" : "default",
          });
        }
      } catch (err) {
        if (forceRefresh) {
          onToast({
            title: err instanceof Error ? err.message : "检查更新失败",
            variant: "error",
          });
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [isAdmin, onToast]
  );

  useEffect(() => {
    if (isAdmin) {
      void loadSystemVersion(false);
    }
  }, [isAdmin, loadSystemVersion]);

  async function copyUpgradeCommand(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCmd(key);
      setTimeout(() => setCopiedCmd(null), 2000);
      onToast({ title: "升级命令已复制到剪贴板", variant: "success" });
    } catch {
      onToast({ title: "复制失败，请手动选中命令复制", variant: "error" });
    }
  }

  async function handleChangeMyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPwd !== confirmPwd) {
      onToast({ title: "两次输入的新密码不一致", variant: "error" });
      return;
    }
    setPwdSaving(true);
    try {
      await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: curPwd, newPassword: newPwd }),
      });
      setCurPwd("");
      setNewPwd("");
      setConfirmPwd("");
      onToast({
        title: "密码修改成功",
        description: "其他设备的旧登录会话已自动失效",
        variant: "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "修改密码失败", variant: "error" });
    } finally {
      setPwdSaving(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch("/api/users", {
        method: "POST",
        body: JSON.stringify({
          email,
          name,
          title,
          role,
          password,
          dailyCapacityHours: Number(capacity) || 8,
        }),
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
    }
  }

  async function handleUpdateMember(
    userId: string,
    patch: { role?: string; dailyCapacityHours?: number; disabled?: boolean }
  ) {
    try {
      await apiFetch(`/api/users/${userId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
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
      onToast({ title: err instanceof Error ? err.message : "更新失败", variant: "error" });
    }
  }

  async function handleAdminResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiFetch(`/api/users/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ newPassword: resetNewPwd }),
      });
      onToast({
        title: `已重置「${resetTarget.name}」的登录密码`,
        description: "该账号的既有登录会话已自动失效",
        variant: "success",
      });
      setResetTarget(null);
      setResetNewPwd("");
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "重置失败", variant: "error" });
    }
  }

  async function handleConfirmDeleteUser() {
    if (!deleteUserTarget) return;
    try {
      await apiFetch(`/api/users/${deleteUserTarget.id}`, { method: "DELETE" });
      onToast({ title: `已删除账号「${deleteUserTarget.name}」`, variant: "success" });
      setDeleteUserTarget(null);
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "删除失败", variant: "error" });
    }
  }

  async function handleAddStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace) return;
    try {
      await apiFetch(`/api/projects/${workspace.project.id}/statuses`, {
        method: "POST",
        body: JSON.stringify({ name: stName, category: stCat, color: stColor }),
      });
      setStName("");
      onToast({ title: "工作流状态已添加", variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "添加失败", variant: "error" });
    }
  }

  async function handleSaveStatusEdit() {
    if (!workspace || !editingStatus) return;
    try {
      await apiFetch(`/api/projects/${workspace.project.id}/statuses/${editingStatus.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editingStatus.name,
          category: editingStatus.category,
          color: editingStatus.color,
        }),
      });
      setEditingStatus(null);
      onToast({ title: "状态列已更新", variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "更新失败", variant: "error" });
    }
  }

  async function handleMoveStatus(index: number, dir: -1 | 1) {
    if (!workspace) return;
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= workspace.statuses.length) return;
    const current = workspace.statuses[index];
    const swap = workspace.statuses[targetIdx];
    try {
      await Promise.all([
        apiFetch(`/api/projects/${workspace.project.id}/statuses/${current.id}`, {
          method: "PATCH",
          body: JSON.stringify({ position: swap.position }),
        }),
        apiFetch(`/api/projects/${workspace.project.id}/statuses/${swap.id}`, {
          method: "PATCH",
          body: JSON.stringify({ position: current.position }),
        }),
      ]);
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "调整顺序失败", variant: "error" });
    }
  }

  async function handleConfirmDeleteStatus() {
    if (!workspace || !deleteStatusTarget) return;
    try {
      await apiFetch(`/api/projects/${workspace.project.id}/statuses/${deleteStatusTarget.id}`, {
        method: "DELETE",
      });
      setDeleteStatusTarget(null);
      onToast({ title: "状态列已删除", variant: "success" });
      await onRefreshAll();
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "删除失败", variant: "error" });
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
          <Settings className="h-4 w-4 text-indigo-400" />
          个人安全、团队成员与工作流设置
        </h1>
        <p className="text-xs text-[var(--text-secondary)]">
          成员角色不仅控制网页端权限，也直接作为个人 MCP Token 的最高权限上限；修改密码或停用账号会立即吊销既有登录会话。
        </p>
      </div>

      {/* Personal Account & Password Security */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Lock className="h-4 w-4 text-indigo-400" />
          修改当前账号密码（{currentUser.email}）
        </h2>
        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
          密码至少需要 8 位字符。修改成功后当前浏览器自动保持登录，其他设备的旧会话将立即失效。
        </p>
        <form
          onSubmit={handleChangeMyPassword}
          className="mt-3.5 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-4"
        >
          <input
            required
            type="password"
            autoComplete="current-password"
            placeholder="当前密码"
            value={curPwd}
            onChange={(e) => setCurPwd(e.target.value)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-indigo-500"
          />
          <input
            required
            minLength={8}
            type="password"
            autoComplete="new-password"
            placeholder="新密码（至少 8 位）"
            value={newPwd}
            onChange={(e) => setNewPwd(e.target.value)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-indigo-500"
          />
          <input
            required
            minLength={8}
            type="password"
            autoComplete="new-password"
            placeholder="再次确认新密码"
            value={confirmPwd}
            onChange={(e) => setConfirmPwd(e.target.value)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={pwdSaving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {pwdSaving ? "提交中..." : "更新密码"}
          </button>
        </form>
      </section>

      {/* Team Members */}
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Shield className="h-4 w-4 text-indigo-400" />
            团队成员列表 ({users.length})
          </h2>
          {!isAdmin && (
            <span className="text-[11px] text-[var(--text-muted)]">仅管理员可增改成员角色、重置密码与停用账号</span>
          )}
        </div>

        <div className="mt-4 divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)]">
          {users.map((u) => (
            <div
              key={u.id}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs",
                u.isDisabled && "bg-[var(--bg-subtle)]/50 opacity-65"
              )}
            >
              <div className="flex items-center gap-3">
                <Avatar name={u.name} color={u.avatarColor} size="md" />
                <div>
                  <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    <span>{u.name}</span>
                    <span className="font-normal text-[var(--text-muted)]">· {u.title}</span>
                    {u.isDisabled && (
                      <span className="rounded border border-rose-500/35 bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300">
                        已停用
                      </span>
                    )}
                  </div>
                  <div className="font-mono-code text-[11px] text-[var(--text-muted)]">{u.email}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--text-muted)]">日产能</span>
                  <input
                    disabled={!isAdmin || u.isDisabled}
                    type="number"
                    min="0.5"
                    max="24"
                    step="0.5"
                    value={capacityDrafts[u.id] ?? String(u.dailyCapacityHours)}
                    onChange={(e) =>
                      setCapacityDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                    }
                    onBlur={() => {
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
                    className="w-14 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 font-mono-code text-xs outline-none disabled:opacity-60"
                  />
                  <span className="text-[11px] text-[var(--text-muted)]">h</span>
                </div>

                <select
                  disabled={!isAdmin || u.id === currentUser.id || u.isDisabled}
                  value={u.role}
                  onChange={(e) => void handleUpdateMember(u.id, { role: e.target.value })}
                  className="w-36 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-xs outline-none disabled:opacity-60"
                >
                  <option value="ADMIN">ADMIN (管理员)</option>
                  <option value="MEMBER">MEMBER (开发成员)</option>
                  <option value="VIEWER">VIEWER (只读访客)</option>
                </select>

                {isAdmin && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(u);
                        setResetNewPwd("");
                      }}
                      title="重置密码"
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <KeyRound className="h-3 w-3" />
                      重置密码
                    </button>

                    {u.id !== currentUser.id && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleUpdateMember(u.id, { disabled: !u.isDisabled })
                        }
                        title={u.isDisabled ? "重新启用账号" : "停用账号并吊销所有会话和令牌"}
                        className={cn(
                          "inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px]",
                          u.isDisabled
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                            : "border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                        )}
                      >
                        {u.isDisabled ? (
                          <>
                            <RotateCcw className="h-3 w-3" />
                            启用
                          </>
                        ) : (
                          <>
                            <Ban className="h-3 w-3" />
                            停用
                          </>
                        )}
                      </button>
                    )}

                    {u.canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteUserTarget(u)}
                        title="物理删除无历史记录账号"
                        className="rounded border border-rose-500/35 p-1 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {isAdmin && (
          <form
            onSubmit={handleAddMember}
            className="mt-4 grid grid-cols-2 gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5 text-xs md:grid-cols-7"
          >
            <input
              required
              placeholder="姓名"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            />
            <input
              required
              type="email"
              placeholder="邮箱"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            />
            <input
              placeholder="岗位职责（默认研发）"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1.5 outline-none"
            >
              <option value="MEMBER">MEMBER</option>
              <option value="ADMIN">ADMIN</option>
              <option value="VIEWER">VIEWER</option>
            </select>
            <input
              required
              type="number"
              min="0.5"
              max="24"
              step="0.5"
              title="每日标准产能(h)"
              placeholder="日产能h"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1.5 font-mono-code outline-none"
            />
            <input
              required
              minLength={8}
              type="password"
              placeholder="初始密码（≥8位）"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
            >
              <UserPlus className="h-3.5 w-3.5" />
              新增成员
            </button>
          </form>
        )}
      </section>

      {/* Project Workflow Status Columns */}
      {workspace && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            当前项目看板状态列（{workspace.project.name}）
          </h2>
          <div className="mt-3 space-y-2">
            {workspace.statuses.map((s, idx) => {
              const isEditing = editingStatus?.id === s.id;
              return (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3.5 py-2 text-xs"
                >
                  {isEditing ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        type="color"
                        value={editingStatus.color}
                        onChange={(e) =>
                          setEditingStatus({ ...editingStatus, color: e.target.value })
                        }
                        className="h-7 w-9 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5"
                      />
                      <input
                        value={editingStatus.name}
                        onChange={(e) =>
                          setEditingStatus({ ...editingStatus, name: e.target.value })
                        }
                        className="min-w-[140px] flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 outline-none focus:border-indigo-500"
                      />
                      <select
                        value={editingStatus.category}
                        onChange={(e) =>
                          setEditingStatus({
                            ...editingStatus,
                            category: e.target.value as StatusCategory,
                          })
                        }
                        className="rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 outline-none"
                      >
                        <option value="BACKLOG">BACKLOG</option>
                        <option value="TODO">TODO</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="REVIEW">REVIEW</option>
                        <option value="DONE">DONE</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleSaveStatusEdit()}
                        className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 font-medium text-white hover:bg-indigo-500"
                      >
                        <Check className="h-3.5 w-3.5" />
                        保存
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingStatus(null)}
                        className="rounded border border-[var(--border-strong)] p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        <span className="font-medium text-[var(--text-primary)]">{s.name}</span>
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)]">
                          {s.category}
                        </span>
                        {s.isDefault && (
                          <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] text-indigo-600 dark:text-indigo-300">
                            默认列
                          </span>
                        )}
                      </div>
                      {isAdmin && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void handleMoveStatus(idx, -1)}
                            title="上移"
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === workspace.statuses.length - 1}
                            onClick={() => void handleMoveStatus(idx, 1)}
                            title="下移"
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingStatus({
                                id: s.id,
                                name: s.name,
                                category: s.category,
                                color: s.color,
                              })
                            }
                            title="编辑状态列"
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={workspace.statuses.length <= 1}
                            onClick={() => setDeleteStatusTarget(s)}
                            title={
                              workspace.statuses.length <= 1
                                ? "项目至少保留 1 个状态列"
                                : "删除状态列"
                            }
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-400 disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {isAdmin && (
            <form onSubmit={handleAddStatus} className="mt-3 flex flex-wrap gap-2 text-xs">
              <input
                required
                value={stName}
                onChange={(e) => setStName(e.target.value)}
                placeholder="新增状态列名称..."
                className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none"
              />
              <select
                value={stCat}
                onChange={(e) => setStCat(e.target.value as StatusCategory)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
              >
                <option value="BACKLOG">BACKLOG (待规划)</option>
                <option value="TODO">TODO (待开始)</option>
                <option value="IN_PROGRESS">IN_PROGRESS (进行中)</option>
                <option value="REVIEW">REVIEW (评审/测试)</option>
                <option value="DONE">DONE (计入完成率)</option>
              </select>
              <input
                type="color"
                value={stColor}
                onChange={(e) => setStColor(e.target.value)}
                className="h-8 w-10 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" />
                添加状态
              </button>
            </form>
          )}
        </section>
      )}

      {/* System Version & Upgrade Center (ADMIN only) */}
      {isAdmin && (
        <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Download className="h-4 w-4 text-indigo-500" />
                系统版本与安全升级
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                查看当前运行版本、检测 GitHub Releases 新版本，并通过宿主机安全脚本完成自动备份与可回滚升级。
              </p>
            </div>
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void loadSystemVersion(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", checkingUpdate && "animate-spin")} />
              {checkingUpdate ? "正在检查..." : "检查新版本"}
            </button>
          </div>

          {versionInfo ? (
            <div className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">当前运行版本</div>
                  <div className="mt-1 flex items-center gap-2 font-mono-code text-sm font-semibold text-[var(--text-primary)]">
                    <span>v{versionInfo.current.version}</span>
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--text-secondary)]">
                      {versionInfo.current.commitSha}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">版本状态</div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs font-medium">
                    {versionInfo.release.status === "update_available" ? (
                      <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                        <Sparkles className="h-3.5 w-3.5" />
                        可升级至 v{versionInfo.release.latestVersion}
                      </span>
                    ) : versionInfo.release.status === "up_to_date" ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <Check className="h-3.5 w-3.5" />
                        已是最新版本
                      </span>
                    ) : (
                      <span className="text-[var(--text-secondary)]">
                        {versionInfo.release.status === "no_release"
                          ? "暂无正式 Release"
                          : versionInfo.release.status === "rate_limited"
                            ? "API 频次受限"
                            : "离线或暂不可达"}
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">开源仓库与发行版</div>
                  <div className="mt-1 flex items-center gap-2">
                    <a
                      href={versionInfo.release.releaseUrl ?? `${versionInfo.current.repoUrl}/releases`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono-code text-xs text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      {versionInfo.current.repo}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

              <div
                className={cn(
                  "rounded-lg border px-3.5 py-2.5 text-xs",
                  versionInfo.release.status === "update_available"
                    ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-800 dark:text-indigo-200"
                    : versionInfo.release.status === "up_to_date"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                      : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{versionInfo.release.message}</span>
                  {versionInfo.current.buildTime && (
                    <span className="font-mono-code text-[10px] opacity-75">
                      构建于 {versionInfo.current.buildTime}
                    </span>
                  )}
                </div>
                {versionInfo.release.status === "update_available" &&
                  versionInfo.release.releaseNotes && (
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-sans text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {versionInfo.release.releaseNotes}
                    </pre>
                  )}
              </div>

              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--text-primary)]">
                    服务器一键安全升级命令（升级前自动备份数据库并保留上一版镜像，支持随时回滚）
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(() => {
                      const targetTag =
                        versionInfo.release.status === "update_available" &&
                        versionInfo.release.latestVersion
                          ? ` v${versionInfo.release.latestVersion}`
                          : "";
                      const upgradeCmd = `./deploy/upgrade.sh${targetTag}`;
                      const rollbackCmd = `./deploy/upgrade.sh --rollback`;
                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => void copyUpgradeCommand("upgrade", upgradeCmd)}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {copiedCmd === "upgrade" ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            复制升级命令
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyUpgradeCommand("rollback", rollbackCmd)}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {copiedCmd === "rollback" ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <RotateCcw className="h-3 w-3" />
                            )}
                            复制回滚命令
                          </button>
                        </>
                      );
                    })()}
                  </div>
                </div>
                <pre className="mt-2 overflow-x-auto rounded-md bg-[var(--bg-sidebar)] px-3 py-2 font-mono-code text-[11px] text-[var(--text-primary)]">
                  {versionInfo.release.status === "update_available" &&
                  versionInfo.release.latestVersion
                    ? `./deploy/upgrade.sh v${versionInfo.release.latestVersion}`
                    : "./deploy/upgrade.sh"}
                </pre>
                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                  出于容器安全最小权限原则，Web 容器不挂载宿主机 docker.sock；在服务器部署目录执行上述脚本即可零配置完成自动备份、滚动更新与健康检查。
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-3 text-xs text-[var(--text-muted)]">正在读取当前版本信息...</div>
          )}
        </section>
      )}

      {/* Admin Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`重置成员密码 · ${resetTarget?.name ?? ""}`}
        subtitle="重置后该成员在所有设备上的既有登录态都会立即失效。"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAdminResetPassword} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block text-[var(--text-secondary)]">新密码（至少 8 位）</label>
            <input
              required
              minLength={8}
              type="password"
              autoFocus
              value={resetNewPwd}
              onChange={(e) => setResetNewPwd(e.target.value)}
              placeholder="输入新的临时或正式密码"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-indigo-500"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-500"
            >
              确认重置密码
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Unused User Confirmation Modal */}
      <Modal
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        title={`确认删除账号「${deleteUserTarget?.name ?? ""}」`}
        subtitle="该账号暂无任何历史任务、工时或操作日志，可安全物理删除。"
        maxWidth="max-w-md"
      >
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={() => setDeleteUserTarget(null)}
            className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDeleteUser()}
            className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-medium text-white hover:bg-rose-500"
          >
            确认物理删除
          </button>
        </div>
      </Modal>

      {/* Delete Workflow Status Confirmation Modal */}
      <Modal
        open={Boolean(deleteStatusTarget)}
        onClose={() => setDeleteStatusTarget(null)}
        title={`确认删除状态列「${deleteStatusTarget?.name ?? ""}」`}
        subtitle="若该状态列下无任务，删除后会自动清理关联的 Git 流转规则引用。"
        maxWidth="max-w-md"
      >
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={() => setDeleteStatusTarget(null)}
            className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDeleteStatus()}
            className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-medium text-white hover:bg-rose-500"
          >
            确认删除
          </button>
        </div>
      </Modal>
    </div>
  );
}
