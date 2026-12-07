"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { AgentBadge } from "@/components/domain";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonVariants,
  Card,
  ConfirmDialog,
  EmptyState,
  FadeIn,
  IconButton,
  PageHeader,
  SegmentedControl,
  Spinner,
  Text,
} from "@/design-system";
import { mcpApi, type McpDiagnosticCheck } from "@/client/api/mcp";
import { cn } from "@/shared/utils";
import type {
  ActivityItem,
  McpTokenItem,
  ProjectSummary,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";

const PLUGINS_REPO_SLUG = "T-Chen-CN/orbit-plugins";
const PLUGINS_REPO_URL = `https://github.com/${PLUGINS_REPO_SLUG}`;
const RELEASES_URL = "https://github.com/T-Chen-CN/orbit-collab/releases/latest";

type HarnessId =
  | "claude-code"
  | "antigravity"
  | "cursor"
  | "vscode"
  | "claude-desktop"
  | "gemini-cli"
  | "codex";

type CenterTab = "plugins" | "devices" | "diagnostics";

const HARNESS_OPTIONS: Array<{
  id: HarnessId;
  name: string;
  tag: string;
  tagline: string;
}> = [
  {
    id: "claude-code",
    name: "Claude Code",
    tag: "官方插件",
    tagline: "两条原生命令安装并自动更新，内置 33 工具 SOP 与斜杠指令",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    tag: "官方插件",
    tagline: "完整打包 Skills、Rules、Logo 与零配置 OAuth 2.1 连接器",
  },
  {
    id: "cursor",
    name: "Cursor",
    tag: "一键深链 + 插件",
    tagline: "支持一键唤起安装远程 MCP，或安装官方插件同步 .mdc 规则",
  },
  {
    id: "vscode",
    name: "VS Code",
    tag: "一键深链",
    tagline: "原生 vscode:mcp/install 深链直装，或复制 .vscode/mcp.json 团队共享",
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    tag: ".mcpb 安装包",
    tagline: "下载官方 .mcpb 双击安装，支持安装弹窗直接填入服务器地址",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    tag: "官方扩展",
    tagline: "一行 gemini extensions install 命令安装官方扩展并自动同步上下文",
  },
  {
    id: "codex",
    name: "Codex / 其他桌面端",
    tag: "通用插件",
    tagline: "适用于 Codex、Windsurf、Trae、Zed 等支持标准 MCP 插件的客户端",
  },
];

function encodeBase64Utf8(input: string): string {
  if (typeof window === "undefined") return "";
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return window.btoa(binary);
}

export function McpCenterView({
  currentUser,
  refreshSignal = 0,
  onToast,
}: {
  currentUser: UserSummary;
  projects: ProjectSummary[];
  refreshSignal?: number;
  onRefreshProject: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const isAdmin = currentUser.role === "ADMIN";
  const [activeTab, setActiveTab] = useState<CenterTab>("plugins");
  const [selectedHarness, setSelectedHarness] = useState<HarnessId>("claude-code");

  const [tokens, setTokens] = useState<McpTokenItem[]>([]);
  const [teamTokens, setTeamTokens] = useState<McpTokenItem[]>([]);
  const [tokenViewMode, setTokenViewMode] = useState<"mine" | "team">("mine");
  const [agentLogs, setAgentLogs] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState<McpTokenItem | null>(null);
  const [revoking, setRevoking] = useState(false);

  const [checks, setChecks] = useState<McpDiagnosticCheck[]>([]);
  const [checking, setChecking] = useState(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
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
          title: err instanceof Error ? err.message : "加载 AI 插件中心失败",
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
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      setCopiedKey(id);
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey((prev) => (prev === id ? null : prev));
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      onToast({ title: "浏览器剪贴板受限，请手动选中复制", variant: "error" });
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget || revoking) return;
    const target = revokeTarget;
    setRevoking(true);
    try {
      await mcpApi.revokeToken(target.id);
      setRevokeTarget(null);
      onToast({ title: `已吊销客户端授权「${target.name}」`, variant: "success" });
      await loadData(true);
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "吊销失败", variant: "error" });
    } finally {
      setRevoking(false);
    }
  }

  const runSelfCheck = useCallback(async () => {
    setChecking(true);
    try {
      const results = await mcpApi.runConnectivityCheck(origin);
      setChecks(results);
    } finally {
      setChecking(false);
    }
  }, [origin]);

  useEffect(() => {
    if (activeTab === "diagnostics" && checks.length === 0 && !checking) {
      void runSelfCheck();
    }
  }, [activeTab, checks.length, checking, runSelfCheck]);

  // Derived deep links & snippets
  const cursorDeeplink = useMemo(() => {
    const cfg = JSON.stringify({ type: "http", url: mcpEndpoint });
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=orbit&config=${encodeURIComponent(
      encodeBase64Utf8(cfg)
    )}`;
  }, [mcpEndpoint]);

  const vscodeDeeplink = useMemo(() => {
    const cfg = JSON.stringify({ name: "orbit", type: "http", url: mcpEndpoint });
    return `vscode:mcp/install?${encodeURIComponent(cfg)}`;
  }, [mcpEndpoint]);

  const vscodeMcpJson = useMemo(
    () =>
      JSON.stringify(
        {
          servers: {
            orbit: {
              type: "http",
              url: mcpEndpoint,
            },
          },
        },
        null,
        2
      ),
    [mcpEndpoint]
  );

  const sharedRepoMcpJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            orbit: {
              type: "http",
              url: mcpEndpoint,
            },
          },
        },
        null,
        2
      ),
    [mcpEndpoint]
  );

  const connectPrompt = `请调用 orbit_connect 连接到我们的 Orbit 服务器：${origin}`;
  const claudeCodeInstallCmd = `claude plugin marketplace add ${PLUGINS_REPO_SLUG}\nclaude plugin install orbit@orbit-plugins`;
  const antigravityInstallCmd = `git clone ${PLUGINS_REPO_URL}.git ~/.gemini/config/plugins/orbit`;
  const geminiCliInstallCmd = `gemini extensions install ${PLUGINS_REPO_URL}`;
  const codexInstallCmd = `git clone ${PLUGINS_REPO_URL}.git ~/.codex/plugins/orbit`;

  const activeMyTokenCount = tokens.filter((t) => t.isActive).length;
  const visibleTokens = isAdmin && tokenViewMode === "team" ? teamTokens : tokens;
  const activeHarnessMeta =
    HARNESS_OPTIONS.find((h) => h.id === selectedHarness) ?? HARNESS_OPTIONS[0];

  const isDirectOAuthHarness = selectedHarness === "vscode";

  return (
    <FadeIn className="mx-auto max-w-[1160px] space-y-6 px-6 py-6">
      {/* Header + Current Orbit Server URL Pill */}
      <PageHeader
        title="AI 插件与接入中心"
        description="安装 Orbit 官方跨端插件并绑定当前服务器地址，通过标准 OAuth 2.1 浏览器一键登录授权，零静态密钥安全协作。"
        actions={
          <Card padding="sm" className="shrink-0 py-2.5">
            <div className="text-micro font-semibold uppercase tracking-wider text-fg-muted">
              当前 Orbit 服务器地址
            </div>
            <div className="mt-1 flex items-center gap-2">
              <code className="font-mono-code text-caption font-medium text-accent">{origin}</code>
              <IconButton
                size="xs"
                onClick={() => void copyText("server-origin", origin)}
                title="复制当前服务器地址"
              >
                {copiedKey === "server-origin" ? (
                  <Check className="h-3.5 w-3.5 text-success" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </IconButton>
            </div>
          </Card>
        }
      />

      {/* Primary Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          size="sm"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: "plugins",
              label: "官方插件接入",
              icon: <PlugZap className="h-3.5 w-3.5" />,
            },
            {
              value: "devices",
              label: `已授权设备 (${activeMyTokenCount})`,
              icon: <ShieldCheck className="h-3.5 w-3.5" />,
            },
            {
              value: "diagnostics",
              label: "远程直连与自检",
              icon: <Terminal className="h-3.5 w-3.5" />,
            },
          ]}
        />

        <a
          href={PLUGINS_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-caption font-medium text-fg-secondary transition-colors hover:text-accent"
        >
          <Bot className="h-3.5 w-3.5" />
          <span>官方插件仓库 ({PLUGINS_REPO_SLUG})</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* TAB 1: Official Multi-Harness Plugin Onboarding */}
      {activeTab === "plugins" && (
        <div className="space-y-5">
          {/* Client Picker Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {HARNESS_OPTIONS.map((item) => {
              const selected = item.id === selectedHarness;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedHarness(item.id)}
                  className={cn(
                    "flex flex-col items-start rounded-card border p-3.5 text-left transition-colors duration-[var(--duration-fast)]",
                    selected
                      ? "border-accent bg-accent-soft"
                      : "border-hairline bg-surface hover:border-strong"
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-label font-semibold text-fg">{item.name}</span>
                    <Badge tone={selected ? "accent" : "neutral"} size="xs">
                      {item.tag}
                    </Badge>
                  </div>
                  <Text variant="micro" tone="secondary" className="mt-1.5 line-clamp-2 leading-relaxed">
                    {item.tagline}
                  </Text>
                </button>
              );
            })}
          </div>

          {/* 2-Step Guided Setup Card */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Step 1: Install Official Plugin */}
            <Card padding="md" className="flex flex-col justify-between space-y-4 lg:col-span-7">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone="accent" size="xs" className="font-mono-code">
                      STEP 1
                    </Badge>
                    <h2 className="text-label font-semibold text-fg">
                      安装 {activeHarnessMeta.name} 官方插件
                    </h2>
                  </div>
                  <Text as="span" variant="micro" tone="muted">
                    免 npm · 零硬编码域名
                  </Text>
                </div>

                {selectedHarness === "claude-code" && (
                  <div className="space-y-2.5">
                    <Text variant="caption" tone="secondary">
                      在终端执行以下两条官方插件命令，后续可通过 <code className="font-mono-code text-fg">/plugin</code> 自动同步更新：
                    </Text>
                    <div className="relative rounded-control border border-hairline bg-sidebar p-3.5">
                      <pre className="overflow-x-auto pr-16 font-mono-code text-caption leading-relaxed text-fg">
                        {claudeCodeInstallCmd}
                      </pre>
                      <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => void copyText("cmd-cc", claudeCodeInstallCmd)}
                        className="absolute right-2.5 top-2.5"
                      >
                        {copiedKey === "cmd-cc" ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedKey === "cmd-cc" ? "已复制" : "复制"}</span>
                      </Button>
                    </div>
                  </div>
                )}

                {selectedHarness === "antigravity" && (
                  <div className="space-y-2.5">
                    <Text variant="caption" tone="secondary">
                      将官方插件仓克隆至 Antigravity 插件目录，无需重启即可生效，并在 Customizations 页面统一启停：
                    </Text>
                    <div className="relative rounded-control border border-hairline bg-sidebar p-3.5">
                      <pre className="overflow-x-auto pr-16 font-mono-code text-caption leading-relaxed text-fg">
                        {antigravityInstallCmd}
                      </pre>
                      <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => void copyText("cmd-agy", antigravityInstallCmd)}
                        className="absolute right-2.5 top-2.5"
                      >
                        {copiedKey === "cmd-agy" ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedKey === "cmd-agy" ? "已复制" : "复制"}</span>
                      </Button>
                    </div>
                    <Text variant="micro" tone="muted">
                      内置单文件零依赖连接器、完整 33 工具 SOP、协作 Rules 与 3 条开箱即用推荐指令。
                    </Text>
                  </div>
                )}

                {selectedHarness === "cursor" && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-accent-border bg-accent-soft p-3.5">
                      <div>
                        <Text as="div" variant="caption" className="font-semibold text-fg">
                          方式 A：一键唤起 Cursor 直接挂载远程 MCP
                        </Text>
                        <Text as="div" variant="micro" tone="secondary" className="mt-0.5">
                          点击后直接打开 Cursor 写入当前 Orbit 端点并走 OAuth 2.1 自动授权
                        </Text>
                      </div>
                      <a
                        href={cursorDeeplink}
                        className={buttonVariants({ variant: "primary", size: "sm" })}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>一键安装到 Cursor</span>
                      </a>
                    </div>
                    <div className="space-y-1.5">
                      <Text variant="caption" tone="secondary">
                        方式 B：安装完整官方插件（含 <code className="font-mono-code text-fg">.mdc</code> 协作规则与 Skills）：
                      </Text>
                      <div className="flex items-center justify-between gap-2 rounded-control border border-hairline bg-sidebar px-3 py-2">
                        <code className="truncate font-mono-code text-caption text-fg">
                          {PLUGINS_REPO_URL}
                        </code>
                        <Button
                          variant="subtle"
                          size="xs"
                          onClick={() => void copyText("cursor-repo", PLUGINS_REPO_URL)}
                        >
                          {copiedKey === "cursor-repo" ? "已复制" : "复制地址"}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {selectedHarness === "vscode" && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-accent-border bg-accent-soft p-3.5">
                      <div>
                        <Text as="div" variant="caption" className="font-semibold text-fg">
                          一键唤起 VS Code / GitHub Copilot 安装
                        </Text>
                        <Text as="div" variant="micro" tone="secondary" className="mt-0.5">
                          使用标准 Streamable HTTP + OAuth 2.1，安装后首次调用自动弹浏览器登录
                        </Text>
                      </div>
                      <a
                        href={vscodeDeeplink}
                        className={buttonVariants({ variant: "primary", size: "sm" })}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>一键安装到 VS Code</span>
                      </a>
                    </div>
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-caption text-fg-muted">
                        <span>或提交至仓库 `.vscode/mcp.json` 与全团队共享</span>
                        <button
                          type="button"
                          onClick={() => void copyText("vscode-json", vscodeMcpJson)}
                          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                        >
                          {copiedKey === "vscode-json" ? "已复制" : "复制配置"}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-control border border-hairline bg-sidebar p-3 font-mono-code text-caption text-fg">
                        {vscodeMcpJson}
                      </pre>
                    </div>
                  </div>
                )}

                {selectedHarness === "claude-desktop" && (
                  <div className="space-y-3">
                    <Text variant="caption" tone="secondary">
                      下载官方零配置 <code className="font-mono-code text-fg">.mcpb</code> 桌面安装包，双击即可完成安装（安装弹窗可直接填入当前地址 <code className="font-mono-code text-accent">{origin}</code>）：
                    </Text>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <a
                        href={RELEASES_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonVariants({ variant: "primary", size: "sm" })}
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>前往 Releases 下载 orbit-desktop.mcpb</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void copyText("cd-origin", origin)}
                      >
                        {copiedKey === "cd-origin" ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedKey === "cd-origin" ? "已复制服务器地址" : "复制当前服务器地址"}</span>
                      </Button>
                    </div>
                  </div>
                )}

                {selectedHarness === "gemini-cli" && (
                  <div className="space-y-2.5">
                    <Text variant="caption" tone="secondary">
                      在终端执行一行官方扩展安装命令（自动载入 `GEMINI.md` 上下文与单文件连接器）：
                    </Text>
                    <div className="relative rounded-control border border-hairline bg-sidebar p-3.5">
                      <pre className="overflow-x-auto pr-16 font-mono-code text-caption leading-relaxed text-fg">
                        {geminiCliInstallCmd}
                      </pre>
                      <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => void copyText("cmd-gemini", geminiCliInstallCmd)}
                        className="absolute right-2.5 top-2.5"
                      >
                        {copiedKey === "cmd-gemini" ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedKey === "cmd-gemini" ? "已复制" : "复制"}</span>
                      </Button>
                    </div>
                  </div>
                )}

                {selectedHarness === "codex" && (
                  <div className="space-y-2.5">
                    <Text variant="caption" tone="secondary">
                      克隆官方插件仓库至对应桌面端插件目录（或配置 MCP 运行 `node &lt;插件目录&gt;/dist/orbit-mcp.mjs`）：
                    </Text>
                    <div className="relative rounded-control border border-hairline bg-sidebar p-3.5">
                      <pre className="overflow-x-auto pr-16 font-mono-code text-caption leading-relaxed text-fg">
                        {codexInstallCmd}
                      </pre>
                      <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => void copyText("cmd-codex", codexInstallCmd)}
                        className="absolute right-2.5 top-2.5"
                      >
                        {copiedKey === "cmd-codex" ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedKey === "cmd-codex" ? "已复制" : "复制"}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-3 text-micro text-fg-muted">
                <Badge tone="neutral" size="xs">33 个分级工具</Badge>
                <Badge tone="neutral" size="xs">只读免审批注解</Badge>
                <Badge tone="neutral" size="xs">3 个内置工作流 Prompt</Badge>
                <Badge tone="neutral" size="xs">多实例随时切换</Badge>
              </div>
            </Card>

            {/* Step 2: Bind Server URL & Authorize */}
            <Card padding="md" className="flex flex-col justify-between space-y-4 lg:col-span-5">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Badge tone="primary" size="xs" className="font-mono-code">
                    STEP 2
                  </Badge>
                  <h2 className="text-label font-semibold text-fg">
                    {isDirectOAuthHarness ? "浏览器点击一次「同意授权」" : "对话里发送服务器地址并授权"}
                  </h2>
                </div>

                {isDirectOAuthHarness ? (
                  <Text variant="caption" tone="secondary" className="leading-relaxed">
                    点击左侧「一键安装到 VS Code」后，在聊天窗口直接向 Copilot 提问（例如「看看 Orbit 里指派给我的任务」），VS Code 会自动弹出浏览器进入 Orbit OAuth 2.1 授权页，点一次「同意授权并连接」即可永久生效。
                  </Text>
                ) : (
                  <>
                    <Text variant="caption" tone="secondary" className="leading-relaxed">
                      插件装好后无需改任何 JSON 文件，直接把下面这句话发给你的 AI 助手，它会自动拉起浏览器完成 OAuth 2.1 登录并记住当前实例：
                    </Text>
                    <div className="rounded-control border border-hairline bg-sidebar p-3">
                      <div className="flex items-start justify-between gap-2">
                        <code className="break-all font-mono-code text-caption leading-relaxed text-fg">
                          {connectPrompt}
                        </code>
                        <IconButton
                          size="xs"
                          onClick={() => void copyText("connect-prompt", connectPrompt)}
                          title="复制绑定指令"
                        >
                          {copiedKey === "connect-prompt" ? (
                            <Check className="h-3.5 w-3.5 text-success" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </IconButton>
                      </div>
                    </div>
                  </>
                )}

                <Alert tone="info">
                  首次绑定完成后，若当前客户端（如部分版本 Cursor）未自动刷新工具列表，手动刷新/重载一次 Orbit MCP 服务即可；之后每次启动都会自动加载完整权限工具并静默续期。
                </Alert>
              </div>

              <div className="border-t border-hairline pt-3 text-caption text-fg-muted">
                当前身份：<strong className="text-fg">{currentUser.name}</strong>（{currentUser.role}）·
                {currentUser.role === "ADMIN"
                  ? " 管理员授权时可按需开启 admin 管理工具"
                  : currentUser.role === "VIEWER"
                  ? " 访客账号自动仅暴露 13 个只读工具"
                  : " 成员账号全局仅限修改本人任务，安全可控"}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: Authorized Devices & Agent Audit Log */}
      {activeTab === "devices" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <Card padding="md" className="lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Text variant="label" className="font-semibold">
                {isAdmin && tokenViewMode === "team"
                  ? `团队已授权 AI 客户端审计 (${teamTokens.length})`
                  : `我已授权的 AI 客户端 (${tokens.length})`}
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
                  title="暂无已授权的 AI 客户端"
                  description="安装官方插件并完成 OAuth 2.1 浏览器登录后，所有活跃会话都会集中显示在此，支持随时一键吊销。"
                  className="border-dashed border-strong"
                />
              ) : (
                <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
                  {visibleTokens.map((t) => (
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
                          <Badge tone="accent" size="xs">
                            OAuth 2.1
                          </Badge>
                          <code className="rounded bg-surface px-1.5 py-0.5 font-mono-code text-caption text-fg-secondary">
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
                  ))}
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
      )}

      {/* TAB 3: Direct Remote OAuth & 1-Click Connectivity Self-Check */}
      {activeTab === "diagnostics" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: 1-Click Self Check */}
          <Card padding="md" className="space-y-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-label font-semibold text-fg">OAuth 2.1 与 MCP 连通性自检</h2>
                <Text variant="caption" tone="muted" className="mt-0.5">
                  一键验证远程发现端点、HTTPS 配置与 401 授权质询头是否就绪
                </Text>
              </div>
              <Button variant="secondary" size="sm" loading={checking} onClick={() => void runSelfCheck()}>
                {!checking && <RefreshCw className="h-3.5 w-3.5" />}
                <span>{checking ? "检测中..." : "重新检测"}</span>
              </Button>
            </div>

            <div className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-sidebar">
              {checks.length === 0 && checking ? (
                <div className="flex items-center gap-2 p-4 text-caption text-fg-muted">
                  <Spinner size="xs" />
                  <span>正在探测当前实例的 MCP 与 OAuth 发现端点...</span>
                </div>
              ) : (
                checks.map((c) => (
                  <div key={c.id} className="flex items-start gap-2.5 px-3.5 py-3">
                    {c.status === "pass" ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    ) : c.status === "warn" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                    )}
                    <div className="min-w-0">
                      <div className="text-caption font-semibold text-fg">{c.label}</div>
                      <Text variant="micro" tone="secondary" className="mt-0.5 leading-relaxed">
                        {c.detail}
                      </Text>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          {/* Right: Project-Level .mcp.json Direct OAuth 2.1 Snippet */}
          <Card padding="md" className="flex flex-col justify-between space-y-4 lg:col-span-5">
            <div className="space-y-3">
              <div>
                <h2 className="text-label font-semibold text-fg">团队仓库共享 `.mcp.json`（原生直连）</h2>
                <Text variant="caption" tone="secondary" className="mt-1 leading-relaxed">
                  如果不使用官方插件，也可以直接将以下极简配置提交到业务代码仓根目录，支持远程 Streamable HTTP OAuth 2.1 的客户端会自动拉起浏览器授权：
                </Text>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-caption text-fg-muted">
                  <code className="font-mono-code text-accent">{mcpEndpoint}</code>
                  <button
                    type="button"
                    onClick={() => void copyText("repo-mcp-json", sharedRepoMcpJson)}
                    className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                  >
                    {copiedKey === "repo-mcp-json" ? "已复制" : "复制 JSON"}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-control border border-hairline bg-sidebar p-3 font-mono-code text-caption text-fg">
                  {sharedRepoMcpJson}
                </pre>
              </div>
            </div>

            <div className="border-t border-hairline pt-3 text-micro text-fg-muted">
              发现端点：<code className="font-mono-code text-fg">/.well-known/oauth-protected-resource/api/mcp</code>
            </div>
          </Card>
        </div>
      )}

      {/* Revoke Token Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={confirmRevoke}
        loading={revoking}
        title={`确认吊销客户端授权「${revokeTarget?.name ?? ""}」`}
        description="吊销后对应客户端的访问令牌、刷新令牌及已建立的 SSE 推送连接都将立即失效。"
        confirmLabel="确认立即吊销"
        variant="danger"
      />
    </FadeIn>
  );
}
