"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Avatar, OrbitLogoMark } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { ProjectSummary, UserSummary } from "@/types/orbit";

interface DemoUser {
  id: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  role: string;
}

export function OAuthConsentCard({
  mode,
  pkceParams,
  initialDeviceCode,
}: {
  mode: "pkce" | "device";
  pkceParams?: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    state: string;
  };
  initialDeviceCode?: string;
}) {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<UserSummary | null>(null);
  const [demoUsers, setDemoUsers] = useState<DemoUser[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);

  // Never prefill credentials in production or demo
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [error, setError] = useState("");

  // Request metadata (strictly validated on server before enabling Approve/Deny redirect)
  const [clientName, setClientName] = useState("MCP AI Agent");
  const [pkceValidationChecked, setPkceValidationChecked] = useState(mode !== "pkce");
  const [pkceBlockReason, setPkceBlockReason] = useState<string | null>(null);
  const [verifiedRedirectUri, setVerifiedRedirectUri] = useState<string | null>(null);

  const [deviceCodeInput, setDeviceCodeInput] = useState(initialDeviceCode ?? "");
  const [deviceInfo, setDeviceInfo] = useState<{
    userCode: string;
    clientName: string;
    status: string;
    requestedScopes: string[];
  } | null>(null);

  // Consent selections
  const [allowWrite, setAllowWrite] = useState(true);
  const [allowAdmin, setAllowAdmin] = useState(false);
  const [onlyAssignedToSelf, setOnlyAssignedToSelf] = useState(true);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [doneState, setDoneState] = useState<"approved" | "denied" | null>(null);

  const loadSessionAndProjects = useCallback(async () => {
    try {
      const me = await apiFetch<{
        user: UserSummary | null;
        demoUsers: DemoUser[];
        needsSetup?: boolean;
      }>("/api/auth/me");
      setNeedsSetup(Boolean(me.needsSetup));
      setUser(me.user);
      setDemoUsers(me.demoUsers);
      if (me.user) {
        setAllowWrite(me.user.role !== "VIEWER");
        setAllowAdmin(false);
        setOnlyAssignedToSelf(me.user.role === "MEMBER");
        const proj = await apiFetch<{ projects: ProjectSummary[] }>("/api/projects");
        setProjects(proj.projects);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const lookupDevice = useCallback(async (code: string) => {
    if (!code.trim()) return;
    setError("");
    try {
      const res = await apiFetch<{
        device: {
          userCode: string;
          clientName: string;
          status: string;
          requestedScopes: string[];
        };
      }>(`/api/oauth/device?code=${encodeURIComponent(code.trim().toUpperCase())}`);
      setDeviceInfo(res.device);
      setClientName(res.device.clientName);
    } catch (err) {
      setDeviceInfo(null);
      setError(err instanceof Error ? err.message : "授权码无效或已过期");
    }
  }, []);

  useEffect(() => {
    loadSessionAndProjects();
  }, [loadSessionAndProjects]);

  useEffect(() => {
    if (mode !== "pkce") return;
    if (!pkceParams?.clientId || !pkceParams?.redirectUri || !pkceParams?.codeChallenge) {
      setPkceBlockReason(
        "OAuth 授权参数不完整（缺少 client_id、redirect_uri 或 PKCE code_challenge）。请由 MCP 客户端自动发起连接。"
      );
      setVerifiedRedirectUri(null);
      setPkceValidationChecked(true);
      return;
    }

    const qs = new URLSearchParams({
      client_id: pkceParams.clientId,
      redirect_uri: pkceParams.redirectUri,
    });

    apiFetch<{
      client: { clientId: string; clientName: string } | null;
      redirectUriValid: boolean;
      reason: string | null;
    }>(`/api/oauth/authorize?${qs.toString()}`)
      .then((res) => {
        if (res.client && res.redirectUriValid) {
          setClientName(res.client.clientName);
          setVerifiedRedirectUri(pkceParams.redirectUri);
          setPkceBlockReason(null);
        } else {
          setVerifiedRedirectUri(null);
          setPkceBlockReason(
            res.reason || "未注册的 MCP 客户端或回调地址不合法，出于防开放重定向与 XSS 安全策略已拒绝本次授权。"
          );
        }
      })
      .catch(() => {
        setVerifiedRedirectUri(null);
        setPkceBlockReason("无法校验 MCP 客户端注册状态，请稍后重试。");
      })
      .finally(() => {
        setPkceValidationChecked(true);
      });
  }, [mode, pkceParams?.clientId, pkceParams?.redirectUri, pkceParams?.codeChallenge]);

  useEffect(() => {
    if (mode === "device" && initialDeviceCode) {
      lookupDevice(initialDeviceCode);
    }
  }, [mode, initialDeviceCode, lookupDevice]);

  async function handleLogin(targetEmail: string, targetPassword: string) {
    setLoginLoading(true);
    setError("");
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: targetEmail, password: targetPassword }),
      });
      await loadSessionAndProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleSwitchAccount() {
    await apiFetch("/api/auth/logout", { method: "POST" });
    setUser(null);
  }

  async function handleApprove() {
    if (!user) return;
    setSubmitting(true);
    setError("");

    const scopes: ("read" | "write" | "admin")[] = ["read"];
    if (allowWrite && user.role !== "VIEWER") scopes.push("write");
    if (allowAdmin && user.role === "ADMIN") scopes.push("admin");

    try {
      if (mode === "pkce" && pkceParams && verifiedRedirectUri) {
        const res = await apiFetch<{ redirectUrl: string }>("/api/oauth/authorize", {
          method: "POST",
          body: JSON.stringify({
            clientId: pkceParams.clientId,
            redirectUri: verifiedRedirectUri,
            codeChallenge: pkceParams.codeChallenge,
            codeChallengeMethod: pkceParams.codeChallengeMethod || "S256",
            state: pkceParams.state || null,
            scopes,
            onlyAssignedToSelf,
            allowedProjectIds: selectedProjectIds.length > 0 ? selectedProjectIds : null,
          }),
        });
        window.location.href = res.redirectUrl;
        return;
      }

      if (mode === "device" && deviceInfo) {
        await apiFetch("/api/oauth/device", {
          method: "PATCH",
          body: JSON.stringify({
            userCode: deviceInfo.userCode,
            approve: true,
            scopes,
            onlyAssignedToSelf,
            allowedProjectIds: selectedProjectIds.length > 0 ? selectedProjectIds : null,
          }),
        });
        setDoneState("approved");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "授权失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeny() {
    setSubmitting(true);
    setError("");
    try {
      if (mode === "pkce") {
        // ONLY redirect to a server-verified whitelisted redirect_uri (prevents XSS & open redirect)
        if (verifiedRedirectUri) {
          const u = new URL(verifiedRedirectUri);
          const proto = u.protocol.toLowerCase();
          if (proto === "javascript:" || proto === "data:" || proto === "vbscript:") {
            setDoneState("denied");
            return;
          }
          u.searchParams.set("error", "access_denied");
          if (pkceParams?.state) u.searchParams.set("state", pkceParams.state);
          window.location.href = u.toString();
          return;
        }
        setDoneState("denied");
        return;
      }
      if (mode === "device" && deviceInfo) {
        await apiFetch("/api/oauth/device", {
          method: "PATCH",
          body: JSON.stringify({ userCode: deviceInfo.userCode, approve: false }),
        });
        setDoneState("denied");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setSubmitting(false);
    }
  }

  const pkceInvalid = mode === "pkce" && pkceValidationChecked && Boolean(pkceBlockReason);

  return (
    <div className="orbit-dot-grid flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 py-10">
      <div className="orbit-modal w-full max-w-lg overflow-hidden rounded-2xl">
        {/* Top Brand Bar */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <OrbitLogoMark size="md" />
            <div>
              <div className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                Orbit · MCP 身份授权
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {mode === "pkce" ? "OAuth 2.1 + PKCE 自动回调授权" : "设备码一键授权连接"}
              </div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono-code text-[10.5px] font-medium text-[var(--text-secondary)]">
            <Bot className="h-3 w-3 text-[var(--accent)]" />
            MCP
          </span>
        </div>

        <div className="p-6">
          {loading || !pkceValidationChecked ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              正在检查登录状态与客户端授权参数...
            </div>
          ) : needsSetup ? (
            <div className="space-y-4 py-4 text-center">
              <ShieldAlert className="mx-auto h-10 w-10 text-amber-500" />
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Orbit 工作台尚未完成首次初始化
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  请先前往首页创建首位系统管理员账号，再返回完成 MCP 客户端授权。
                </p>
              </div>
              <Link
                href="/"
                className="orbit-btn-primary inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-medium"
              >
                前往首次初始化
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : pkceInvalid ? (
            <div className="relative overflow-hidden rounded-xl border border-rose-500/25 bg-rose-500/[0.06] py-3.5 pl-4 pr-4 text-xs text-[var(--text-primary)]">
              <span className="absolute inset-y-0 left-0 w-[3px] bg-rose-500" />
              {pkceBlockReason}
            </div>
          ) : doneState === "approved" ? (
            <div className="space-y-3 py-6 text-center">
              <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-500" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                授权成功，Agent 已获取专属 Token
              </h2>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                <strong>{clientName}</strong> 现在已以 <strong>{user?.name}</strong>{" "}
                的权限边界接入 Orbit MCP。你可以关闭此页面并返回 Agent 对话窗口继续协作，随时可在「开放
                MCP 中心」一键吊销。
              </p>
            </div>
          ) : doneState === "denied" ? (
            <div className="space-y-3 py-6 text-center">
              <XCircle className="mx-auto h-11 w-11 text-rose-500" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">已拒绝本次授权</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                不会签发任何 Token，你可以安全关闭此页面。
              </p>
            </div>
          ) : !user ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5 text-xs text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">{clientName}</strong> 请求连接 Orbit
                MCP。请先使用你的 Orbit 账号密码登录以确认身份：
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLogin(email, password);
                }}
                className="space-y-3.5 text-xs"
              >
                <div>
                  <label className="mb-1.5 block font-medium text-[var(--text-primary)]">工作邮箱</label>
                  <input
                    type="email"
                    autoComplete="username"
                    placeholder="name@company.com"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="orbit-input h-9 w-full rounded-lg px-3"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-medium text-[var(--text-primary)]">密码</label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    placeholder="请输入登录密码"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="orbit-input h-9 w-full rounded-lg px-3"
                  />
                </div>
                {error && (
                  <div className="relative overflow-hidden rounded-lg border border-rose-500/25 bg-rose-500/[0.06] py-2 pl-3.5 pr-3 text-xs text-rose-700 dark:text-rose-300">
                    <span className="absolute inset-y-0 left-0 w-[2.5px] bg-rose-500" />
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loginLoading}
                  className="orbit-btn-primary flex h-9 w-full items-center justify-center gap-2 rounded-lg text-[13px] font-medium disabled:opacity-50"
                >
                  {loginLoading ? "登录中..." : "登录并继续授权"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>

              {demoUsers.length > 0 && (
                <div className="border-t border-[var(--border-hairline)] pt-3.5">
                  <div className="mb-2 text-[11px] text-[var(--text-muted)]">
                    本机演示快捷切换角色登录（密码 orbit123）：
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {demoUsers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => handleLogin(u.email, "orbit123")}
                        className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-left text-xs transition-colors hover:border-[var(--border-strong)]"
                      >
                        <Avatar name={u.name} color={u.avatarColor} size="xs" />
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {u.name}
                        </span>
                        <span className="ml-auto font-mono-code text-[10px] text-[var(--text-muted)]">
                          {u.role}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : mode === "device" && !deviceInfo ? (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <Avatar name={user.name} color={user.avatarColor} size="sm" />
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{user.name}</div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {user.role} · {user.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSwitchAccount}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <LogOut className="h-3 w-3" />
                  切换账号
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  lookupDevice(deviceCodeInput);
                }}
                className="space-y-3"
              >
                <label className="block text-[var(--text-secondary)]">
                  输入 Agent 对话框给出的授权确认码（例如{" "}
                  <code className="font-mono-code text-[var(--accent)]">ORBT-4K9M-7P2Q</code>）：
                </label>
                <input
                  required
                  value={deviceCodeInput}
                  onChange={(e) => setDeviceCodeInput(e.target.value.toUpperCase())}
                  placeholder="ORBT-XXXX-XXXX"
                  className="orbit-input h-11 w-full rounded-lg px-3 text-center font-mono-code text-base tracking-widest uppercase"
                />
                {error && (
                  <div className="relative overflow-hidden rounded-lg border border-rose-500/25 bg-rose-500/[0.06] py-2 pl-3.5 pr-3 text-rose-700 dark:text-rose-300">
                    <span className="absolute inset-y-0 left-0 w-[2.5px] bg-rose-500" />
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  className="orbit-btn-primary h-9 w-full rounded-lg text-[13px] font-medium"
                >
                  验证授权码
                </button>
              </form>
            </div>
          ) : mode === "device" && deviceInfo && deviceInfo.status !== "PENDING" ? (
            <div className="relative overflow-hidden rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-4 pl-5 text-center text-xs text-[var(--text-primary)]">
              <span className="absolute inset-y-0 left-0 w-[3px] bg-amber-500" />
              授权码 <strong className="font-mono-code">{deviceInfo.userCode}</strong> 当前状态为{" "}
              <strong>{deviceInfo.status}</strong>，无法重复确认，请让 Agent 重新生成新的登录链接。
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3">
                <div className="flex items-center gap-2.5">
                  <Avatar name={user.name} color={user.avatarColor} size="md" />
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {user.name}{" "}
                      <span className="ml-1 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-secondary)]">
                        {user.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">{user.email}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSwitchAccount}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <LogOut className="h-3 w-3" />
                  换号登录
                </button>
              </div>

              <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    「{clientName}」请求访问你的 Orbit 工作台
                  </span>
                  {deviceInfo && (
                    <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono-code text-xs font-bold text-[var(--text-primary)]">
                      {deviceInfo.userCode}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                  Agent 不会获得你的登录密码，仅会获得一个带权限边界的短期 Token，并可在 MCP 中心随时吊销。
                </p>
              </div>

              {/* Scope Picker */}
              <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  授予该 Agent 的权限范围（上限：{user.role}）
                </div>
                <label className="flex items-center gap-2 text-[var(--text-primary)]">
                  <input type="checkbox" checked readOnly className="accent-[var(--accent)]" />
                  <span>
                    只读查询（<code className="font-mono-code text-[var(--accent)]">read</code>）—
                    查项目、看板、甘特、负载与阻塞
                  </span>
                </label>
                <label
                  className={cn(
                    "flex items-center gap-2",
                    user.role === "VIEWER"
                      ? "cursor-not-allowed text-[var(--text-muted)] opacity-50"
                      : "cursor-pointer text-[var(--text-primary)]"
                  )}
                >
                  <input
                    type="checkbox"
                    disabled={user.role === "VIEWER"}
                    checked={allowWrite && user.role !== "VIEWER"}
                    onChange={(e) => setAllowWrite(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>
                    研发写操作（<code className="font-mono-code text-[var(--accent)]">write</code>）—
                    建任务、拆子任务、推状态、标阻塞、记工时
                  </span>
                </label>
                {user.role === "ADMIN" && (
                  <label className="flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={allowAdmin}
                      onChange={(e) => setAllowAdmin(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>
                      项目管理（<code className="font-mono-code text-[var(--accent)]">admin</code>）—
                      创建项目、里程碑与功能模块
                    </span>
                  </label>
                )}
              </div>

              {/* Narrowing Constraints */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                  安全边界收紧（可选）
                </div>
                <label className="flex cursor-pointer items-start gap-2 text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={onlyAssignedToSelf}
                    onChange={(e) => setOnlyAssignedToSelf(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>
                    <strong>仅限操作本人任务</strong>（禁止 Agent 修改或改派同事的任务）
                  </span>
                </label>

                {projects.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                      限定授权项目（不选则授权当前账号可见的全部项目）：
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {projects.map((p) => {
                        const checked = selectedProjectIds.includes(p.id);
                        return (
                          <button
                            type="button"
                            key={p.id}
                            onClick={() =>
                              setSelectedProjectIds((prev) =>
                                checked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                              )
                            }
                            className={cn(
                              "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                              checked
                                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                            )}
                          >
                            {p.key} · {p.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <div className="relative overflow-hidden rounded-lg border border-rose-500/25 bg-rose-500/[0.06] py-2 pl-3.5 pr-3 text-rose-700 dark:text-rose-300">
                  <span className="absolute inset-y-0 left-0 w-[2.5px] bg-rose-500" />
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border-hairline)] pt-3.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleDeny}
                  className="h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  拒绝
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleApprove}
                  className="orbit-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-5 text-xs font-medium disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {submitting ? "授权中..." : "同意授权并连接"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
