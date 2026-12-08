"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  MessageSquareText,
  Pencil,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  X,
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
  Input,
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
  | "antigravity"
  | "claude-code"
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
    id: "antigravity",
    name: "Antigravity",
    tag: "发提示词自动装",
    tagline: "复制一句话发给 Antigravity，自动装好官方插件并给出 OAuth 授权链接",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    tag: "发提示词 / CLI",
    tagline: "发给 Claude Code 自动添加插件市场并接入，内置 33 工具 SOP 与斜杠指令",
  },
  {
    id: "cursor",
    name: "Cursor",
    tag: "一键深链 + 提示词",
    tagline: "点按钮一键唤起 Cursor 安装，或发提示词安装含 .mdc 规则的完整插件",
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
    tag: "发提示词 / 扩展",
    tagline: "发提示词或一行扩展命令自动安装官方扩展与 GEMINI.md 上下文",
  },
  {
    id: "codex",
    name: "Codex / 其他桌面端",
    tag: "发提示词自动装",
    tagline: "适用于 Codex、Windsurf、Trae、Zed 等桌面端 Agent，按各自规范自动安装",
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

function buildInstallPrompt(harness: HarnessId, origin: string): string {
  if (harness === "antigravity") {
    return `请帮我安装并接入 Orbit 官方插件（仓库：${PLUGINS_REPO_URL}，服务器地址：${origin}）：
1. 按你的插件规范，将 ${PLUGINS_REPO_URL} 安装为名为 orbit 的插件（若已安装则拉取更新；无需手改全局 config.json），完成后给我插件管理链接。
2. 插件生效后，调用 orbit_connect 连接到 ${origin}，将返回的一次性 OAuth 2.1 授权链接直接发给我（不要用内置浏览器代开），等我在系统浏览器点击同意后再调用 orbit_connection_status 验证连接成功。`;
  }

  if (harness === "claude-code") {
    return `请帮我安装并接入 Orbit 官方插件（仓库：${PLUGINS_REPO_SLUG}，服务器地址：${origin}）：
1. 为 Claude Code 添加官方插件市场 ${PLUGINS_REPO_SLUG} 并安装 orbit@orbit-plugins（如果当前会话需我手动执行 /plugin，请直接给出命令）。
2. 插件加载后，调用 orbit_connect 连接到 ${origin}，把返回的一次性 OAuth 2.1 授权链接发给我（不要用内置浏览器代开），等我在系统浏览器完成授权后用 whoami 验证接入成功。`;
  }

  if (harness === "cursor") {
    return `请帮我安装并接入 Orbit 官方插件（仓库：${PLUGINS_REPO_URL}，服务器地址：${origin}）：
1. 请按 Cursor 插件规范引入 ${PLUGINS_REPO_URL}（包含 rules/orbit.mdc、skills/orbit 与内置 MCP 连接器）。
2. 加载后调用 orbit_connect 连接到 ${origin}，把返回的一次性 OAuth 2.1 授权链接直接发给我（不要用内置浏览器代开），等我在系统浏览器同意授权后验证连接；若 Cursor 首次绑定后需要重载一次 MCP 刷新工具列表，请提醒我操作。`;
  }

  if (harness === "gemini-cli") {
    return `请帮我安装并接入 Orbit 官方扩展（仓库：${PLUGINS_REPO_URL}，服务器地址：${origin}）：
1. 执行 gemini extensions install ${PLUGINS_REPO_URL} 安装 Orbit 官方扩展（若已安装则更新）。
2. 加载后调用 orbit_connect 连接到 ${origin}，把返回的一次性 OAuth 2.1 授权链接发给我，等我在系统浏览器同意授权后用 whoami 确认身份与权限。`;
  }

  if (harness === "claude-desktop") {
    return `请调用 orbit_connect 连接到我们的 Orbit 服务器：${origin}，把返回的一次性 OAuth 2.1 授权链接发给我，等我在系统浏览器完成同意授权后，帮我查一下今天指派给我的任务。`;
  }

  if (harness === "vscode") {
    return `请使用已挂载的 Orbit MCP（${origin}/api/mcp），帮我调用 whoami 确认我的账号身份与权限，并列出指派给我的待办任务。`;
  }

  return `请帮我安装并接入 Orbit 官方插件（仓库：${PLUGINS_REPO_URL}，服务器地址：${origin}）：
1. 请根据当前客户端与操作系统的插件目录规范，安装官方仓库 ${PLUGINS_REPO_URL}（内置免 npm 单文件连接器 dist/orbit-mcp.mjs、SKILL.md 与协作规则；若已安装则更新）。
2. 插件生效后，调用 orbit_connect 连接到 ${origin}，把返回的一次性 OAuth 2.1 授权链接直接发给我（不要用内置浏览器代开），等我在系统浏览器完成授权后验证连接；若首次绑定后需要刷新一次 MCP 展开全部工具，请提醒我。`;
}

function getManualCliCommand(harness: HarnessId): { label: string; command: string } | null {
  switch (harness) {
    case "claude-code":
      return {
        label: "终端手动安装命令（Claude Code CLI）",
        command: `claude plugin marketplace add ${PLUGINS_REPO_SLUG}\nclaude plugin install orbit@orbit-plugins`,
      };
    case "gemini-cli":
      return {
        label: "终端手动安装命令（Gemini CLI）",
        command: `gemini extensions install ${PLUGINS_REPO_URL}`,
      };
    case "antigravity":
      return {
        label: "开发者手动安装参考（如不想通过对话安装）",
        command: `git clone ${PLUGINS_REPO_URL}.git ~/.gemini/config/plugins/orbit`,
      };
    case "codex":
      return {
        label: "开发者手动安装参考（通用插件目录）",
        command: `git clone ${PLUGINS_REPO_URL}.git ~/.codex/plugins/orbit`,
      };
    case "cursor":
      return {
        label: "官方插件仓库地址（Cursor Plugins / 手动克隆）",
        command: PLUGINS_REPO_URL,
      };
    default:
      return null;
  }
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
  const [selectedHarness, setSelectedHarness] = useState<HarnessId>("antigravity");
  const [showManualCli, setShowManualCli] = useState(false);

  const [tokens, setTokens] = useState<McpTokenItem[]>([]);
  const [teamTokens, setTeamTokens] = useState<McpTokenItem[]>([]);
  const [tokenViewMode, setTokenViewMode] = useState<"mine" | "team">("mine");
  const [showInactive, setShowInactive] = useState(false);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [savingRename, setSavingRename] = useState(false);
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

  function startRename(token: McpTokenItem) {
    setEditingTokenId(token.id);
    setEditingName(token.name);
  }

  function cancelRename() {
    setEditingTokenId(null);
    setEditingName("");
  }

  async function submitRename(token: McpTokenItem) {
    if (savingRename) return;
    const trimmed = editingName.trim();
    if (!trimmed) {
      onToast({ title: "客户端名称不能为空", variant: "warning" });
      return;
    }
    if (trimmed === token.name) {
      cancelRename();
      return;
    }
    setSavingRename(true);
    try {
      await mcpApi.renameToken(token.id, trimmed);
      cancelRename();
      onToast({ title: `已重命名为「${trimmed}」`, variant: "success" });
      await loadData(true);
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "重命名失败", variant: "error" });
    } finally {
      setSavingRename(false);
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget || revoking) return;
    const target = revokeTarget;
    setRevoking(true);
    try {
      await mcpApi.revokeToken(target.id);
      if (editingTokenId === target.id) {
        cancelRename();
      }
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

  const activeHarnessMeta =
    HARNESS_OPTIONS.find((h) => h.id === selectedHarness) ?? HARNESS_OPTIONS[0];
  const installPrompt = useMemo(
    () => buildInstallPrompt(selectedHarness, origin),
    [selectedHarness, origin]
  );
  const manualCli = useMemo(() => getManualCliCommand(selectedHarness), [selectedHarness]);

  const activeMyTokenCount = tokens.filter((t) => t.isActive).length;
  const activeTeamTokenCount = teamTokens.filter((t) => t.isActive).length;
  const scopedTokens = isAdmin && tokenViewMode === "team" ? teamTokens : tokens;
  const activeScopedTokens = scopedTokens.filter((t) => t.isActive);
  const inactiveScopedCount = scopedTokens.length - activeScopedTokens.length;
  const visibleTokens = showInactive ? scopedTokens : activeScopedTokens;

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-8 px-6 py-8 md:px-8">
      {/* Header + Current Orbit Server URL Pill */}
      <PageHeader
        title="AI 插件与接入中心"
        description="复制一句安装提示词发给你的桌面端 AI 助手（或点一键深链 / .mcpb），自动完成官方插件安装与 OAuth 2.1 浏览器授权。"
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
                  onClick={() => {
                    setSelectedHarness(item.id);
                    setShowManualCli(false);
                  }}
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

          {/* Main Action Area */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Primary Card: AI-Native 1-Copy Install Prompt OR Native 1-Click Installer */}
            <Card padding="md" className="flex flex-col justify-between space-y-4 lg:col-span-8">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessageSquareText className="h-4 w-4 text-accent" />
                    <h2 className="text-label font-semibold text-fg">
                      {selectedHarness === "vscode"
                        ? "一键安装到 VS Code / Copilot"
                        : selectedHarness === "claude-desktop"
                        ? "下载 Claude Desktop 零配置安装包"
                        : `把这句话发给 ${activeHarnessMeta.name}，自动完成安装并接入`}
                    </h2>
                  </div>
                  <Text as="span" variant="micro" tone="muted">
                    免 npm · 自动适配系统目录
                  </Text>
                </div>

                {/* Native 1-Click Deep Link / .mcpb Banner for clients that support GUI install */}
                {selectedHarness === "cursor" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-accent-border bg-accent-soft p-3.5">
                    <div>
                      <Text as="div" variant="caption" className="font-semibold text-fg">
                        快捷方式：一键唤起 Cursor 挂载远程 MCP
                      </Text>
                      <Text as="div" variant="micro" tone="secondary" className="mt-0.5">
                        点击直接唤起 Cursor 写入当前 Orbit 端点并走 OAuth 2.1 授权，自动内置核心准则与官方 Skill 资源（如需同时装上本地 .mdc 规则与斜杠指令，可发送下方提示词）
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
                )}

                {selectedHarness === "vscode" && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-accent-border bg-accent-soft p-3.5">
                      <div>
                        <Text as="div" variant="caption" className="font-semibold text-fg">
                          原生深链一键安装到 VS Code
                        </Text>
                        <Text as="div" variant="micro" tone="secondary" className="mt-0.5">
                          自动配置 Streamable HTTP 端点，首次提问时弹出浏览器点一次「同意授权」即可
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
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-control border border-accent-border bg-accent-soft p-3.5">
                    <div>
                      <Text as="div" variant="caption" className="font-semibold text-fg">
                        第 1 步：下载官方 `.mcpb` 安装包并双击安装
                      </Text>
                      <Text as="div" variant="micro" tone="secondary" className="mt-0.5">
                        安装弹窗可直接填入当前地址 <code className="font-mono-code text-fg">{origin}</code>，也可留空并在安装后发送下方提示词
                      </Text>
                    </div>
                    <a
                      href={RELEASES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: "primary", size: "sm" })}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>下载 orbit-desktop.mcpb</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}

                {/* Copyable AI-Native Install & Connect Prompt */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Text variant="caption" tone="secondary">
                      {selectedHarness === "claude-desktop"
                        ? "第 2 步：安装后把下面这句话发给 Claude 完成绑定与授权"
                        : selectedHarness === "vscode"
                        ? "安装完成后，可在 Copilot 聊天框发这句话测试连接"
                        : "复制后直接粘贴发给你的 AI 助手，全程无需手动打开终端或记目录路径"}
                    </Text>
                    <Button
                      variant={
                        selectedHarness === "vscode" || selectedHarness === "claude-desktop"
                          ? "secondary"
                          : "primary"
                      }
                      size="sm"
                      onClick={() => void copyText(`prompt-${selectedHarness}`, installPrompt)}
                    >
                      {copiedKey === `prompt-${selectedHarness}` ? (
                        <Check className="h-3.5 w-3.5 text-success" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedKey === `prompt-${selectedHarness}` ? "已复制提示词" : "一键复制接入提示词"}
                      </span>
                    </Button>
                  </div>
                  <pre className="whitespace-pre-wrap break-words rounded-control border border-hairline bg-sidebar p-3.5 font-mono-code text-caption leading-relaxed text-fg">
                    {installPrompt}
                  </pre>
                </div>

                {/* Optional Collapsible Manual CLI for Power Users */}
                {manualCli && (
                  <div className="rounded-control border border-hairline bg-sidebar">
                    <button
                      type="button"
                      onClick={() => setShowManualCli((prev) => !prev)}
                      className="flex w-full items-center justify-between px-3.5 py-2 text-left text-caption text-fg-secondary transition-colors hover:text-fg"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5 text-fg-muted" />
                        <span>{manualCli.label}</span>
                      </span>
                      {showManualCli ? (
                        <ChevronUp className="h-3.5 w-3.5 text-fg-muted" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                      )}
                    </button>
                    {showManualCli && (
                      <div className="relative border-t border-hairline px-3.5 py-3">
                        <pre className="overflow-x-auto pr-16 font-mono-code text-caption leading-relaxed text-fg-secondary">
                          {manualCli.command}
                        </pre>
                        <Button
                          variant="subtle"
                          size="xs"
                          onClick={() => void copyText(`cli-${selectedHarness}`, manualCli.command)}
                          className="absolute right-2.5 top-2.5"
                        >
                          {copiedKey === `cli-${selectedHarness}` ? (
                            <Check className="h-3 w-3 text-success" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedKey === `cli-${selectedHarness}` ? "已复制" : "复制"}</span>
                        </Button>
                      </div>
                    )}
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

            {/* Right Summary Card: What happens next & RBAC boundary */}
            <Card padding="md" className="flex flex-col justify-between space-y-4 lg:col-span-4">
              <div className="space-y-3.5">
                <h2 className="text-label font-semibold text-fg">接入流程一览</h2>
                <ol className="space-y-2.5 text-caption text-fg-secondary">
                  <li className="flex gap-2.5">
                    <Badge tone="accent" size="xs" className="mt-0.5 shrink-0 font-mono-code">
                      1
                    </Badge>
                    <span>把左侧提示词直接发给桌面端 AI 助手（或点一键安装按钮）。</span>
                  </li>
                  <li className="flex gap-2.5">
                    <Badge tone="accent" size="xs" className="mt-0.5 shrink-0 font-mono-code">
                      2
                    </Badge>
                    <span>AI 自动装好官方插件并返回一条一次性安全授权链接，你用自己的系统浏览器点开。</span>
                  </li>
                  <li className="flex gap-2.5">
                    <Badge tone="accent" size="xs" className="mt-0.5 shrink-0 font-mono-code">
                      3
                    </Badge>
                    <span>在系统浏览器可自定义设备名并点「同意授权并连接」，后台自动完成换码与静默续期。</span>
                  </li>
                </ol>

                <Alert tone="info">
                  首次绑定域名后，若当前客户端（如部分版本 Cursor）未自动刷新工具列表，手动刷新/重载一次 Orbit MCP 服务即可；此后每次启动自动生效。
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
                  ? `团队活跃 AI 客户端 (${activeTeamTokenCount})`
                  : `我已授权的 AI 客户端 (${activeMyTokenCount})`}
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                {inactiveScopedCount > 0 && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setShowInactive((prev) => !prev)}
                  >
                    {showInactive ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {showInactive
                        ? `隐藏已失效 (${inactiveScopedCount})`
                        : `显示已失效 (${inactiveScopedCount})`}
                    </span>
                  </Button>
                )}
                {isAdmin && (
                  <SegmentedControl
                    size="xs"
                    value={tokenViewMode}
                    onChange={(mode) => {
                      setTokenViewMode(mode);
                      cancelRename();
                    }}
                    options={[
                      { value: "mine", label: `我的 (${activeMyTokenCount})` },
                      {
                        value: "team",
                        label: `团队审计 (${activeTeamTokenCount})`,
                        icon: <Users className="h-3 w-3" />,
                      },
                    ]}
                  />
                )}
              </div>
            </div>

            <div className="mt-3.5">
              {loading ? (
                <div className="flex items-center gap-2 text-caption text-fg-muted">
                  <Spinner size="xs" />
                  <span>加载中...</span>
                </div>
              ) : visibleTokens.length === 0 ? (
                <EmptyState
                  title={
                    inactiveScopedCount > 0
                      ? "当前暂无活跃的 AI 客户端"
                      : "暂无已授权的 AI 客户端"
                  }
                  description={
                    inactiveScopedCount > 0
                      ? `已自动隐藏 ${inactiveScopedCount} 条已吊销或过期的历史记录，如需回溯可点击下方按钮查看。`
                      : "安装官方插件并完成 OAuth 2.1 浏览器登录后，所有活跃会话都会集中显示在此，支持自定义命名与随时吊销。"
                  }
                  action={
                    inactiveScopedCount > 0 ? (
                      <Button variant="secondary" size="xs" onClick={() => setShowInactive(true)}>
                        <Eye className="h-3.5 w-3.5" />
                        <span>查看已失效记录 ({inactiveScopedCount})</span>
                      </Button>
                    ) : undefined
                  }
                  className="border-dashed border-strong"
                />
              ) : (
                <Card elevation="flat" className="divide-y divide-hairline overflow-hidden bg-sidebar">
                  {visibleTokens.map((t) => {
                    const isEditing = editingTokenId === t.id;
                    return (
                      <div
                        key={t.id}
                        className={cn(
                          "flex items-center justify-between gap-3 px-3.5 py-3",
                          !t.isActive && "opacity-55"
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {t.owner && tokenViewMode === "team" && (
                              <span className="inline-flex items-center gap-1.5 rounded-md bg-surface px-1.5 py-0.5 text-caption font-medium text-fg">
                                <Avatar name={t.owner.name} color={t.owner.avatarColor} src={t.owner.avatarUrl} size="xs" />
                                <span>{t.owner.name}</span>
                                {t.owner.isDisabled && (
                                  <span className="text-micro text-danger">(已停用)</span>
                                )}
                              </span>
                            )}
                            {isEditing ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void submitRename(t);
                                }}
                                className="flex flex-1 items-center gap-1.5"
                              >
                                <Input
                                  size="sm"
                                  autoFocus
                                  maxLength={80}
                                  value={editingName}
                                  onChange={(e) => setEditingName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.preventDefault();
                                      cancelRename();
                                    }
                                  }}
                                  placeholder="输入自定义设备/客户端名称"
                                  className="h-7 max-w-xs text-caption"
                                />
                                <IconButton
                                  type="submit"
                                  size="xs"
                                  variant="secondary"
                                  disabled={savingRename}
                                  title="保存名称"
                                  aria-label="保存名称"
                                >
                                  <Check className="h-3.5 w-3.5 text-success" />
                                </IconButton>
                                <IconButton
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={savingRename}
                                  onClick={cancelRename}
                                  title="取消编辑"
                                  aria-label="取消编辑"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </IconButton>
                              </form>
                            ) : (
                              <>
                                <Text as="span" variant="label" className="font-semibold">
                                  {t.name}
                                </Text>
                                {t.isActive && (
                                  <IconButton
                                    size="xs"
                                    variant="ghost"
                                    onClick={() => startRename(t)}
                                    title="自定义客户端名称"
                                    aria-label={`重命名 ${t.name}`}
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </IconButton>
                                )}
                              </>
                            )}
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

                        {t.isActive && !isEditing && (
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => setRevokeTarget(t)}
                            className="shrink-0 border-hairline text-danger hover:border-danger-border hover:bg-danger-soft"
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
                      src={l.actorUser?.avatarUrl}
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
