"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import {
  ArrowUpRight,
  Bot,
  Camera,
  Check,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  RotateCcw,
  Save,
  Shield,
  Sun,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { authApi, mcpApi } from "@/client/api";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FadeIn,
  Field,
  Heading,
  Input,
  PageHeader,
  SegmentedControl,
  Spinner,
  Text,
} from "@/design-system";
import type { ActiveTab, McpTokenItem, ToastItem, UserSummary } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

type ThemePref = "light" | "dark" | "system";

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "尚未使用";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "尚未使用";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const AVATAR_COLOR_SWATCHES = [
  { hex: "#0071e3", label: "晴空蓝" },
  { hex: "#5856d6", label: "靛青紫" },
  { hex: "#6366f1", label: "星轨蓝紫" },
  { hex: "#af52de", label: "兰花紫" },
  { hex: "#ec4899", label: "玫瑰粉" },
  { hex: "#e11d48", label: "绯红" },
  { hex: "#ea580c", label: "琥珀橙" },
  { hex: "#248a3d", label: "森林绿" },
  { hex: "#0d9488", label: "青黛" },
  { hex: "#52525b", label: "石墨灰" },
] as const;

const MAX_UPLOAD_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_OUTPUT_BASE64_BYTES = 240 * 1024;

function getRoleMeta(role: UserSummary["role"]): {
  label: string;
  tone: "accent" | "neutral" | "info";
} {
  if (role === "ADMIN") return { label: "管理员 · ADMIN", tone: "accent" };
  if (role === "MEMBER") return { label: "开发成员 · MEMBER", tone: "info" };
  return { label: "只读访客 · VIEWER", tone: "neutral" };
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return 0;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.ceil((base64.length * 3) / 4);
}

/**
 * Center-crops any uploaded PNG/JPG/WebP image into a crisp 256×256 square
 * compressed to WebP (or JPEG fallback) so it fits comfortably under 256KB.
 */
