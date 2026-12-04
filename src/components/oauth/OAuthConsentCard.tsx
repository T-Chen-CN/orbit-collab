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
import { authApi, oauthApi, projectsApi } from "@/client/api";
import { OrbitLogoMark } from "@/components/domain";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  FadeIn,
  Field,
  Heading,
  Input,
  Spinner,
  Text,
} from "@/design-system";
import type { DemoUserSummary, ProjectSummary, UserSummary } from "@/shared/types/orbit";
import { cn } from "@/shared/utils";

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
  const [demoUsers, setDemoUsers] = useState<DemoUserSummary[]>([]);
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
      const me = await authApi.getSession();
      setNeedsSetup(Boolean(me.needsSetup));
      setUser(me.user);
      setDemoUsers(me.demoUsers);
      if (me.user) {
        setAllowWrite(me.user.role !== "VIEWER");
        setAllowAdmin(false);
        setOnlyAssignedToSelf(me.user.role === "MEMBER");
        const proj = await projectsApi.list();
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
      const res = await oauthApi.lookupDevice(code);
      setDeviceInfo(res.device);
      setClientName(res.device.clientName);
    } catch (err) {
      setDeviceInfo(null);
      setError(err instanceof Error ? err.message : "授权码无效或已过期");
    }
  }, []);

  useEffect(() => {
    void loadSessionAndProjects();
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

    oauthApi
      .verifyAuthorizeRequest({
        clientId: pkceParams.clientId,
        redirectUri: pkceParams.redirectUri,
      })
      .then((res) => {
        if (res.client && res.redirectUriValid) {
          setClientName(res.client.clientName);
          setVerifiedRedirectUri(pkceParams.redirectUri);
          setPkceBlockReason(null);
        } else {
          setVerifiedRedirectUri(null);
          setPkceBlockReason(
            res.reason ||
              "未注册的 MCP 客户端或回调地址不合法，出于防开放重定向与 XSS 安全策略已拒绝本次授权。"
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
      void lookupDevice(initialDeviceCode);
    }
  }, [mode, initialDeviceCode, lookupDevice]);

  async function handleLogin(targetEmail: string, targetPassword: string) {
    setLoginLoading(true);
    setError("");
    try {
      await authApi.login({ email: targetEmail, password: targetPassword });
      await loadSessionAndProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleSwitchAccount() {
    await authApi.logout();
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
        const res = await oauthApi.approveAuthorize({
          clientId: pkceParams.clientId,
          redirectUri: verifiedRedirectUri,
          codeChallenge: pkceParams.codeChallenge,
          codeChallengeMethod: pkceParams.codeChallengeMethod || "S256",
          state: pkceParams.state || null,
          scopes,
          onlyAssignedToSelf,
          allowedProjectIds: selectedProjectIds.length > 0 ? selectedProjectIds : null,
        });
        window.location.href = res.redirectUrl;
        return;
      }

      if (mode === "device" && deviceInfo) {
        await oauthApi.decideDevice({
          userCode: deviceInfo.userCode,
          approve: true,
          scopes,
          onlyAssignedToSelf,
          allowedProjectIds: selectedProjectIds.length > 0 ? selectedProjectIds : null,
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
        await oauthApi.decideDevice({ userCode: deviceInfo.userCode, approve: false });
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
    <div className="orbit-dot-grid flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <FadeIn y={10} className="w-full max-w-lg">
        <Card elevation="elevated" className="overflow-hidden rounded-modal shadow-ds-modal">
          {/* Top Brand Bar */}
          <div className="flex items-center justify-between border-b border-hairline bg-sidebar px-6 py-4">
            <div className="flex items-center gap-2.5">
              <OrbitLogoMark size="md" />
              <div>
                <Heading level="section" as="h1" className="text-body">
                  Orbit · MCP 身份授权
                </Heading>
                <Text variant="caption" tone="muted">
                  {mode === "pkce" ? "OAuth 2.1 + PKCE 自动回调授权" : "设备码一键授权连接"}
                </Text>
              </div>
            </div>
            <Badge tone="neutral" size="xs" className="bg-surface font-mono-code">
              <Bot className="h-3 w-3 text-accent" />
              MCP
            </Badge>
          </div>

          <div className="p-6">
            {loading || !pkceValidationChecked ? (
              <div className="flex items-center justify-center gap-2 py-10 text-caption text-fg-muted">
                <Spinner size="sm" />
                <span>正在检查登录状态与客户端授权参数...</span>
              </div>
            ) : needsSetup ? (
              <div className="space-y-4 py-4 text-center">
                <ShieldAlert className="mx-auto h-10 w-10 text-warning" />
                <div className="space-y-1.5">
                  <Heading level="section" as="h2">
                    Orbit 工作台尚未完成首次初始化
                  </Heading>
                  <Text variant="caption" tone="secondary" className="leading-relaxed">
                    请先前往首页创建首位系统管理员账号，再返回完成 MCP 客户端授权。
                  </Text>
                </div>
                <Link href="/">
                  <Button variant="primary" size="md">
                    <span>前往首次初始化</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              </div>
            ) : pkceInvalid ? (
              <Alert tone="danger">{pkceBlockReason}</Alert>
            ) : doneState === "approved" ? (
              <div className="space-y-3 py-6 text-center">
                <CheckCircle2 className="mx-auto h-11 w-11 text-success" />
                <Heading level="section" as="h2">
                  授权成功，Agent 已获取专属 Token
                </Heading>
                <Text variant="caption" tone="secondary" className="leading-relaxed">
                  <strong className="text-fg">{clientName}</strong> 现在已以{" "}
                  <strong className="text-fg">{user?.name}</strong> 的权限边界接入 Orbit
                  MCP。你可以关闭此页面并返回 Agent 对话窗口继续协作，随时可在「开放 MCP 中心」一键吊销。
                </Text>
              </div>
            ) : doneState === "denied" ? (
              <div className="space-y-3 py-6 text-center">
                <XCircle className="mx-auto h-11 w-11 text-danger" />
                <Heading level="section" as="h2">
                  已拒绝本次授权
                </Heading>
                <Text variant="caption" tone="secondary">
                  不会签发任何 Token，你可以安全关闭此页面。
                </Text>
              </div>
            ) : !user ? (
              <div className="space-y-4">
                <div className="rounded-card border border-hairline bg-sidebar p-3.5 text-caption text-fg-secondary">
                  <strong className="text-fg">{clientName}</strong> 请求连接 Orbit MCP。请先使用你的
                  Orbit 账号密码登录以确认身份：
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleLogin(email, password);
                  }}
                  className="space-y-3.5"
                >
                  <Field label="工作邮箱">
                    <Input
                      type="email"
                      autoComplete="username"
                      placeholder="name@company.com"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </Field>
                  <Field label="密码">
                    <Input
                      type="password"
                      autoComplete="current-password"
                      placeholder="请输入登录密码"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </Field>
                  {error && <Alert tone="danger">{error}</Alert>}
                  <Button type="submit" variant="primary" size="md" fullWidth loading={loginLoading}>
                    <span>{loginLoading ? "登录中..." : "登录并继续授权"}</span>
                    {!loginLoading && <ArrowRight className="h-3.5 w-3.5" />}
                  </Button>
                </form>

                {demoUsers.length > 0 && (
                  <div className="border-t border-hairline pt-3.5">
                    <Text variant="caption" tone="muted" className="mb-2">
                      本机演示快捷切换角色登录（密码 orbit123）：
                    </Text>
                    <div className="grid grid-cols-2 gap-1.5">
                      {demoUsers.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => void handleLogin(u.email, "orbit123")}
                          className="flex items-center gap-2 rounded-control border border-hairline bg-sidebar px-2.5 py-1.5 text-left text-caption transition-colors duration-[var(--duration-fast)] hover:border-strong"
                        >
                          <Avatar name={u.name} color={u.avatarColor} size="xs" />
                          <span className="truncate font-medium text-fg">{u.name}</span>
                          <span className="ml-auto font-mono-code text-micro text-fg-muted">
                            {u.role}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : mode === "device" && !deviceInfo ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-card border border-hairline bg-sidebar px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <Avatar name={user.name} color={user.avatarColor} size="sm" />
                    <div>
                      <Text variant="label">{user.name}</Text>
                      <Text variant="micro" tone="muted">
                        {user.role} · {user.email}
                      </Text>
                    </div>
                  </div>
                  <Button variant="ghost" size="xs" onClick={handleSwitchAccount}>
                    <LogOut className="h-3 w-3" />
                    <span>切换账号</span>
                  </Button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void lookupDevice(deviceCodeInput);
                  }}
                  className="space-y-3"
                >
                  <Field
                    label={
                      <>
                        输入 Agent 对话框给出的授权确认码（例如{" "}
                        <code className="font-mono-code text-accent">ORBT-4K9M-7P2Q</code>）
                      </>
                    }
                  >
                    <Input
                      size="lg"
                      required
                      value={deviceCodeInput}
                      onChange={(e) => setDeviceCodeInput(e.target.value.toUpperCase())}
                      placeholder="ORBT-XXXX-XXXX"
                      className="h-11 text-center font-mono-code text-section-title tracking-widest uppercase"
                    />
                  </Field>
                  {error && <Alert tone="danger">{error}</Alert>}
                  <Button type="submit" variant="primary" size="md" fullWidth>
                    验证授权码
                  </Button>
                </form>
              </div>
            ) : mode === "device" && deviceInfo && deviceInfo.status !== "PENDING" ? (
              <Alert tone="warning" className="justify-center text-center">
                授权码 <strong className="font-mono-code">{deviceInfo.userCode}</strong> 当前状态为{" "}
                <strong>{deviceInfo.status}</strong>，无法重复确认，请让 Agent 重新生成新的登录链接。
              </Alert>
            ) : (
              <div className="space-y-4 text-caption">
                <div className="flex items-center justify-between rounded-card border border-hairline bg-sidebar p-3">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={user.name} color={user.avatarColor} size="md" />
                    <div>
                      <div className="flex items-center gap-1.5 font-semibold text-fg">
                        <span>{user.name}</span>
                        <Badge tone="neutral" size="xs" className="bg-surface font-mono-code">
                          {user.role}
                        </Badge>
                      </div>
                      <Text variant="caption" tone="muted">
                        {user.email}
                      </Text>
                    </div>
                  </div>
                  <Button variant="secondary" size="xs" onClick={handleSwitchAccount}>
                    <LogOut className="h-3 w-3" />
                    <span>换号登录</span>
                  </Button>
                </div>

                <div className="rounded-card border border-accent-border bg-accent-soft p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <Text as="span" variant="label" className="font-semibold">
                      「{clientName}」请求访问你的 Orbit 工作台
                    </Text>
                    {deviceInfo && (
                      <Badge tone="primary" size="sm" className="bg-surface font-mono-code font-bold">
                        {deviceInfo.userCode}
                      </Badge>
                    )}
                  </div>
                  <Text variant="caption" tone="secondary" className="mt-1">
                    Agent 不会获得你的登录密码，仅会获得一个带权限边界的短期 Token，并可在 MCP 中心随时吊销。
                  </Text>
                </div>

                {/* Scope Picker */}
                <div className="space-y-2 rounded-card border border-hairline bg-sidebar p-3.5">
                  <Text variant="caption" tone="secondary" className="font-semibold">
                    授予该 Agent 的权限范围（上限：{user.role}）
                  </Text>
                  <label className="flex items-center gap-2 text-fg">
                    <input type="checkbox" checked readOnly className="accent-[var(--accent)]" />
                    <span>
                      只读查询（<code className="font-mono-code text-accent">read</code>）—
                      查项目、看板、甘特、负载与阻塞
                    </span>
                  </label>
                  <label
                    className={cn(
                      "flex items-center gap-2",
                      user.role === "VIEWER"
                        ? "cursor-not-allowed text-fg-muted opacity-50"
                        : "cursor-pointer text-fg"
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
                      研发写操作（<code className="font-mono-code text-accent">write</code>）—
                      建任务、拆子任务、推状态、标阻塞、记工时
                    </span>
                  </label>
                  {user.role === "ADMIN" && (
                    <label className="flex cursor-pointer items-center gap-2 text-fg">
                      <input
                        type="checkbox"
                        checked={allowAdmin}
                        onChange={(e) => setAllowAdmin(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>
                        项目管理（<code className="font-mono-code text-accent">admin</code>）—
                        创建项目、里程碑与功能模块
                      </span>
                    </label>
                  )}
                </div>

                {/* Narrowing Constraints */}
                <div className="space-y-2.5 rounded-card border border-hairline bg-sidebar p-3.5">
                  <div className="flex items-center gap-1.5 text-caption font-semibold text-fg">
                    <ShieldAlert className="h-3.5 w-3.5 text-warning" />
                    安全边界收紧（可选）
                  </div>
                  <label className="flex cursor-pointer items-start gap-2 text-fg">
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
                      <Text variant="caption" tone="secondary" className="mb-1.5">
                        限定授权项目（不选则授权当前账号可见的全部项目）：
                      </Text>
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
                                "rounded-md border px-2 py-1 text-caption font-medium transition-colors duration-[var(--duration-fast)]",
                                checked
                                  ? "border-accent bg-accent-soft text-accent"
                                  : "border-hairline bg-surface text-fg-secondary hover:border-strong"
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

                {error && <Alert tone="danger">{error}</Alert>}

                <div className="flex items-center justify-end gap-2.5 border-t border-hairline pt-3.5">
                  <Button variant="secondary" size="md" disabled={submitting} onClick={handleDeny}>
                    拒绝
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    loading={submitting}
                    onClick={handleApprove}
                  >
                    {!submitting && <ShieldCheck className="h-3.5 w-3.5" />}
                    <span>{submitting ? "授权中..." : "同意授权并连接"}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Card>
      </FadeIn>
    </div>
  );
}
