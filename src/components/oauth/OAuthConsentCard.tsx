"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import { authApi, oauthApi, projectsApi } from "@/client/api";
import { OrbitLogoMark } from "@/components/domain";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonVariants,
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
  pkceParams,
}: {
  pkceParams: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    state: string;
  };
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
  const [clientName, setClientName] = useState("Orbit MCP 插件");
  const [customName, setCustomName] = useState("");
  const [pkceValidationChecked, setPkceValidationChecked] = useState(false);
  const [pkceBlockReason, setPkceBlockReason] = useState<string | null>(null);
  const [verifiedRedirectUri, setVerifiedRedirectUri] = useState<string | null>(null);
  const [isExternalHttpsRedirect, setIsExternalHttpsRedirect] = useState(false);

  // Consent selections (advanced controls collapsed by default for 1-click consent)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [allowWrite, setAllowWrite] = useState(true);
  const [allowAdmin, setAllowAdmin] = useState(false);
  const [onlyAssignedToSelf, setOnlyAssignedToSelf] = useState(true);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [doneState, setDoneState] = useState<"denied" | null>(null);

  const requestedScopes = useMemo(
    () =>
      (pkceParams.scope ?? "")
        .trim()
        .split(/\s+/)
        .map((s) => s.toLowerCase())
        .filter(Boolean),
    [pkceParams.scope]
  );

  const applyInitialConsentDefaults = useCallback((u: UserSummary, reqScopes: string[]) => {
    const hasExplicitScopes = reqScopes.length > 0;
    const wantsWrite = !hasExplicitScopes || reqScopes.includes("write") || reqScopes.includes("admin");
    const wantsAdmin = reqScopes.includes("admin");
    setAllowWrite(u.role !== "VIEWER" && wantsWrite);
    setAllowAdmin(u.role === "ADMIN" && wantsAdmin);
    // Policy 2A: Non-admins are globally locked to self-assigned tasks; ADMIN is exempt by default.
    setOnlyAssignedToSelf(u.role !== "ADMIN");
  }, []);

  const requestedScopesRef = React.useRef<string[]>([]);
  requestedScopesRef.current = requestedScopes;

  const loadSessionAndProjects = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const me = await authApi.getSession({ signal });
        if (signal?.aborted) return;
        setNeedsSetup(Boolean(me.needsSetup));
        setUser(me.user);
        setDemoUsers(me.demoUsers);
        if (me.user) {
          applyInitialConsentDefaults(me.user, requestedScopesRef.current);
          const proj = await projectsApi.list({ signal });
          if (signal?.aborted) return;
          setProjects(proj.projects);
        }
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "加载账号信息失败，请刷新重试");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [applyInitialConsentDefaults]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadSessionAndProjects(controller.signal);
    return () => controller.abort();
  }, [loadSessionAndProjects]);

  useEffect(() => {
    if (!pkceParams.clientId || !pkceParams.redirectUri || !pkceParams.codeChallenge) {
      setPkceBlockReason(
        "OAuth 授权参数不完整（缺少 client_id、redirect_uri 或 PKCE code_challenge）。请由 Orbit 官方插件或 MCP 客户端自动发起连接。"
      );
      setVerifiedRedirectUri(null);
      setIsExternalHttpsRedirect(false);
      setPkceValidationChecked(true);
      return;
    }

    const controller = new AbortController();
    oauthApi
      .verifyAuthorizeRequest(
        {
          clientId: pkceParams.clientId,
          redirectUri: pkceParams.redirectUri,
        },
        { signal: controller.signal }
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.client && res.redirectUriValid) {
          setClientName(res.client.clientName);
          setCustomName(res.client.clientName);
          setVerifiedRedirectUri(pkceParams.redirectUri);
          setIsExternalHttpsRedirect(Boolean(res.isExternalHttps));
          setPkceBlockReason(null);
        } else {
          setVerifiedRedirectUri(null);
          setIsExternalHttpsRedirect(false);
          setPkceBlockReason(
            res.reason ||
              "未注册的 MCP 客户端或回调地址不合法，出于防开放重定向与 XSS 安全策略已拒绝本次授权。"
          );
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setVerifiedRedirectUri(null);
        setIsExternalHttpsRedirect(false);
        setPkceBlockReason("无法校验 MCP 客户端注册状态，请稍后重试。");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setPkceValidationChecked(true);
        }
      });

    return () => controller.abort();
  }, [pkceParams.clientId, pkceParams.redirectUri, pkceParams.codeChallenge]);

  async function handleLogin(targetEmail: string, targetPassword: string) {
    if (loginLoading) return;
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
    setError("");
    try {
      await authApi.logout();
    } catch {
      // Clear local state regardless of network failure
    } finally {
      setUser(null);
      setProjects([]);
      setSelectedProjectIds([]);
    }
  }

  function isSafeRedirectTarget(urlStr: string, expectedRedirectUri: string): boolean {
    try {
      const parsed = new URL(urlStr);
      const expected = new URL(expectedRedirectUri);
      const proto = parsed.protocol.toLowerCase();
      if (proto === "javascript:" || proto === "data:" || proto === "vbscript:" || proto === "blob:") {
        return false;
      }
      return proto === expected.protocol.toLowerCase();
    } catch {
      return false;
    }
  }

  async function handleApprove() {
    if (!user || !verifiedRedirectUri || submitting) return;
    setSubmitting(true);
    setError("");

    const scopes: ("read" | "write" | "admin")[] = ["read"];
    if (allowWrite && user.role !== "VIEWER") scopes.push("write");
    if (allowAdmin && user.role === "ADMIN") scopes.push("admin");
    const effectiveSelfOnly = user.role !== "ADMIN" ? true : onlyAssignedToSelf;

    let navigatingAway = false;
    try {
      const res = await oauthApi.approveAuthorize({
        clientId: pkceParams.clientId,
        redirectUri: verifiedRedirectUri,
        codeChallenge: pkceParams.codeChallenge,
        codeChallengeMethod: pkceParams.codeChallengeMethod || "S256",
        state: pkceParams.state || null,
        scopes,
        onlyAssignedToSelf: effectiveSelfOnly,
        allowedProjectIds: selectedProjectIds.length > 0 ? selectedProjectIds : null,
        customName: customName.trim() || null,
      });
      if (!isSafeRedirectTarget(res.redirectUrl, verifiedRedirectUri)) {
        throw new Error("回调地址协议异常，已中止重定向。");
      }
      navigatingAway = true;
      window.location.href = res.redirectUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "授权失败");
    } finally {
      if (!navigatingAway) {
        setSubmitting(false);
      }
    }
  }

  async function handleDeny() {
    if (submitting) return;
    setSubmitting(true);
    setError("");
    let navigatingAway = false;
    try {
      if (verifiedRedirectUri) {
        const u = new URL(verifiedRedirectUri);
        const proto = u.protocol.toLowerCase();
        if (proto === "javascript:" || proto === "data:" || proto === "vbscript:" || proto === "blob:") {
          setDoneState("denied");
          return;
        }
        u.searchParams.set("error", "access_denied");
        if (pkceParams.state) u.searchParams.set("state", pkceParams.state);
        navigatingAway = true;
        window.location.href = u.toString();
        return;
      }
      setDoneState("denied");
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      if (!navigatingAway) {
        setSubmitting(false);
      }
    }
  }

  const verifiedRedirectOrigin = useMemo(() => {
    if (!verifiedRedirectUri) return null;
    try {
      const u = new URL(verifiedRedirectUri);
      return u.origin && u.origin !== "null" ? u.origin : u.protocol;
    } catch {
      return null;
    }
  }, [verifiedRedirectUri]);

  const effectiveScopeSummary = useMemo(() => {
    if (!user) return [];
    const list = ["只读查询"];
    if (allowWrite && user.role !== "VIEWER") list.push("任务读写");
    if (allowAdmin && user.role === "ADMIN") list.push("管理员配置");
    return list;
  }, [user, allowWrite, allowAdmin]);

  const pkceInvalid = pkceValidationChecked && Boolean(pkceBlockReason);

  return (
    <div className="orbit-dot-grid flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <FadeIn y={10} className="w-full max-w-md">
        <Card elevation="elevated" className="overflow-hidden rounded-modal shadow-ds-modal">
          {/* Top Brand Bar */}
          <div className="flex items-center justify-between border-b border-hairline bg-sidebar px-6 py-4">
            <div className="flex items-center gap-2.5">
              <OrbitLogoMark size="md" />
              <div>
                <Heading level="section" as="h1" className="text-body">
                  Orbit · 插件授权登录
                </Heading>
                <Text variant="caption" tone="muted">
                  OAuth 2.1 + PKCE 安全连接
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
                <span>正在校验登录状态与客户端授权请求...</span>
              </div>
            ) : needsSetup ? (
              <div className="space-y-4 py-4 text-center">
                <ShieldAlert className="mx-auto h-10 w-10 text-warning" />
                <div className="space-y-1.5">
                  <Heading level="section" as="h2">
                    Orbit 工作台尚未完成首次初始化
                  </Heading>
                  <Text variant="caption" tone="secondary" className="leading-relaxed">
                    请先前往首页创建首位系统管理员账号，再返回完成授权。
                  </Text>
                </div>
                <Link href="/" className={buttonVariants({ variant: "primary", size: "md" })}>
                  <span>前往首次初始化</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : pkceInvalid ? (
              <Alert tone="danger">{pkceBlockReason}</Alert>
            ) : doneState === "denied" ? (
              <div className="space-y-3 py-6 text-center">
                <XCircle className="mx-auto h-11 w-11 text-danger" />
                <Heading level="section" as="h2">
                  已拒绝本次授权
                </Heading>
                <Text variant="caption" tone="secondary">
                  不会签发任何访问凭证，你可以安全关闭此页面。
                </Text>
              </div>
            ) : !user ? (
              <div className="space-y-4">
                <div className="rounded-card border border-hairline bg-sidebar p-3.5 text-caption text-fg-secondary">
                  <strong className="text-fg">{clientName}</strong> 请求连接 Orbit，请先登录你的账号：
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
                      本地演示快捷登录（密码 orbit123）：
                    </Text>
                    <div className="grid grid-cols-2 gap-1.5">
                      {demoUsers.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          disabled={loginLoading}
                          onClick={() => void handleLogin(u.email, "orbit123")}
                          className="flex items-center gap-2 rounded-control border border-hairline bg-sidebar px-2.5 py-1.5 text-left text-caption transition-colors duration-[var(--duration-fast)] hover:border-strong disabled:cursor-not-allowed disabled:opacity-50"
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
            ) : (
              <div className="space-y-4 text-caption">
                {/* Compact Account Bar */}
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
                    <span>换号</span>
                  </Button>
                </div>

                {/* Main Consent Summary */}
                <div className="rounded-card border border-accent-border bg-accent-soft p-4">
                  <Text as="div" variant="label" className="font-semibold text-fg">
                    「{clientName}」请求访问你的 Orbit 工作台
                  </Text>
                  <Text variant="caption" tone="secondary" className="mt-1 leading-relaxed">
                    仅签发短期可续期令牌，不暴露登录密码，随时可在「AI 插件中心」一键吊销。
                  </Text>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {effectiveScopeSummary.map((label) => (
                      <Badge key={label} tone="accent" size="xs" className="bg-surface">
                        {label}
                      </Badge>
                    ))}
                    {(user.role !== "ADMIN" || onlyAssignedToSelf) && (
                      <Badge tone="warning" size="xs">
                        仅限本人任务
                      </Badge>
                    )}
                    {selectedProjectIds.length > 0 && (
                      <Badge tone="neutral" size="xs" className="bg-surface">
                        限定 {selectedProjectIds.length} 个项目
                      </Badge>
                    )}
                  </div>
                  {verifiedRedirectUri && (
                    <div className="mt-3 flex items-center gap-1.5 text-micro text-fg-muted">
                      <ExternalLink className="h-3 w-3 shrink-0" />
                      <span className="truncate font-mono-code" title={verifiedRedirectUri}>
                        回调：{verifiedRedirectOrigin ?? verifiedRedirectUri}
                      </span>
                    </div>
                  )}
                </div>

                {/* Optional Custom Device/Client Label */}
                <Field label="设备 / 客户端名称（便于在已授权列表中识别）">
                  <Input
                    size="sm"
                    maxLength={80}
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder={clientName}
                  />
                </Field>

                {isExternalHttpsRedirect && verifiedRedirectOrigin && (
                  <Alert tone="warning">
                    该客户端将回调至外部 HTTPS 域名{" "}
                    <strong className="font-mono-code">{verifiedRedirectOrigin}</strong>
                    ，请确认信任该应用后再同意授权。
                  </Alert>
                )}

                {/* Collapsible Advanced Permissions */}
                <div className="rounded-card border border-hairline bg-sidebar">
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((prev) => !prev)}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-caption font-medium text-fg-secondary transition-colors hover:text-fg"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-fg-muted" />
                      自定义权限范围与项目白名单
                    </span>
                    {showAdvanced ? (
                      <ChevronUp className="h-3.5 w-3.5 text-fg-muted" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                    )}
                  </button>

                  {showAdvanced && (
                    <div className="space-y-3 border-t border-hairline px-3.5 py-3">
                      <div className="space-y-2">
                        <label className="flex items-center gap-2 text-fg">
                          <input type="checkbox" checked readOnly className="accent-accent" />
                          <span>
                            只读查询（<code className="font-mono-code text-accent">read</code>）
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
                            className="accent-accent"
                          />
                          <span>
                            研发写操作（<code className="font-mono-code text-accent">write</code>）—
                            任务、排期、工时与 Git 归因
                          </span>
                        </label>
                        {user.role === "ADMIN" && (
                          <label className="flex cursor-pointer items-center gap-2 text-fg">
                            <input
                              type="checkbox"
                              checked={allowAdmin}
                              onChange={(e) => setAllowAdmin(e.target.checked)}
                              className="accent-accent"
                            />
                            <span>
                              管理员权限（<code className="font-mono-code text-accent">admin</code>）—
                              项目、成员与工作流管理
                            </span>
                          </label>
                        )}
                      </div>

                      <div className="border-t border-hairline pt-2.5">
                        <label
                          className={cn(
                            "flex items-start gap-2",
                            user.role !== "ADMIN"
                              ? "cursor-not-allowed text-fg-secondary"
                              : "cursor-pointer text-fg"
                          )}
                        >
                          <input
                            type="checkbox"
                            disabled={user.role !== "ADMIN"}
                            checked={user.role !== "ADMIN" ? true : onlyAssignedToSelf}
                            onChange={(e) => setOnlyAssignedToSelf(e.target.checked)}
                            className="mt-0.5 accent-accent"
                          />
                          <span>
                            <strong>仅限操作本人任务</strong>
                            {user.role !== "ADMIN" && (
                              <span className="ml-1 text-fg-muted">（普通成员全局强制）</span>
                            )}
                          </span>
                        </label>
                      </div>

                      {projects.length > 0 && (
                        <div className="border-t border-hairline pt-2.5">
                          <Text variant="caption" tone="secondary" className="mb-1.5">
                            限定项目（不选则授权全部可见项目）：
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
                  )}
                </div>

                {error && <Alert tone="danger">{error}</Alert>}

                <div className="flex items-center justify-end gap-2.5 border-t border-hairline pt-3.5">
                  <Button variant="secondary" size="md" disabled={submitting} onClick={handleDeny}>
                    拒绝
                  </Button>
                  <Button variant="primary" size="md" loading={submitting} onClick={handleApprove}>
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
