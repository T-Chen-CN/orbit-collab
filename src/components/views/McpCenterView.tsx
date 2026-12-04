"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  MessageSquareCode,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Users,
} from "lucide-react";
import { AgentBadge, Avatar, Modal } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  ActivityItem,
  McpTokenItem,
  ProjectSummary,
  ToastItem,
  UserSummary,
} from "@/types/orbit";

const SOURCE_BADGE: Record<string, { label: string; cls: string }> = {
  OAUTH: {
    label: "OAuth 2.1",
    cls: "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]",
  },
  DEVICE: {
    label: "设备码授权",
    cls: "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]",
  },
  PAT: {
    label: "手动 PAT",
    cls: "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]",
  },
};

export function McpCenterView({
  currentUser,
  projects,
  refreshSignal = 0,
  onRefreshProject,
  onToast,
}: {
  currentUser: UserSummary;
  projects: ProjectSummary[];
  refreshSignal?: number;
  onRefreshProject: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const isAdmin = currentUser.role === "ADMIN";
  const [tokens, setTokens] = useState<McpTokenItem[]>([]);
  const [teamTokens, setTeamTokens] = useState<McpTokenItem[]>([]);
  const [tokenViewMode, setTokenViewMode] = useState<"mine" | "team">("mine");
  const [agentLogs, setAgentLogs] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState<McpTokenItem | null>(null);

  // Manual PAT form
  const [tokenName, setTokenName] = useState(`${currentUser.name}-AI研发助手`);
  const [allowWrite, setAllowWrite] = useState(currentUser.role !== "VIEWER");
  const [allowAdmin, setAllowAdmin] = useState(false);
  const [onlyAssignedToSelf, setOnlyAssignedToSelf] = useState(currentUser.role === "MEMBER");
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [expiresInDays, setExpiresInDays] = useState<string>("90");
  const [creating, setCreating] = useState(false);

  // Newly minted one-time secret
  const [mintedSecret, setMintedSecret] = useState<{
    id: string;
    name: string;
    rawToken: string;
    scopes: string[];
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Live Device-Flow demo trigger
  const [demoDevice, setDemoDevice] = useState<{
    device_code: string;
    user_code: string;
    verification_uri_complete: string;
  } | null>(null);
  const [pollingDevice, setPollingDevice] = useState(false);

  // Built-in live MCP JSON-RPC Sandbox tester
  const [testToken, setTestToken] = useState("");
  const [testTool, setTestTool] = useState("whoami");
  const [testArgsJson, setTestArgsJson] = useState("{}");
  const [testRunning, setTestRunning] = useState(false);
  const [testOutput, setTestOutput] = useState<string>("");

  const [origin, setOrigin] = useState("http://localhost:3000");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);
  const mcpEndpoint = `${origin}/api/mcp`;

  const onToastRef = useRef(onToast);
  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<{
        tokens: McpTokenItem[];
        teamTokens?: McpTokenItem[];
        agentActivities: ActivityItem[];
      }>("/api/mcp-tokens");
      setTokens(res.tokens);
      setTeamTokens(res.teamTokens ?? []);
      setAgentLogs(res.agentActivities);
    } catch (err) {
      if (!silent) {
        onToastRef.current({
          title: err instanceof Error ? err.message : "加载 MCP 中心失败",
          variant: "error",
        });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Auto-refresh token list & agent audit log on SSE MCP_TOKEN_UPDATED / task events
  useEffect(() => {
    if (refreshSignal > 0) {
      void loadData(true);
    }
  }, [refreshSignal, loadData]);

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onToast({ title: "浏览器剪贴板受限，请手动选中复制", variant: "error" });
    }
  }

  async function handleStartDemoDeviceFlow() {
    try {
      const res = await apiFetch<{
        device_code: string;
        user_code: string;
        verification_uri_complete: string;
      }>("/api/oauth/device", {
        method: "POST",
        body: JSON.stringify({ client_name: "演示 AI Agent" }),
      });
      setDemoDevice(res);
      onToast({
        title: `已生成登录授权链接（确认码 ${res.user_code}）`,
        description: "点击打开链接同意授权，再点「领取 Token」即可自动填入下方调试器",
        variant: "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "发起失败", variant: "error" });
    }
  }

  async function handleClaimDemoDeviceToken() {
    if (!demoDevice) return;
    setPollingDevice(true);
    try {
      const res = await fetch("/api/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: demoDevice.device_code,
        }),
      });
      const data = (await res.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };
      if (!res.ok || !data.access_token) {
        onToast({
          title: data.error_description || "尚未完成网页确认，请先打开链接点「同意授权」",
          variant: "warning",
        });
        return;
      }
      setTestToken(data.access_token);
      setDemoDevice(null);
      onToast({
        title: "Agent 已自动领取专属 OAuth Token！",
        description: "已自动填入下方 MCP 调试器，点击「发起 MCP 调用」即可实测",
        variant: "success",
      });
      await loadData(true);
    } finally {
      setPollingDevice(false);
    }
  }

  async function handleMintToken(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const scopes: string[] = ["read"];
      if (allowWrite && currentUser.role !== "VIEWER") scopes.push("write");
      if (allowAdmin && currentUser.role === "ADMIN") scopes.push("admin");

      const res = await apiFetch<{
        token: { id: string; name: string; rawToken: string; scopes: string[] };
      }>("/api/mcp-tokens", {
        method: "POST",
        body: JSON.stringify({
          name: tokenName,
          scopes,
          onlyAssignedToSelf,
          allowedProjectIds: selectedProjects.length > 0 ? selectedProjects : null,
          expiresInDays: expiresInDays ? Number(expiresInDays) : null,
        }),
      });

      setMintedSecret(res.token);
      setTestToken(res.token.rawToken);
      onToast({
        title: `已签发个人 PAT Token「${res.token.name}」`,
        description: "明文密钥仅展示一次，已自动填入下方调试器方便即刻验证",
        variant: "success",
      });
      await loadData(true);
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "签发失败", variant: "error" });
    } finally {
      setCreating(false);
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    const target = revokeTarget;
    try {
      await apiFetch(`/api/mcp-tokens/${target.id}`, { method: "DELETE" });
      if (mintedSecret?.id === target.id) {
        setMintedSecret(null);
      }
      if (testToken.trim().startsWith(target.tokenPrefix)) {
        setTestToken("");
      }
      setRevokeTarget(null);
      onToast({ title: `已吊销 ${target.name}`, variant: "success" });
      await loadData(true);
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "吊销失败", variant: "error" });
    }
  }

  async function runSandboxCall() {
    if (!testToken.trim()) {
      onToast({ title: "请先通过上方授权或签发一个 MCP Bearer Token", variant: "error" });
      return;
    }
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = testArgsJson.trim() ? JSON.parse(testArgsJson) : {};
    } catch {
      onToast({ title: "工具参数不是合法的 JSON 格式", variant: "error" });
      return;
    }

    setTestRunning(true);
    setTestOutput("");
    try {
      const payload =
        testTool === "tools/list"
          ? { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }
          : {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: testTool, arguments: parsedArgs },
            };

      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${testToken.trim()}`,
        },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      try {
        setTestOutput(JSON.stringify(JSON.parse(text), null, 2));
      } catch {
        setTestOutput(text);
      }
      await Promise.all([loadData(true), onRefreshProject()]);
    } catch (err) {
      setTestOutput(String(err));
    } finally {
      setTestRunning(false);
    }
  }

  const singleUrlOAuthConfig = JSON.stringify(
    {
      mcpServers: {
        "orbit-collab": {
          url: mcpEndpoint,
        },
      },
    },
    null,
    2
  );

  const agentPromptText = `请接入我们的 Orbit 研发协作平台 MCP 服务（端点：${mcpEndpoint}）：