async function processAvatarFile(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("仅支持 PNG、JPG 或 WebP 格式的图片");
  }
  if (file.size > MAX_UPLOAD_SOURCE_BYTES) {
    throw new Error("原始图片不能超过 10MB");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("无法解析该图片文件，请更换其他图片"));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (!side || side <= 0) {
      throw new Error("图片尺寸无效");
    }
    const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);

    const canvas = document.createElement("canvas");
    const targetSize = 256;
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("浏览器不支持图片裁切，请更换现代浏览器");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    // Prefer crisp WebP; gracefully fall back to JPEG if browser cannot encode WebP
    const qualities = [0.88, 0.78, 0.65];
    for (const q of qualities) {
      const webp = canvas.toDataURL("image/webp", q);
      if (webp.startsWith("data:image/webp;base64,") && estimateDataUrlBytes(webp) <= MAX_OUTPUT_BASE64_BYTES) {
        return webp;
      }
      const jpeg = canvas.toDataURL("image/jpeg", q);
      if (jpeg.startsWith("data:image/jpeg;base64,") && estimateDataUrlBytes(jpeg) <= MAX_OUTPUT_BASE64_BYTES) {
        return jpeg;
      }
    }

    throw new Error("压缩后的头像体积仍超过限制，请选择更轻量的图片");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function ProfileView({
  currentUser,
  onProfileUpdated,
  onNavigateTab,
  onLogout,
  onToast,
}: {
  currentUser: UserSummary;
  onProfileUpdated: (user: UserSummary) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onLogout: () => Promise<void> | void;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [themeMounted, setThemeMounted] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [draftName, setDraftName] = useState(currentUser.name);
  const [draftTitle, setDraftTitle] = useState(currentUser.title);
  const [draftColor, setDraftColor] = useState(currentUser.avatarColor);
  const [draftAvatarUrl, setDraftAvatarUrl] = useState<string | null>(
    currentUser.avatarUrl ?? null
  );
  const [processingAvatar, setProcessingAvatar] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);

  // Password change state
  const [curPwd, setCurPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);

  // Authorized personal AI / MCP clients
  const [myTokens, setMyTokens] = useState<McpTokenItem[]>([]);
  const [tokensLoading, setTokensLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState<McpTokenItem | null>(null);
  const [revokingToken, setRevokingToken] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setThemeMounted(true);
  }, []);

  const loadMyTokens = useCallback(async (signal?: AbortSignal) => {
    setTokensLoading(true);
    try {
      const res = await mcpApi.listTokens({ signal });
      if (signal?.aborted) return;
      setMyTokens(res.tokens.filter((t) => t.isActive));
    } catch {
      if (signal?.aborted) return;
      setMyTokens([]);
    } finally {
      if (!signal?.aborted) setTokensLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadMyTokens(controller.signal);
    return () => controller.abort();
  }, [currentUser.id, loadMyTokens]);

  // Keep form synced when switching logged-in account
  useEffect(() => {
    setDraftName(currentUser.name);
    setDraftTitle(currentUser.title);
    setDraftColor(currentUser.avatarColor);
    setDraftAvatarUrl(currentUser.avatarUrl ?? null);
  }, [
    currentUser.id,
    currentUser.name,
    currentUser.title,
    currentUser.avatarColor,
    currentUser.avatarUrl,
  ]);

  const normalizedName = draftName.trim();
  const normalizedTitle = draftTitle.trim();
  const isDirty =
    normalizedName !== currentUser.name ||
    normalizedTitle !== currentUser.title ||
    draftColor.toLowerCase() !== currentUser.avatarColor.toLowerCase() ||
    (draftAvatarUrl ?? null) !== (currentUser.avatarUrl ?? null);

  const roleMeta = getRoleMeta(currentUser.role);

  async function handleSelectAvatarFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setProcessingAvatar(true);
    try {
      const processed = await processAvatarFile(file);
      setDraftAvatarUrl(processed);
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "处理头像失败",
        variant: "error",
      });
    } finally {
      setProcessingAvatar(false);
    }
  }

  function handleResetProfileDraft() {
    setDraftName(currentUser.name);
    setDraftTitle(currentUser.title);
    setDraftColor(currentUser.avatarColor);
    setDraftAvatarUrl(currentUser.avatarUrl ?? null);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (profileSaving || !isDirty) return;
    if (!normalizedName) {
      onToast({ title: "请输入显示名称", variant: "error" });
      return;
    }
    if (!normalizedTitle) {
      onToast({ title: "请输入职位或头衔", variant: "error" });
      return;
    }

    setProfileSaving(true);
    try {
      const res = await authApi.updateProfile({
        name: normalizedName,
        title: normalizedTitle,
        avatarColor: draftColor,
        avatarUrl: draftAvatarUrl,
      });
      onProfileUpdated(res.user);
      onToast({
        title: "个人资料已更新",
        description: "头像与名称已同步至工作台各视图",
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "保存资料失败",
        variant: "error",
      });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleChangeMyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (pwdSaving) return;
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
        description: "当前浏览器保持登录，其他设备的旧会话已自动失效",
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "修改密码失败",
        variant: "error",
      });
    } finally {
      setPwdSaving(false);
    }
  }

  async function handleConfirmRevokeToken() {
    if (!revokeTarget || revokingToken) return;
    setRevokingToken(true);
    try {
      await mcpApi.revokeToken(revokeTarget.id);
      setMyTokens((prev) => prev.filter((t) => t.id !== revokeTarget.id));
      onToast({
        title: `已吊销「${revokeTarget.name}」的授权`,
        description: "该 AI 客户端已无法继续访问你的 Orbit 工作台",
        variant: "success",
      });
      setRevokeTarget(null);
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "吊销授权失败",
        variant: "error",
      });
    } finally {
      setRevokingToken(false);
    }
  }

  async function handleLogoutClick() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }

  const activeThemePref: ThemePref =
    themeMounted && (theme === "light" || theme === "dark" || theme === "system")
      ? theme
      : "light";

  return (
    <FadeIn className="mx-auto max-w-[820px] space-y-6 px-6 py-8 md:px-8">
      <PageHeader
        title="个人主页"
        description="自定义头像与显示名称、设置外观偏好，并管理当前账号的登录密码与 AI 授权连接。"
      />

      {/* Profile Identity & Avatar Customization */}
      <Card padding="lg">
        <form onSubmit={handleSaveProfile} className="space-y-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            {/* Live Avatar Preview with Upload Trigger */}
            <div className="relative w-fit shrink-0">
              <Avatar
                name={normalizedName || currentUser.name}
                color={draftColor}
                src={draftAvatarUrl}
                size="xl"
              />
              <button
                type="button"
                disabled={processingAvatar}
                onClick={() => fileInputRef.current?.click()}
                title="上传自定义头像"
                aria-label="上传自定义头像"
                className="absolute -bottom-1 -right-1 inline-flex h-7 w-7 items-center justify-center rounded-pill border border-hairline bg-elevated text-fg shadow-ds-sm transition-colors duration-[var(--duration-fast)] hover:border-strong hover:text-accent disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleSelectAvatarFile(e)}
                className="hidden"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Heading as="h2" level="section">
                  {normalizedName || currentUser.name}
                </Heading>
                <Badge tone={roleMeta.tone} size="xs">
                  {roleMeta.label}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-fg-muted">
                <span className="inline-flex items-center gap-1.5 font-mono-code">
                  <Mail className="h-3.5 w-3.5" />
                  {currentUser.email}
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono-code">
                  <Shield className="h-3.5 w-3.5" />
                  每日标准产能 {currentUser.dailyCapacityHours}h
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  loading={processingAvatar}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {!processingAvatar && <Camera className="h-3.5 w-3.5" />}
                  <span>{draftAvatarUrl ? "更换图片" : "上传头像图片"}</span>
                </Button>
                {draftAvatarUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setDraftAvatarUrl(null)}
                    className="text-fg-muted hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>移除图片</span>
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Letter Avatar Accent Color Picker */}
          <div className="space-y-2 border-t border-hairline pt-5">
            <div className="flex items-center justify-between gap-2">
              <Text variant="label" className="font-medium">
                默认文字头像配色
              </Text>
              <Text as="span" variant="caption" tone="muted">
                {draftAvatarUrl ? "移除图片后将自动使用所选配色" : "选择你在各看板与排期中的专属标识色"}
              </Text>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {AVATAR_COLOR_SWATCHES.map((sw) => {
                const selected = draftColor.toLowerCase() === sw.hex;
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    title={sw.label}
                    aria-label={`选择头像配色 ${sw.label}`}
                    aria-pressed={selected}
                    onClick={() => setDraftColor(sw.hex)}
                    style={{ backgroundColor: sw.hex }}
                    className={cn(
                      "flex h-7 w-7 items-center justify-center rounded-pill text-white transition-transform duration-[var(--duration-fast)] hover:scale-105",
                      selected && "ring-2 ring-fg ring-offset-2 ring-offset-surface"
                    )}
                  >
                    {selected && <Check className="h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editable Identity Fields */}
          <div className="grid grid-cols-1 gap-4 border-t border-hairline pt-5 sm:grid-cols-2">
            <Field label="显示名称" required>
              <Input
                required
                maxLength={60}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="输入你在团队中的显示名称"
              />
            </Field>
            <Field label="职位 / 头衔" required>
              <Input
                required
                maxLength={60}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="例如：技术负责人、前端工程师"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
            <span className="inline-flex items-center gap-1.5 text-caption text-fg-muted">
              <UserIcon className="h-3.5 w-3.5" />
              {isDirty ? "有尚未保存的更改" : "个人资料已为最新状态"}
            </span>
            <div className="flex items-center gap-2">
              {isDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={profileSaving}
                  onClick={handleResetProfileDraft}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>放弃修改</span>
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={profileSaving}
                disabled={!isDirty || profileSaving}
              >
                {!profileSaving && <Save className="h-3.5 w-3.5" />}
                <span>{profileSaving ? "保存中..." : "保存资料"}</span>
              </Button>
            </div>
          </div>
        </form>
      </Card>

      {/* Appearance Preferences */}
      <Card padding="lg">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
              {themeMounted && resolvedTheme === "dark" ? (
                <Moon className="h-4 w-4 text-fg-muted" />
              ) : (
                <Sun className="h-4 w-4 text-fg-muted" />
              )}
              外观偏好
            </h2>
            <Text variant="caption" tone="muted">
              {activeThemePref === "system"
                ? `当前跟随操作系统外观（${resolvedTheme === "dark" ? "深色" : "浅色"}）`
                : activeThemePref === "dark"
                  ? "深色模式 · Apple Obsidian"
                  : "浅色模式 · Apple Clarity"}
            </Text>
          </div>

          <SegmentedControl
            size="sm"
            ariaLabel="外观主题偏好"
            value={activeThemePref}
            onChange={(val) => setTheme(val)}
            options={[
              { value: "light", label: "浅色", icon: <Sun className="h-3.5 w-3.5" /> },
              { value: "dark", label: "深色", icon: <Moon className="h-3.5 w-3.5" /> },
              { value: "system", label: "跟随系统", icon: <Monitor className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>
      </Card>

      {/* Account Security: Change Password */}
      <Card padding="lg">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
            <Lock className="h-4 w-4 text-fg-muted" />
            修改登录密码
          </h2>
          <Text variant="caption" tone="muted">
            密码至少需要 8 位字符。修改成功后当前浏览器保持登录，其他设备的既有登录会话会立即失效。
          </Text>
        </div>

        <form onSubmit={handleChangeMyPassword} className="mt-5 space-y-4">
          <Field label="当前密码" required>
            <Input
              required
              type="password"
              autoComplete="current-password"
              placeholder="输入当前登录密码"
              value={curPwd}
              onChange={(e) => setCurPwd(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="新密码" required>
              <Input
                required
                minLength={8}
                type="password"
                autoComplete="new-password"
                placeholder="至少 8 位字符"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
              />
            </Field>
            <Field label="确认新密码" required>
              <Input
                required
                minLength={8}
                type="password"
                autoComplete="new-password"
                placeholder="再次输入新密码"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
              />
            </Field>
          </div>

          <div className="flex justify-end border-t border-hairline pt-4">
            <Button type="submit" variant="primary" size="sm" loading={pwdSaving}>
              {!pwdSaving && <KeyRound className="h-3.5 w-3.5" />}
              <span>{pwdSaving ? "更新中..." : "更新密码"}</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* Authorized AI Clients (Personal OAuth 2.1 MCP Connections) */}
      <Card padding="lg">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
              <Bot className="h-4 w-4 text-fg-muted" />
              已授权的 AI 客户端
              {!tokensLoading && (
                <Badge tone="neutral" size="xs" className="font-mono-code">
                  {myTokens.length}
                </Badge>
              )}
            </h2>
            <Text variant="caption" tone="muted">
              以你当前账号身份通过 OAuth 2.1 授权接入的编程助手与桌面端插件，可随时在此一键吊销。
            </Text>
          </div>

          <Button variant="ghost" size="xs" onClick={() => onNavigateTab("mcp")}>
            <span>前往 AI 插件中心</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="mt-4">
          {tokensLoading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-caption text-fg-muted">
              <Spinner size="sm" />
              <span>正在读取已授权连接...</span>
            </div>
          ) : myTokens.length === 0 ? (
            <div className="rounded-control bg-subtle px-4 py-5 text-center text-caption text-fg-muted">
              当前没有活跃的 AI 客户端授权连接。如需接入 Claude Code、Cursor 或 Antigravity，可点击右上角前往「AI 插件中心」。
            </div>
          ) : (
            <div className="divide-y divide-hairline overflow-hidden rounded-control border border-hairline">
              {myTokens.map((tok) => (
                <div
                  key={tok.id}
                  className="flex flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Text as="span" variant="label" className="truncate font-semibold">
                        {tok.name}
                      </Text>
                      <Text as="span" variant="mono" tone="muted" className="text-micro">
                        {tok.tokenPrefix}…
                      </Text>
                      {tok.scopes.map((sc) => (
                        <Badge key={sc} tone="neutral" size="xs" className="font-mono-code">
                          {sc}
                        </Badge>
                      ))}
                    </div>
                    <Text variant="micro" tone="muted" className="font-mono-code">
                      授权于 {formatShortTime(tok.createdAt)} · 最近使用 {formatShortTime(tok.lastUsedAt)}
                    </Text>
                  </div>

                  <Button
                    variant="subtle"
                    size="xs"
                    onClick={() => setRevokeTarget(tok)}
                    className="text-fg-secondary hover:not-disabled:border-danger-border hover:not-disabled:text-danger"
                  >
                    吊销授权
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* Session & Quick Logout */}
      <Card padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Text variant="label" className="font-medium">
              当前登录会话
            </Text>
            <Text variant="caption" tone="muted" className="truncate">
              已登录为 {currentUser.name}（{currentUser.email}）
            </Text>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={loggingOut}
            onClick={() => void handleLogoutClick()}
            className="border-hairline text-fg-secondary hover:not-disabled:border-danger-border hover:not-disabled:text-danger"
          >
            {!loggingOut && <LogOut className="h-3.5 w-3.5" />}
            <span>{loggingOut ? "退出中..." : "退出登录"}</span>
          </Button>
        </div>
      </Card>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => {
          if (!revokingToken) setRevokeTarget(null);
        }}
        onConfirm={() => void handleConfirmRevokeToken()}
        title="吊销 AI 客户端授权？"
        description={
          revokeTarget
            ? `吊销后「${revokeTarget.name}」的访问令牌与刷新令牌将立即失效，后续如需继续使用需重新进行 OAuth 授权。`
            : ""
        }
        confirmLabel="确认吊销"
        variant="danger"
        loading={revokingToken}
      />
    </FadeIn>
  );
}
