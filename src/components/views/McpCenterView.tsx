"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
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
import { AgentBadge } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FadeIn,
  Field,
  IconButton,
  Input,
  PageHeader,
  SegmentedControl,
  Select,
  Spinner,
  Text,
  Textarea,
} from "@/design-system";
import { mcpApi, oauthApi } from "@/client/api";
import { cn } from "@/shared/utils";
import {
  ActivityItem,
  McpTokenItem,
  ProjectSummary,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";

const SOURCE_BADGE: Record<string, { label: string; tone: "accent" | "primary" | "neutral" }> = {
  OAUTH: { label: "OAuth 2.1", tone: "accent" },
  DEVICE: { label: "设备码授权", tone: "primary" },
  PAT: { label: "手动 PAT", tone: "neutral" },
};

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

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
  const [revoking, setRevoking] = useState(false);

  // Manual PAT form
  const [tokenName, setTokenName] = useState(`${currentUser.name}-AI研发助手`);
  const [allowWrite, setAllowWrite] = useState(currentUser.role !== "VIEWER");
  const [allowAdmin, setAllowAdmin] = useState(false);
  const effectiveOnlyAssignedToSelf = currentUser.role !== "ADMIN";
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
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Live Device-Flow demo trigger
  const [demoDevice, setDemoDevice] = useState<{
    device_code: string;
    user_code: string;
    verification_uri_complete: string;
  } | null>(null);
  const [startingDemoDevice, setStartingDemoDevice] = useState(false);
  const [claimingDemoDevice, setClaimingDemoDevice] = useState(false);

  // Built-in live MCP JSON-RPC Sandbox tester
  const [testToken, setTestToken] = useState("");
  const [showTestToken, setShowTestToken] = useState(false);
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

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const abortControllerRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const prevRefreshSignalRef = useRef(refreshSignal);

  const loadData = useCallback(async (silent = false) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++reqSeqRef.current;

    if (!silent) setLoading(true);
    try {
      const res = await mcpApi.listTokens({ signal: controller.signal });
      if (seq !== reqSeqRef.current) return;
      setTokens(res.tokens);
      setTeamTokens(res.teamTokens ?? []);
      setAgentLogs(res.agentActivities);
    } catch (err) {
      if (
        controller.signal.aborted ||
        seq !== reqSeqRef.current ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      if (!silent) {
        onToastRef.current({
          title: err instanceof Error ? err.message : "加载 MCP 中心失败",
          variant: "error",
        });
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadData(false);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  // Auto-refresh token list & agent audit log ONLY when refreshSignal increments
  useEffect(() => {
    if (refreshSignal !== prevRefreshSignalRef.current) {
      prevRefreshSignalRef.current = refreshSignal;
      if (refreshSignal > 0) {
        void loadData(true);
      }
    }
  }, [refreshSignal, loadData]);

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      setCopiedKey(id);
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey((prev) => (prev === id ? null : prev));
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      onToast({ title: "浏览器剪贴板受限，请手动选中复制", variant: "error" });
    }
  }

  async function handleStartDemoDeviceFlow() {
    if (startingDemoDevice) return;
    setStartingDemoDevice(true);
    try {
      const res = await oauthApi.startDeviceFlow("演示 AI Agent");
      setDemoDevice(res);
      onToast({
        title: `已生成登录授权链接（确认码 ${res.user_code}）`,
        description: "点击打开链接同意授权，再点「领取 Token」即可自动填入下方调试器",
        variant: "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "发起失败", variant: "error" });
    } finally {
      setStartingDemoDevice(false);
    }
  }

  async function handleClaimDemoDeviceToken() {
    if (!demoDevice || claimingDemoDevice) return;
    setClaimingDemoDevice(true);
    try {
      const data = await oauthApi.pollDeviceToken(demoDevice.device_code);
      if (!data.ok || !data.access_token) {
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
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "领取 Token 失败，请稍后重试",
        variant: "error",
      });
    } finally {
      setClaimingDemoDevice(false);
    }
  }

  async function handleMintToken(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const scopes: string[] = ["read"];
      if (allowWrite && currentUser.role !== "VIEWER") scopes.push("write");
      if (allowAdmin && currentUser.role === "ADMIN") scopes.push("admin");

      const res = await mcpApi.mintToken({
        name: tokenName,
        scopes,
        onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
        allowedProjectIds: selectedProjects.length > 0 ? selectedProjects : null,
        expiresInDays: expiresInDays ? Number(expiresInDays) : null,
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
    if (!revokeTarget || revoking) return;
    const target = revokeTarget;
    setRevoking(true);
    try {
      await mcpApi.revokeToken(target.id);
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
    } finally {
      setRevoking(false);
    }
  }

  async function runSandboxCall() {
    if (!testToken.trim()) {
      onToast({ title: "请先通过上方授权或签发一个 MCP Bearer Token", variant: "error" });
      return;
    }
    let parsedArgs: Record<string, unknown> = {};
    if (testTool !== "tools/list") {
      try {
        const parsed: unknown = testArgsJson.trim() ? JSON.parse(testArgsJson) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          onToast({
            title: "工具参数必须是 JSON 对象（例如 {\"project\": \"CORE\"}）",
            variant: "error",
          });
          return;
        }
        parsedArgs = parsed as Record<string, unknown>;
      } catch {
        onToast({ title: "工具参数不是合法的 JSON 格式", variant: "error" });
        return;
      }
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

      const res = await mcpApi.invokeRpc(testToken.trim(), payload);
      const text = res.text;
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
    <FadeIn className="mx-auto max-w-[1200px] space-y-6 px-6 py-6">
      {/* Header + Endpoint Pill */}
      <PageHeader
        title="开放 MCP 接入中心"
        description={
          <>
            内置标准远程 MCP 发现端点（
            <code className="font-mono-code text-fg">/.well-known/oauth-protected-resource</code>
            ）与 OAuth 2.1 + PKCE / 设备码登录流，浏览器账密授权即可安全接入。
          </>
        }
        actions={
          <Card padding="sm" className="shrink-0 py-2.5">
            <div className="text-micro font-semibold uppercase tracking-wider text-fg-muted">
              Streamable HTTP Endpoint
            </div>
            <div className="mt-1 flex items-center gap-2">
              <code className="font-mono-code text-caption font-medium text-accent">
                {mcpEndpoint}
              </code>
              <IconButton
                size="xs"
                onClick={() => void copyText("endpoint", mcpEndpoint)}
                title="复制 MCP 端点"
              >
                {copiedKey === "endpoint" ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </IconButton>
            </div>
          </Card>
        }
      />

      {/* Primary Zero-Manual-Token Onboarding Cards */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Card 1: Standard MCP OAuth 2.1 Single-URL Setup */}
        <Card padding="md" className="flex flex-col justify-between lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
                <Sparkles className="h-4 w-4 text-accent" />
                方式 1：单行 URL 自动弹框登录
              </h2>
              <Badge tone="neutral" size="xs" className="font-mono-code">
                OAuth 2.1
              </Badge>
            </div>
            <Text variant="caption" tone="secondary" className="mt-1.5 leading-relaxed">
              适用于 Antigravity / Cursor / Claude / VS Code。首次连接自动拉起浏览器登录并勾选权限，零明文密钥：
            </Text>
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-caption text-fg-muted">
                <span>极简配置</span>
                <button
                  type="button"
                  onClick={() => void copyText("oauth-json", singleUrlOAuthConfig)}
                  className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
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
              <pre className="overflow-x-auto rounded-control border border-hairline bg-sidebar p-3 font-mono-code text-caption text-fg">
                {singleUrlOAuthConfig}
              </pre>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-hairline pt-3 text-caption text-fg-muted">
            <span>① 填 URL</span>
            <span>→</span>
            <span>② 自动弹登录页</span>
            <span>→</span>
            <span>③ 换发短期 Token + 原子续期</span>
          </div>
        </Card>

        {/* Card 2: Device Flow Prompt + Live Test */}
        <Card padding="md" className="flex flex-col justify-between lg:col-span-7">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
                <MessageSquareCode className="h-4 w-4 text-fg-muted" />
                方式 2：发给 Agent 一段话 → 设备码链接授权
              </h2>
              <Button
                variant="subtle"
                size="xs"
                onClick={() => void copyText("agent-prompt", agentPromptText)}
              >
                {copiedKey === "agent-prompt" ? (
                  <>
                    <Check className="h-3 w-3 text-success" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>复制提示词</span>
                  </>
                )}
              </Button>
            </div>

            <pre className="mt-3 whitespace-pre-wrap break-words rounded-control border border-hairline bg-sidebar p-3 font-mono-code text-caption leading-relaxed text-fg-secondary">
              {agentPromptText}
            </pre>
          </div>

          <div className="mt-3.5 rounded-control border border-hairline bg-sidebar p-3">
            {!demoDevice ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Text as="span" variant="caption" tone="secondary">
                  立即验证「设备码生成 → 网页登录授权 → 自动换领 Token」完整链路
                </Text>
                <Button
                  variant="primary"
                  size="sm"
                  loading={startingDemoDevice}
                  onClick={() => void handleStartDemoDeviceFlow()}
                >
                  {!startingDemoDevice && <Sparkles className="h-3.5 w-3.5" />}
                  <span>{startingDemoDevice ? "生成中..." : "发起设备码授权测试"}</span>
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Text as="span" variant="caption">
                  第 1 步：打开授权页（确认码{" "}
                  <strong className="font-mono-code text-accent">{demoDevice.user_code}</strong>）
                </Text>
                <div className="flex items-center gap-2">
                  {isSafeHttpUrl(demoDevice.verification_uri_complete) && (
                    <a
                      href={demoDevice.verification_uri_complete}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 items-center gap-1 rounded-control border border-hairline bg-surface px-2.5 text-caption font-medium text-fg transition-colors hover:border-strong"
                    >
                      打开授权页
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <Button
                    variant="primary"
                    size="xs"
                    loading={claimingDemoDevice}
                    onClick={() => void handleClaimDemoDeviceToken()}
                  >
                    {claimingDemoDevice ? "领取中..." : "第 2 步：领取 Token"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Newly Minted One-Time PAT Secret Banner */}
      {mintedSecret && (
        <Card className="relative space-y-3 overflow-hidden border-success-border p-4 pl-5">
          <span className="absolute inset-y-0 left-0 w-[3px] bg-success-solid" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-label font-semibold text-success">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              PAT「{mintedSecret.name}」已签发（明文仅展示这一次，请立即保存）
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="subtle"
                size="xs"
                onClick={() => void copyText("raw", mintedSecret.rawToken)}
              >
                {copiedKey === "raw" ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>复制 Token</span>
              </Button>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => setMintedSecret(null)}
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span>我已妥善保存，隐藏密钥</span>
              </Button>
            </div>
          </div>
          <div className="rounded-control border border-hairline bg-sidebar px-3 py-2 font-mono-code text-caption break-all text-fg">
            {mintedSecret.rawToken}
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between text-caption text-fg-secondary">
              <span>静态 Header 配置 JSON（适用于 CI / 无浏览器脚本）</span>
              <button
                type="button"
                onClick={() => void copyText("json", patClientConfigSnippet)}
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                {copiedKey === "json" ? "已复制" : "复制 JSON"}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-control border border-hairline bg-sidebar p-3 font-mono-code text-caption text-fg-secondary">
              {patClientConfigSnippet}
            </pre>
          </div>
        </Card>
      )}

      {/* Middle Split: Manual PAT Minting + Real JSON-RPC Sandbox */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Manual PAT Form */}
        <Card padding="md" className="lg:col-span-5">
          <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
            <KeyRound className="h-4 w-4 text-fg-muted" />
            备用方式：手动签发个人 PAT
          </h2>
          <Text variant="caption" tone="muted" className="mt-1">
            当前身份：<strong className="text-fg-secondary">{currentUser.name}</strong>（
            {currentUser.role}），权限上限自动受角色约束。
          </Text>

          <form onSubmit={handleMintToken} className="mt-4 space-y-3.5 text-caption">
            <Field label="Token 标识名称" required>
              <Input
                required
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="例如：GitHub Actions 巡检机器人"
              />
            </Field>

            <div className="space-y-2 rounded-card border border-hairline bg-sidebar p-3">
              <Text variant="caption" tone="secondary" className="font-semibold">
                权限范围（上限：{currentUser.role}）
              </Text>
              <label className="flex items-center gap-2 text-fg">
                <input type="checkbox" checked readOnly className="accent-accent" />
                <span>
                  只读查询（<code className="font-mono-code text-accent">read</code>）—
                  查项目/看板/甘特/负载/阻塞
                </span>
              </label>
              <label
                className={cn(
                  "flex items-center gap-2",
                  currentUser.role === "VIEWER"
                    ? "cursor-not-allowed text-fg-muted opacity-50"
                    : "cursor-pointer text-fg"
                )}
              >
                <input
                  type="checkbox"
                  disabled={currentUser.role === "VIEWER"}
                  checked={allowWrite && currentUser.role !== "VIEWER"}
                  onChange={(e) => setAllowWrite(e.target.checked)}
                  className="accent-accent"
                />
                <span>
                  研发写操作（<code className="font-mono-code text-accent">write</code>）—
                  建任务/拆子任务/改状态/记工时
                </span>
              </label>
              <label
                className={cn(
                  "flex items-center gap-2",
                  currentUser.role !== "ADMIN"
                    ? "cursor-not-allowed text-fg-muted opacity-50"
                    : "cursor-pointer text-fg"
                )}
              >
                <input
                  type="checkbox"
                  disabled={currentUser.role !== "ADMIN"}
                  checked={allowAdmin && currentUser.role === "ADMIN"}
                  onChange={(e) => setAllowAdmin(e.target.checked)}
                  className="accent-accent"
                />
                <span>
                  项目管理（<code className="font-mono-code text-accent">admin</code>）—
                  项目 / 成员 / 工作流配置
                </span>
              </label>
            </div>

            <div className="space-y-2.5 rounded-card border border-hairline bg-sidebar p-3">
              <div className="flex items-center gap-1.5 text-caption font-semibold text-fg">
                <ShieldAlert className="h-3.5 w-3.5 text-warning" />
                细粒度安全约束
              </div>
              {currentUser.role === "MEMBER" ? (
                <label className="flex cursor-not-allowed items-start gap-2 text-fg">
                  <input
                    type="checkbox"
                    checked={true}
                    disabled
                    readOnly
                    className="mt-0.5 accent-accent"
                  />
                  <span>
                    <strong>仅限操作本人任务（全局强制）</strong>
                    <span className="mt-0.5 block text-fg-muted">
                      普通成员全局仅限操作指派给本人的任务（管理员豁免）
                    </span>
                  </span>
                </label>
              ) : currentUser.role === "ADMIN" ? (
                <div className="flex items-start gap-2 rounded-control border border-hairline bg-surface px-2.5 py-2 text-fg-secondary">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>
                    <strong className="text-fg">管理员豁免「仅限本人任务」限制</strong>
                    <span className="mt-0.5 block text-fg-muted">
                      ADMIN 令牌免受指派归属限制，可按授权范围与项目白名单操作团队任务。
                    </span>
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-control border border-hairline bg-surface px-2.5 py-2 text-fg-secondary">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-muted" />
                  <span>
                    <strong className="text-fg">只读访客角色</strong>
                    <span className="mt-0.5 block text-fg-muted">
                      当前账号仅支持只读查询（read），不可执行任务写操作。
                    </span>
                  </span>
                </div>
              )}

              <div>
                <Text variant="caption" tone="secondary" className="mb-1.5">
                  限定项目白名单（不选则允许当前可见的全部项目）：
                </Text>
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
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <Text as="span" variant="caption" tone="secondary">
                  有效期
                </Text>
                <Select
                  size="sm"
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  className="w-auto"
                >
                  <option value="7">7 天</option>
                  <option value="30">30 天</option>
                  <option value="90">90 天</option>
                  <option value="">永不过期</option>
                </Select>
              </div>
              <Button type="submit" variant="primary" size="sm" loading={creating}>
                {creating ? "签发中..." : "生成个人 PAT"}
              </Button>
            </div>
          </form>
        </Card>

        {/* Right: Built-in Real MCP JSON-RPC Sandbox */}
        <Card padding="md" className="flex flex-col lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-label font-semibold text-fg">
              <Terminal className="h-4 w-4 text-fg-muted" />
              <span className="flex items-center gap-1.5">
                在线 MCP 协议调试器
                <Badge tone="neutral" size="xs" className="font-mono-code">
                  /api/mcp
                </Badge>
              </span>
            </h2>
            <Text as="span" variant="mono" tone="muted">
              JSON-RPC 2.0
            </Text>
          </div>

          <div className="mt-3.5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Input
                type={showTestToken ? "text" : "password"}
                autoComplete="off"
                value={testToken}
                onChange={(e) => setTestToken(e.target.value)}
                placeholder="粘贴 OAuth / PAT Bearer Token（orb_oat_... 或 orb_pat_...）"
                className="flex-1 font-mono-code text-caption"
              />
              <IconButton
                variant="secondary"
                size="md"
                onClick={() => setShowTestToken((prev) => !prev)}
                title={showTestToken ? "隐藏 Token 明文" : "显示 Token 明文"}
                aria-label={showTestToken ? "隐藏 Token 明文" : "显示 Token 明文"}
              >
                {showTestToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </IconButton>
            </div>

            <div className="flex flex-wrap gap-2">
              <Select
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
                className="flex-1 font-mono-code text-caption"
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
              </Select>

              <Button
                variant="primary"
                size="md"
                loading={testRunning}
                onClick={runSandboxCall}
              >
                {!testRunning && <Play className="h-3.5 w-3.5" />}
                <span>{testRunning ? "执行中..." : "发起调用"}</span>
              </Button>
            </div>

            {testTool !== "tools/list" && (
              <Textarea
                rows={3}
                value={testArgsJson}
                onChange={(e) => setTestArgsJson(e.target.value)}
                className="font-mono-code text-caption"
              />
            )}

            <pre className="min-h-56 max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-control border border-hairline bg-sidebar p-3 font-mono-code text-caption leading-relaxed text-fg-secondary">
              {testOutput || "// 点击「发起调用」可实时验证 Token 权限边界与返回结构"}
            </pre>
          </div>
        </Card>
      </div>

      {/* Bottom Split: My Tokens / Admin Team Audit + Recent Agent Audit Log */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card padding="md" className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text variant="label" className="font-semibold">
              {isAdmin && tokenViewMode === "team"
                ? `团队全员 MCP 令牌审计 (${teamTokens.length})`
                : `已授权的 MCP 令牌 (${tokens.length})`}
            </Text>
            {isAdmin && (
              <SegmentedControl
                size="xs"
                value={tokenViewMode}
                onChange={setTokenViewMode}
                options={[
                  { value: "mine", label: `我的 (${tokens.length})` },
                  {
                    value: "team",
                    label: `团队审计 (${teamTokens.filter((t) => t.isActive).length} 活跃)`,
                    icon: <Users className="h-3 w-3" />,
                  },
                ]}
              />
            )}
          </div>

          <div className="mt-3.5">
            {loading ? (
              <div className="flex items-center gap-2 text-caption text-fg-muted">
                <Spinner size="xs" />
                <span>加载中...</span>
              </div>
            ) : visibleTokens.length === 0 ? (
              <EmptyState
                title="暂无已授权的 Agent 或令牌"
                description="通过 OAuth 弹窗登录、设备码授权或手动签发后都会展示在此并支持随时吊销。"
                className="border-dashed border-strong"
              />
            ) : (
              <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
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
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-surface px-1.5 py-0.5 text-caption font-medium text-fg">
                              <Avatar name={t.owner.name} color={t.owner.avatarColor} size="xs" />
                              <span>{t.owner.name}</span>
                              {t.owner.isDisabled && (
                                <span className="text-micro text-danger">(已停用)</span>
                              )}
                            </span>
                          )}
                          <Text as="span" variant="label" className="font-semibold">
                            {t.name}
                          </Text>
                          <Badge tone={src.tone} size="xs">
                            {src.label}
                          </Badge>
                          <code className="font-mono-code rounded bg-surface px-1.5 py-0.5 text-caption text-fg-secondary">
                            {t.tokenPrefix}••••
                          </code>
                          {!t.isActive && (
                            <Badge tone="danger" size="xs">
                              已失效
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {t.scopes.map((s) => (
                            <Badge key={s} tone="neutral" size="xs" className="bg-surface font-mono-code">
                              {s}
                            </Badge>
                          ))}
                          {t.onlyAssignedToSelf && (
                            <Badge tone="warning" size="xs">
                              仅限本人任务
                            </Badge>
                          )}
                          {t.allowedProjectIds && (
                            <Badge tone="accent" size="xs">
                              限定 {t.allowedProjectIds.length} 项目
                            </Badge>
                          )}
                          {t.lastUsedAt && (
                            <Text as="span" variant="micro" tone="muted">
                              最近调用：{new Date(t.lastUsedAt).toLocaleString("zh-CN")}
                            </Text>
                          )}
                        </div>
                      </div>

                      {t.isActive && (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => setRevokeTarget(t)}
                          className="border-hairline text-danger hover:border-danger-border hover:bg-danger-soft"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>吊销</span>
                        </Button>
                      )}
                    </div>
                  );
                })}
              </Card>
            )}
          </div>
        </Card>

        <Card padding="md" className="lg:col-span-5">
          <Text variant="label" className="font-semibold">
            近期 Agent 操作审计
          </Text>
          <Card elevation="flat" className="mt-3.5 divide-y divide-hairline overflow-hidden bg-sidebar">
            {agentLogs.map((l) => (
              <div key={l.id} className="p-3 text-caption">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Avatar
                    name={l.actorUser?.name ?? "Agent"}
                    color={l.actorUser?.avatarColor ?? "#52525b"}
                    size="xs"
                  />
                  <Text as="span" variant="caption" className="font-medium">
                    {l.actorUser?.name}
                  </Text>
                  <AgentBadge tokenName={l.mcpTokenName} />
                </div>
                <Text variant="caption" tone="secondary" className="mt-1 leading-relaxed">
                  {l.summary}
                </Text>
              </div>
            ))}
            {agentLogs.length === 0 && (
              <div className="p-6 text-center text-caption text-fg-muted">暂无 Agent 写入日志</div>
            )}
          </Card>
        </Card>
      </div>

      {/* Revoke Token Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={confirmRevoke}
        loading={revoking}
        title={`确认吊销令牌「${revokeTarget?.name ?? ""}」`}
        description="吊销后对应 Agent 的访问令牌、刷新令牌及已建立的 SSE 推送连接都将立即失效。"
        confirmLabel="确认立即吊销"
        variant="danger"
      />
    </FadeIn>
  );
}