1. 如果你支持标准远程 MCP OAuth 2.1，直接连接 ${mcpEndpoint}，会自动拉起浏览器让我用 Orbit 账号登录并勾选授权，完成即可直接调用工具。
2. 如果你是通用聊天/脚本 Agent，请先向 POST ${origin}/api/oauth/device 发送 {"client_name":"我的AI助手"} 获取登录链接（verification_uri_complete）发给我点击登录，然后用返回的 device_code 轮询 POST ${origin}/api/oauth/token（grant_type=urn:ietf:params:oauth:grant-type:device_code）自动领取 access_token，后续用 Authorization: Bearer <access_token> 调用 ${mcpEndpoint}。`;

  const patClientConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        "orbit-collab": {
          url: mcpEndpoint,
          headers: {
            Authorization: `Bearer ${mintedSecret?.rawToken ?? "<替换为你的个人 MCP Token>"}`,
          },
        },
      },
    },
    null,
    2
  );

  const visibleTokens = isAdmin && tokenViewMode === "team" ? teamTokens : tokens;

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 px-6 py-6">
      {/* Clean Frameless Header + Endpoint Pill */}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            开放 MCP 接入中心
          </h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
            内置标准远程 MCP 发现端点（
            <code className="font-mono-code text-[var(--text-primary)]">
              /.well-known/oauth-protected-resource
            </code>
            ）与 OAuth 2.1 + PKCE / 设备码登录流，浏览器账密授权即可安全接入。
          </p>
        </div>

        <div className="orbit-card shrink-0 rounded-xl px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Streamable HTTP Endpoint
          </div>
          <div className="mt-1 flex items-center gap-2">
            <code className="font-mono-code text-xs font-medium text-[var(--accent)]">
              {mcpEndpoint}
            </code>
            <button
              type="button"
              onClick={() => void copyText("endpoint", mcpEndpoint)}
              className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {copiedKey === "endpoint" ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Primary Zero-Manual-Token Onboarding Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Card 1: Standard MCP OAuth 2.1 Single-URL Setup */}
        <div className="orbit-card flex flex-col justify-between rounded-xl p-5 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                方式 1：单行 URL 自动弹框登录
              </h2>
              <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono-code text-[10px] font-medium text-[var(--text-secondary)]">
                OAuth 2.1
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              适用于 Antigravity / Cursor / Claude / VS Code。首次连接自动拉起浏览器登录并勾选权限，零明文密钥：
            </p>
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>极简配置</span>
                <button
                  type="button"
                  onClick={() => void copyText("oauth-json", singleUrlOAuthConfig)}
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  {copiedKey === "oauth-json" ? (
                    <>
                      <Check className="h-3 w-3" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> 复制配置
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 font-mono-code text-[11px] text-[var(--text-primary)]">
                {singleUrlOAuthConfig}
              </pre>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border-hairline)] pt-3 text-[11px] text-[var(--text-muted)]">
            <span>① 填 URL</span>
            <span>→</span>
            <span>② 自动弹登录页</span>
            <span>→</span>
            <span>③ 换发短期 Token + 原子续期</span>
          </div>
        </div>

        {/* Card 2: Device Flow Prompt + Live Test */}
        <div className="orbit-card flex flex-col justify-between rounded-xl p-5 lg:col-span-7">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <MessageSquareCode className="h-4 w-4 text-[var(--text-muted)]" />
                方式 2：发给 Agent 一段话 → 设备码链接授权
              </h2>
              <button
                type="button"
                onClick={() => void copyText("agent-prompt", agentPromptText)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
              >
                {copiedKey === "agent-prompt" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" /> 已复制
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> 复制提示词
                  </>
                )}
              </button>
            </div>

            <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 font-mono-code text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {agentPromptText}
            </pre>
          </div>

          <div className="mt-3.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 text-xs">
            {!demoDevice ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  立即验证「设备码生成 → 网页登录授权 → 自动换领 Token」完整链路
                </span>
                <button
                  type="button"
                  onClick={handleStartDemoDeviceFlow}
                  className="orbit-btn-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  发起设备码授权测试
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--text-primary)]">
                  第 1 步：打开授权页（确认码{" "}
                  <strong className="font-mono-code text-[var(--accent)]">
                    {demoDevice.user_code}
                  </strong>
                  ）
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={demoDevice.verification_uri_complete}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    打开授权页
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    disabled={pollingDevice}
                    onClick={handleClaimDemoDeviceToken}
                    className="orbit-btn-primary inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium disabled:opacity-50"
                  >
                    {pollingDevice ? "领取中..." : "第 2 步：领取 Token"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Newly Minted One-Time PAT Secret Banner */}
      {mintedSecret && (
        <div className="orbit-card relative space-y-3 overflow-hidden rounded-xl border-emerald-500/30 p-4 pl-5">
          <span className="absolute inset-y-0 left-0 w-[3px] bg-emerald-500" />
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" />
              PAT「{mintedSecret.name}」已签发（明文仅展示这一次，请立即保存）
            </span>
            <button
              type="button"
              onClick={() => void copyText("raw", mintedSecret.rawToken)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              {copiedKey === "raw" ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              复制 Token
            </button>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-3 py-2 font-mono-code text-xs break-all text-[var(--text-primary)]">
            {mintedSecret.rawToken}
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>静态 Header 配置 JSON（适用于 CI / 无浏览器脚本）</span>
              <button
                type="button"
                onClick={() => void copyText("json", patClientConfigSnippet)}
                className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
              >
                {copiedKey === "json" ? "已复制" : "复制 JSON"}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 font-mono-code text-[11px] text-[var(--text-secondary)]">
              {patClientConfigSnippet}
            </pre>
          </div>
        </div>
      )}

      {/* Middle Split: Manual PAT Minting + Real JSON-RPC Sandbox */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Manual PAT Form */}
        <div className="orbit-card rounded-xl p-5 lg:col-span-5">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
            <KeyRound className="h-4 w-4 text-[var(--text-muted)]" />
            备用方式：手动签发个人 PAT
          </h2>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">
            当前身份：<strong>{currentUser.name}</strong>（{currentUser.role}），权限上限自动受角色约束。
          </p>

          <form onSubmit={handleMintToken} className="mt-4 space-y-3.5 text-xs">
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-primary)]">Token 标识名称</label>
              <input
                required
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="例如：GitLab CI 巡检机器人"
                className="orbit-input h-9 w-full rounded-lg px-3 text-xs"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                权限范围（上限：{currentUser.role}）
              </div>
              <label className="flex items-center gap-2 text-[var(--text-primary)]">
                <input type="checkbox" checked readOnly className="accent-[var(--accent)]" />
                <span>
                  只读查询（<code className="font-mono-code text-[var(--accent)]">read</code>）—
                  查项目/看板/甘特/负载/阻塞
                </span>
              </label>
              <label
                className={cn(
                  "flex items-center gap-2",
                  currentUser.role === "VIEWER"
                    ? "cursor-not-allowed text-[var(--text-muted)] opacity-50"
                    : "cursor-pointer text-[var(--text-primary)]"
                )}
              >
                <input
                  type="checkbox"
                  disabled={currentUser.role === "VIEWER"}
                  checked={allowWrite && currentUser.role !== "VIEWER"}
                  onChange={(e) => setAllowWrite(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>
                  研发写操作（<code className="font-mono-code text-[var(--accent)]">write</code>）—
                  建任务/拆子任务/改状态/记工时
                </span>
              </label>
              <label
                className={cn(
                  "flex items-center gap-2",
                  currentUser.role !== "ADMIN"
                    ? "cursor-not-allowed text-[var(--text-muted)] opacity-50"
                    : "cursor-pointer text-[var(--text-primary)]"
                )}
              >
                <input
                  type="checkbox"
                  disabled={currentUser.role !== "ADMIN"}
                  checked={allowAdmin && currentUser.role === "ADMIN"}
                  onChange={(e) => setAllowAdmin(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>
                  项目管理（<code className="font-mono-code text-[var(--accent)]">admin</code>）—
                  项目 / 成员 / 工作流配置
                </span>
              </label>
            </div>

            <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                细粒度安全收紧（推荐开启）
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

              <div>
                <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                  限定项目白名单（不选则允许当前可见的全部项目）：
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {projects.map((p) => {
                    const checked = selectedProjects.includes(p.id);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() =>
                          setSelectedProjects((prev) =>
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
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">有效期</span>
                <select
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  className="orbit-input h-8 rounded-lg px-2 text-xs"
                >
                  <option value="7">7 天</option>
                  <option value="30">30 天</option>
                  <option value="90">90 天</option>
                  <option value="">永不过期</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={creating}
                className="orbit-btn-primary h-8 rounded-lg px-4 text-xs font-medium disabled:opacity-50"
              >
                {creating ? "签发中..." : "生成个人 PAT"}
              </button>
            </div>
          </form>
        </div>

        {/* Right: Built-in Real MCP JSON-RPC Sandbox */}
        <div className="orbit-card flex flex-col rounded-xl p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
              <Terminal className="h-4 w-4 text-[var(--text-muted)]" />
              <span>
                在线 MCP 协议调试器{" "}
                <code className="font-mono-code rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  /api/mcp
                </code>
              </span>
            </h2>
            <span className="font-mono-code text-[11px] text-[var(--text-muted)]">JSON-RPC 2.0</span>
          </div>

          <div className="mt-3.5 space-y-2.5 text-xs">
            <input
              value={testToken}
              onChange={(e) => setTestToken(e.target.value)}
              placeholder="粘贴 OAuth / PAT Bearer Token（orb_oat_... 或 orb_pat_...）"
              className="orbit-input h-9 w-full rounded-lg px-3 font-mono-code text-xs"
            />

            <div className="flex flex-wrap gap-2">
              <select
                value={testTool}
                onChange={(e) => {
                  const v = e.target.value;
                  setTestTool(v);
                  if (
                    v === "whoami" ||
                    v === "list_projects" ||
                    v === "list_team_members" ||
                    v === "tools/list" ||
                    v === "get_my_tasks" ||
                    v === "list_blockers"
                  ) {
                    setTestArgsJson("{}");
                  } else if (
                    v === "get_project_overview" ||
                    v === "get_gantt_schedule" ||
                    v === "get_git_integration"
                  ) {
                    setTestArgsJson(
                      JSON.stringify({ project: projects[0]?.key ?? "CORE" }, null, 2)
                    );
                  } else if (v === "get_time_report") {
                    setTestArgsJson(
                      JSON.stringify({ project: projects[0]?.key ?? "CORE" }, null, 2)
                    );
                  } else if (v === "transition_task_status") {
                    setTestArgsJson(
                      JSON.stringify({ task: "CORE-5", statusName: "已完成" }, null, 2)
                    );
                  } else if (v === "log_time") {
                    setTestArgsJson(
                      JSON.stringify({ task: "CORE-8", hours: 2, note: "Agent 协助排查日志" }, null, 2)
                    );
                  } else if (v === "create_team_member") {
                    setTestArgsJson(
                      JSON.stringify(
                        {
                          email: "dev@company.com",
                          name: "新研发成员",
                          title: "后端工程师",
                          role: "MEMBER",
                          password: "ChangeMe!2026",
                          dailyCapacityHours: 8,
                        },
                        null,
                        2
                      )
                    );
                  } else if (v === "create_workflow_status") {
                    setTestArgsJson(
                      JSON.stringify(
                        {
                          project: projects[0]?.key ?? "CORE",
                          name: "灰度验证",
                          category: "REVIEW",
                          color: "#2563eb",
                        },
                        null,
                        2
                      )
                    );
                  }
                }}
                className="orbit-input h-9 flex-1 rounded-lg px-2.5 font-mono-code text-xs"
              >
                <option value="tools/list">tools/list（查看该 Token 实际可见工具列表）</option>
                <option value="whoami">whoami（查看身份与权限约束）</option>
                <option value="list_projects">list_projects（查可见项目与进度）</option>
                <option value="list_team_members">list_team_members（查团队成员与产能）</option>
                <option value="get_project_overview">get_project_overview（查项目大盘）</option>
                <option value="get_my_tasks">get_my_tasks（查指派给我的任务）</option>
                <option value="list_blockers">list_blockers（查全部阻塞与超期）</option>
                <option value="get_gantt_schedule">get_gantt_schedule（查甘特排期与依赖）</option>
                <option value="get_time_report">get_time_report（查工时复盘分析）</option>
                <option value="get_git_integration">get_git_integration（查 Git 联动规则与记录）</option>
                <option value="transition_task_status">transition_task_status（写测试：推进状态）</option>
                <option value="log_time">log_time（写测试：记录耗时）</option>
                <option value="create_team_member">create_team_member（管理员：创建团队成员）</option>
                <option value="create_workflow_status">create_workflow_status（管理员：新增工作流状态列）</option>
              </select>

              <button
                type="button"
                disabled={testRunning}
                onClick={runSandboxCall}
                className="orbit-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {testRunning ? "执行中..." : "发起调用"}
              </button>
            </div>

            {testTool !== "tools/list" && (
              <textarea
                rows={3}
                value={testArgsJson}
                onChange={(e) => setTestArgsJson(e.target.value)}
                className="orbit-input w-full rounded-lg p-2.5 font-mono-code text-[11px]"
              />
            )}

            <pre className="min-h-56 max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 font-mono-code text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {testOutput || "// 点击「发起调用」可实时验证 Token 权限边界与返回结构"}
            </pre>
          </div>
        </div>
      </div>

      {/* Bottom Split: My Tokens / Admin Team Audit + Recent Agent Audit Log */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="orbit-card rounded-xl p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
              {isAdmin && tokenViewMode === "team"
                ? `团队全员 MCP 令牌审计 (${teamTokens.length})`
                : `已授权的 MCP 令牌 (${tokens.length})`}
            </h2>
            {isAdmin && (
              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setTokenViewMode("mine")}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-all",
                    tokenViewMode === "mine"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-muted)]"
                  )}
                >
                  我的 ({tokens.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTokenViewMode("team")}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-all",
                    tokenViewMode === "team"
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-muted)]"
                  )}
                >
                  <Users className="h-3 w-3" />
                  团队审计 ({teamTokens.filter((t) => t.isActive).length} 活跃)
                </button>
              </div>
            )}
          </div>

          <div className="mt-3.5">
            {loading ? (
              <div className="text-xs text-[var(--text-muted)]">加载中...</div>
            ) : visibleTokens.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-6 text-center text-xs text-[var(--text-muted)]">
                暂无已授权的 Agent 或令牌；通过 OAuth 弹窗登录、设备码授权或手动签发后都会展示在此并支持随时吊销。
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
                {visibleTokens.map((t) => {
                  const src = SOURCE_BADGE[t.source ?? "PAT"] ?? SOURCE_BADGE.PAT;
                  return (
                    <div
                      key={t.id}
                      className={cn(
                        "flex items-center justify-between gap-3 px-3.5 py-3",
                        !t.isActive && "opacity-55"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {t.owner && tokenViewMode === "team" && (
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                              <Avatar name={t.owner.name} color={t.owner.avatarColor} size="xs" />
                              <span>{t.owner.name}</span>
                              {t.owner.isDisabled && (
                                <span className="text-[10px] text-rose-500">(已停用)</span>
                              )}
                            </span>
                          )}
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {t.name}
                          </span>
                          <span className={cn("rounded border px-1.5 py-0.5 text-[10px] font-medium", src.cls)}>
                            {src.label}
                          </span>
                          <code className="font-mono-code rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            {t.tokenPrefix}••••
                          </code>
                          {!t.isActive && (
                            <span className="rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                              已失效
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {t.scopes.map((s) => (
                            <span
                              key={s}
                              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-code text-[var(--text-secondary)]"
                            >
                              {s}
                            </span>
                          ))}
                          {t.onlyAssignedToSelf && (
                            <span className="rounded bg-amber-500/12 px-1.5 py-0.5 text-amber-700 dark:text-amber-400">
                              仅限本人任务
                            </span>
                          )}
                          {t.allowedProjectIds && (
                            <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                              限定 {t.allowedProjectIds.length} 项目
                            </span>
                          )}
                          {t.lastUsedAt && (
                            <span className="text-[var(--text-muted)]">
                              最近调用：{new Date(t.lastUsedAt).toLocaleString("zh-CN")}
                            </span>
                          )}
                        </div>
                      </div>

                      {t.isActive && (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(t)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-rose-600 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 dark:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          吊销
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="orbit-card rounded-xl p-5 lg:col-span-5">
          <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
            近期 Agent 操作审计
          </h2>
          <div className="mt-3.5 divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
            {agentLogs.map((l) => (
              <div key={l.id} className="p-3 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Avatar
                    name={l.actorUser?.name ?? "Agent"}
                    color={l.actorUser?.avatarColor ?? "#52525b"}
                    size="xs"
                  />
                  <span className="font-medium text-[var(--text-primary)]">
                    {l.actorUser?.name}
                  </span>
                  <AgentBadge tokenName={l.mcpTokenName} />
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {l.summary}
                </p>
              </div>
            ))}
            {agentLogs.length === 0 && (
              <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                暂无 Agent 写入日志
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Revoke Token Confirmation Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={`确认吊销令牌「${revokeTarget?.name ?? ""}」`}
        subtitle="吊销后对应 Agent 的访问令牌、刷新令牌及已建立的 SSE 推送连接都将立即失效。"
        maxWidth="max-w-md"
      >
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={() => setRevokeTarget(null)}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void confirmRevoke()}
            className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-medium text-white hover:bg-rose-500"
          >
            确认立即吊销
          </button>
        </div>
      </Modal>
    </div>
  );
}
