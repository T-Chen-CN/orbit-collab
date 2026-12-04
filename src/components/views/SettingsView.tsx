"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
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
  Shield,
  Sparkles,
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
  Select,
  Spinner,
  Text,
} from "@/design-system";
import { authApi, projectsApi, systemApi, usersApi } from "@/client/api";
import { cn } from "@/shared/utils";
import {
  ProjectWorkspaceData,
  SystemVersionPayload,
  ToastItem,
  UserRole,
  UserSummary,
  WorkflowStatusItem,
} from "@/shared/types/orbit";

type StatusCategory = WorkflowStatusItem["category"];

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

  // Admin system version & update checker state
  const [versionInfo, setVersionInfo] = useState<SystemVersionPayload | null>(null);
  const [versionError, setVersionError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const versionAbortRef = useRef<AbortController | null>(null);
  const versionSeqRef = useRef(0);
  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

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

  async function handleChangeMyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPwd !== confirmPwd) {
      onToast({ title: "两次输入的新密码不一致", variant: "error" });
      return;
    }
    setPwdSaving(true);
    try {
      await authApi.changePassword({ currentPassword: curPwd, newPassword: newPwd });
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

  return (
    <FadeIn className="mx-auto max-w-[1100px] space-y-6 px-6 py-6">
      <PageHeader
        title="个人安全、团队成员与工作流设置"
        description="成员角色同时作为网页端权限与个人 MCP Token 的最高权限上限；修改密码或停用账号会立即吊销既有登录会话。"
      />

      {/* Personal Account & Password Security */}
      <Card padding="md">
        <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
          <Lock className="h-4 w-4 text-fg-muted" />
          修改当前账号密码（{currentUser.email}）
        </h2>
        <Text variant="caption" tone="muted" className="mt-1">
          密码至少需要 8 位字符。修改成功后当前浏览器保持登录，其他设备的旧会话立即失效。
        </Text>
        <form
          onSubmit={handleChangeMyPassword}
          className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-4"
        >
          <Input
            required
            type="password"
            autoComplete="current-password"
            placeholder="当前密码"
            value={curPwd}
            onChange={(e) => setCurPwd(e.target.value)}
          />
          <Input
            required
            minLength={8}
            type="password"
            autoComplete="new-password"
            placeholder="新密码（至少 8 位）"
            value={newPwd}
            onChange={(e) => setNewPwd(e.target.value)}
          />
          <Input
            required
            minLength={8}
            type="password"
            autoComplete="new-password"
            placeholder="再次确认新密码"
            value={confirmPwd}
            onChange={(e) => setConfirmPwd(e.target.value)}
          />
          <Button type="submit" variant="primary" size="md" loading={pwdSaving}>
            {!pwdSaving && <KeyRound className="h-3.5 w-3.5" />}
            <span>{pwdSaving ? "提交中..." : "更新密码"}</span>
          </Button>
        </form>
      </Card>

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
                <Avatar name={u.name} color={u.avatarColor} size="md" />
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
                系统版本与安全升级
              </h3>
              <Text variant="caption" tone="secondary" className="mt-0.5">
                查看当前运行版本、检测 GitHub Releases 新版本，并通过宿主机脚本完成自动备份与可回滚升级。
              </Text>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={checkingUpdate}
              onClick={() => void loadSystemVersion(true)}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", checkingUpdate && "animate-spin")} />
              <span>{checkingUpdate ? "正在检查..." : "检查新版本"}</span>
            </Button>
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
                </div>

                <div className="p-3.5">
                  <Text variant="caption" tone="muted">
                    版本状态
                  </Text>
                  <div className="mt-1 flex items-center gap-1.5 text-caption font-medium">
                    {versionInfo.release.status === "update_available" ? (
                      <span className="inline-flex items-center gap-1 text-accent">
                        <Sparkles className="h-3.5 w-3.5" />
                        可升级至 v{versionInfo.release.latestVersion}
                      </span>
                    ) : versionInfo.release.status === "up_to_date" ? (
                      <span className="inline-flex items-center gap-1 text-success">
                        <Check className="h-3.5 w-3.5" />
                        已是最新版本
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
                </div>

                <div className="p-3.5">
                  <Text variant="caption" tone="muted">
                    开源仓库
                  </Text>
                  <div className="mt-1 flex items-center gap-2">
                    <a
                      href={versionInfo.release.releaseUrl ?? `${versionInfo.current.repoUrl}/releases`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono-code text-caption text-accent hover:underline"
                    >
                      {versionInfo.current.repo}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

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
                  {versionInfo.current.buildTime && (
                    <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                      构建于 {versionInfo.current.buildTime}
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

              <div className="rounded-card border border-hairline bg-sidebar p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Text as="span" variant="caption" className="font-medium">
                    服务器一键安全升级命令（自动备份数据库并保留上一版镜像）
                  </Text>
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
                        </>
                      );
                    })()}
                  </div>
                </div>
                <pre className="mt-2 overflow-x-auto rounded-control border border-hairline bg-surface px-3 py-2 font-mono-code text-caption text-fg">
                  {versionInfo.release.status === "update_available" &&
                  versionInfo.release.latestVersion
                    ? `./deploy/upgrade.sh v${versionInfo.release.latestVersion}`
                    : "./deploy/upgrade.sh"}
                </pre>
                <Text variant="caption" tone="muted" className="mt-1.5">
                  出于容器安全最小权限原则，Web 容器不挂载宿主机 docker.sock；在宿主机部署目录执行脚本即可完成自动备份、滚动更新与健康检查。
                </Text>
              </div>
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
    </FadeIn>
  );
}
