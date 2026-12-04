"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Info,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Unlink,
  Webhook,
  Wrench,
} from "lucide-react";
import { StatusPill } from "@/components/domain";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FadeIn,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Text,
} from "@/design-system";
import { githubApi, projectsApi } from "@/client/api";
import { cn } from "@/shared/utils";
import type {
  GitHubDeviceFlowStartPayload,
  GitHubRemoteRepoItem,
  GitIntegrationPayload,
  ProjectGitHubRepoItem,
  ProjectWorkspaceData,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "尚未同步";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "尚未同步";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn("h-4 w-4", className)}
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

const GITHUB_MANUAL_STEPS = [
  "进入 GitHub 仓库 Settings → Webhooks → Add webhook",
  "Payload URL 填入上方地址，Content type 选择 application/json",
  "Secret 粘贴上方 Webhook 密钥（系统使用 X-Hub-Signature-256 HMAC-SHA256 验签）",
  "触发事件勾选 Pushes 与 Pull requests 即可生效",
];

export function GitIntegrationView({
  workspace,
  currentUser,
  refreshSignal = 0,
  onSelectTask,
  onToast,
}: {
  workspace: ProjectWorkspaceData;
  currentUser: UserSummary;
  refreshSignal?: number;
  onSelectTask: (taskId: string) => void;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const isAdmin = currentUser.role === "ADMIN";
  const canSync = currentUser.role !== "VIEWER";

  const [data, setData] = useState<GitIntegrationPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);

  // Confirm dialogs
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [unbindTarget, setUnbindTarget] = useState<ProjectGitHubRepoItem | null>(null);
  const [unbinding, setUnbinding] = useState(false);

  // Per-repo action busy states
  const [syncingRepoId, setSyncingRepoId] = useState<string | null>(null);
  const [repairingRepoId, setRepairingRepoId] = useState<string | null>(null);

  // Device Flow modal state
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [deviceStarting, setDeviceStarting] = useState(false);
  const [deviceFlow, setDeviceFlow] = useState<GitHubDeviceFlowStartPayload | null>(null);
  const [deviceState, setDeviceState] = useState<"idle" | "pending" | "expired" | "denied" | "error">("idle");
  const [deviceError, setDeviceError] = useState("");
  const [deviceRemainingSec, setDeviceRemainingSec] = useState(0);

  // Repo Picker modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [remoteRepos, setRemoteRepos] = useState<GitHubRemoteRepoItem[]>([]);
  const [remotePage, setRemotePage] = useState(1);
  const [remoteHasMore, setRemoteHasMore] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [manualRepoInput, setManualRepoInput] = useState("");
  const [bindingRepoName, setBindingRepoName] = useState<string | null>(null);

  // Editable rules state (protected by dirty flag so background SSE refreshes never wipe edits)
  const [enabled, setEnabled] = useState(true);
  const [onCommitStatusId, setOnCommitStatusId] = useState<string>("");
  const [onPrOpenStatusId, setOnPrOpenStatusId] = useState<string>("");
  const [onPrMergeStatusId, setOnPrMergeStatusId] = useState<string>("");
  const [formDirty, setFormDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const formDirtyRef = useRef(formDirty);
  const onToastRef = useRef(onToast);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const prevRefreshSignalRef = useRef(refreshSignal);

  useEffect(() => {
    formDirtyRef.current = formDirty;
    onToastRef.current = onToast;
  }, [formDirty, onToast]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadConfig = useCallback(
    async (forceSyncForm = false) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const seq = ++reqSeqRef.current;

      setLoading(true);
      try {
        const res = await projectsApi.getGitConfig(workspace.project.id, {
          signal: controller.signal,
        });
        if (seq !== reqSeqRef.current) return;
        setData(res);
        if (forceSyncForm || !formDirtyRef.current) {
          setEnabled(res.config.enabled);
          setOnCommitStatusId(res.config.onCommitStatusId ?? "");
          setOnPrOpenStatusId(res.config.onPrOpenStatusId ?? "");
          setOnPrMergeStatusId(res.config.onPrMergeStatusId ?? "");
          setFormDirty(false);
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          seq !== reqSeqRef.current ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        onToastRef.current({
          title: err instanceof Error ? err.message : "加载 GitHub 联动配置失败",
          variant: "error",
        });
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [workspace.project.id]
  );

  // Reset cached credentials & form on mount / project switch
  useEffect(() => {
    setData(null);
    setFormDirty(false);
    void loadConfig(true);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadConfig]);

  // Background refresh ONLY when refreshSignal actually increments
  useEffect(() => {
    if (refreshSignal !== prevRefreshSignalRef.current) {
      prevRefreshSignalRef.current = refreshSignal;
      if (refreshSignal > 0) {
        void loadConfig(false);
      }
    }
  }, [refreshSignal, loadConfig]);

  // Device Flow countdown timer
  useEffect(() => {
    if (!deviceModalOpen || deviceState !== "pending" || deviceRemainingSec <= 0) return;
    const id = setInterval(() => {
      setDeviceRemainingSec((prev) => {
        if (prev <= 1) {
          setDeviceState("expired");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [deviceModalOpen, deviceState, deviceRemainingSec]);

  // Device Flow automatic polling loop
  useEffect(() => {
    if (!deviceModalOpen || !deviceFlow || deviceState !== "pending") return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();

    const scheduleNext = (intervalSec: number) => {
      if (cancelled) return;
      timer = setTimeout(async () => {
        if (cancelled) return;
        try {
          const res = await githubApi.pollDeviceFlow(deviceFlow.flowId, {
            signal: controller.signal,
          });
          if (cancelled) return;

          if (res.status === "connected" && res.connection) {
            setDeviceModalOpen(false);
            setDeviceFlow(null);
            setDeviceState("idle");
            onToastRef.current({
              title: `已连接 GitHub 账号 @${res.connection.login}`,
              description: "现在可以点击「绑定仓库」选择要联动的 GitHub 仓库。",
              variant: "success",
            });
            void loadConfig(false);
            return;
          }
          if (res.status === "expired") {
            setDeviceState("expired");
            return;
          }
          if (res.status === "denied") {
            setDeviceState("denied");
            return;
          }
          scheduleNext(res.interval ?? deviceFlow.interval);
        } catch (err) {
          if (cancelled || (err instanceof Error && err.name === "AbortError")) return;
          setDeviceState("error");
          setDeviceError(err instanceof Error ? err.message : "轮询 GitHub 授权状态失败");
        }
      }, Math.max(2, intervalSec) * 1000);
    };

    scheduleNext(deviceFlow.interval);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [deviceModalOpen, deviceFlow, deviceState, loadConfig]);

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      setCopiedField(key);
      copyTimerRef.current = setTimeout(() => {
        setCopiedField((prev) => (prev === key ? null : prev));
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      onToast({ title: "复制失败，请手动选中复制", variant: "error" });
    }
  }

  async function handleStartDeviceFlow() {
    if (!isAdmin || deviceStarting) return;
    setDeviceModalOpen(true);
    setDeviceStarting(true);
    setDeviceError("");
    setDeviceFlow(null);
    setDeviceState("idle");
    try {
      const flow = await githubApi.startDeviceFlow();
      setDeviceFlow(flow);
      setDeviceRemainingSec(flow.expiresIn);
      setDeviceState("pending");
    } catch (err) {
      setDeviceState("error");
      setDeviceError(err instanceof Error ? err.message : "发起 GitHub 授权失败");
    } finally {
      setDeviceStarting(false);
    }
  }

  async function handleCopyAndOpenGitHub() {
    if (!deviceFlow) return;
    await copyText("deviceCode", deviceFlow.userCode);
    if (isSafeHttpUrl(deviceFlow.verificationUri)) {
      window.open(deviceFlow.verificationUri, "_blank", "noopener,noreferrer");
    }
  }

  async function handleDisconnectGitHub() {
    if (!isAdmin || disconnecting) return;
    setDisconnecting(true);
    try {
      await githubApi.disconnect();
      setDisconnectConfirmOpen(false);
      await loadConfig(false);
      onToast({ title: "已断开 GitHub 账号授权连接", variant: "success" });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "断开连接失败",
        variant: "error",
      });
    } finally {
      setDisconnecting(false);
    }
  }

  const fetchRemoteReposPage = useCallback(async (page: number, append: boolean) => {
    setPickerLoading(true);
    setPickerError("");
    try {
      const res = await githubApi.listRemoteRepos({ page });
      setRemoteRepos((prev) => (append ? [...prev, ...res.repos] : res.repos));
      setRemotePage(page);
      setRemoteHasMore(res.hasMore);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : "拉取 GitHub 仓库列表失败");
    } finally {
      setPickerLoading(false);
    }
  }, []);

  function handleOpenRepoPicker() {
    if (!isAdmin) return;
    setPickerOpen(true);
    setPickerQuery("");
    setManualRepoInput("");
    setRemoteRepos([]);
    setRemotePage(1);
    setRemoteHasMore(false);
    void fetchRemoteReposPage(1, false);
  }

  async function handleBindRepo(repoFullName: string) {
    if (!isAdmin || bindingRepoName) return;
    const target = repoFullName.trim();
    if (!target) return;

    setBindingRepoName(target);
    try {
      const res = await githubApi.bindProjectRepo(workspace.project.id, target);
      await loadConfig(false);
      setManualRepoInput("");
      if (res.webhookInstalled) {
        onToast({
          title: `已绑定 ${res.repo.repoFullName}`,
          description: "已自动在 GitHub 仓库安装 Webhook，推送代码或发起 PR 将实时同步。",
          variant: "success",
        });
      } else if (res.repo.webhookStatus === "LOCAL_ONLY") {
        onToast({
          title: `已绑定 ${res.repo.repoFullName}`,
          description: "本地/内网环境无法接收 GitHub Webhook，可点击「立即同步」拉取记录。",
          variant: "default",
        });
      } else {
        onToast({
          title: `已绑定 ${res.repo.repoFullName}（Webhook 未自动安装）`,
          description: res.repo.webhookError || "请检查仓库 Admin 权限，或使用「立即同步」。",
          variant: "warning",
        });
      }
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "绑定仓库失败",
        variant: "error",
      });
    } finally {
      setBindingRepoName(null);
    }
  }

  async function handleUnbindRepo() {
    if (!isAdmin || !unbindTarget || unbinding) return;
    setUnbinding(true);
    try {
      const res = await githubApi.unbindProjectRepo(workspace.project.id, unbindTarget.id);
      const removedName = unbindTarget.repoFullName;
      setUnbindTarget(null);
      await loadConfig(false);
      onToast({
        title: `已解绑仓库 ${removedName}`,
        description: res.warning
          ? res.warning
          : res.remoteWebhookRemoved
            ? "已同步清理该仓库上的 Orbit Webhook。"
            : undefined,
        variant: res.warning ? "warning" : "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "解绑仓库失败",
        variant: "error",
      });
    } finally {
      setUnbinding(false);
    }
  }

  async function handleRepairWebhook(repo: ProjectGitHubRepoItem) {
    if (!isAdmin || repairingRepoId) return;
    setRepairingRepoId(repo.id);
    try {
      await githubApi.repairRepoWebhook(workspace.project.id, repo.id);
      await loadConfig(false);
      onToast({
        title: `已为 ${repo.repoFullName} 安装 GitHub Webhook`,
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "安装 Webhook 失败",
        variant: "error",
      });
      await loadConfig(false);
    } finally {
      setRepairingRepoId(null);
    }
  }

  async function handleSyncRepo(repo: ProjectGitHubRepoItem) {
    if (!canSync || syncingRepoId) return;
    setSyncingRepoId(repo.id);
    try {
      const res = await githubApi.syncProjectRepo(workspace.project.id, repo.id);
      await loadConfig(false);
      const summaryParts = [
        `扫描 ${res.scannedCommits} 条提交、${res.scannedPrs} 个 PR`,
        res.newLinksCount > 0 ? `新增 ${res.newLinksCount} 条关联` : "无新增关联",
      ];
      if (res.transitions.length > 0) {
        summaryParts.push(`自动流转 ${res.transitions.length} 项任务`);
      }
      onToast({
        title: `${res.repoFullName} 同步完成`,
        description: summaryParts.join("，"),
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "同步仓库动态失败",
        variant: "error",
      });
    } finally {
      setSyncingRepoId(null);
    }
  }

  // Gate rendering to matching project so stale cross-project credentials never appear
  const activeData = data && data.projectKey === workspace.project.key ? data : null;
  const isUnconfigured = activeData?.config.configured === false;
  const ghConnection = activeData?.github.connection ?? null;
  const oauthConfigured = activeData?.github.oauthConfigured ?? false;
  const boundRepos = useMemo(() => activeData?.boundRepos ?? [], [activeData]);
  const boundFullNameSet = useMemo(
    () => new Set(boundRepos.map((r) => r.repoFullName.toLowerCase())),
    [boundRepos]
  );

  const filteredRemoteRepos = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return remoteRepos;
    return remoteRepos.filter(
      (r) => r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)
    );
  }, [remoteRepos, pickerQuery]);

  async function handleSaveConfig(rotateSecret = false) {
    if (!isAdmin || saving) return;
    const wasUnconfigured = isUnconfigured;
    setSaving(true);
    try {
      const res = await projectsApi.updateGitConfig(workspace.project.id, {
        enabled,
        onCommitStatusId: onCommitStatusId || null,
        onPrOpenStatusId: onPrOpenStatusId || null,
        onPrMergeStatusId: onPrMergeStatusId || null,
        rotateSecret,
      });
      setRotateConfirmOpen(false);
      await loadConfig(true);
      const syncResults = res.config.webhookSyncResults ?? [];
      const failedSync = syncResults.filter((r) => !r.synced);
      const syncedCount = syncResults.filter((r) => r.synced).length;
      onToast({
        title: rotateSecret
          ? wasUnconfigured
            ? "已初始化 Webhook 密钥"
            : "已轮换 Webhook 密钥"
          : "已保存 GitHub 自动流转规则",
        description:
          rotateSecret && syncResults.length > 0
            ? failedSync.length === 0
              ? `已自动同步新密钥至 ${syncedCount} 个已绑定 GitHub 仓库。`
              : `已同步 ${syncedCount} 个仓库，${failedSync.length} 个仓库同步失败，请在上方点击重试安装。`
            : undefined,
        variant: failedSync.length > 0 ? "warning" : "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "保存失败", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-6 px-6 py-6">
      <PageHeader
        title="GitHub 代码仓联动"
        description={
          <>
            一键授权 GitHub 并绑定项目代码仓后，提交 Commit 或发起 Pull Request 时携带任务编号（如{" "}
            <span className="font-mono-code font-medium text-fg">{workspace.project.key}-8</span>
            ），系统将自动挂载代码链接并按规则推进任务状态。
          </>
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void loadConfig(true)}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            <span>刷新动态</span>
          </Button>
        }
      />

      {/* Top Row: GitHub Connection & Bound Repos (7 cols) + Status Automation Rules (5 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          {/* Card 1: Workspace GitHub OAuth Device Flow Connection */}
          <Card padding="md" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-label font-semibold text-fg">
                <GitHubMark className="h-4 w-4 text-fg" />
                <span>GitHub 一键授权连接</span>
              </div>
              <Badge
                tone={ghConnection ? "success" : "neutral"}
                shape="pill"
                size="md"
                className="gap-1.5"
              >
                <ShieldCheck className="h-3 w-3" />
                {!activeData ? "加载中..." : ghConnection ? "已授权连接" : "未连接"}
              </Badge>
            </div>

            {!activeData ? (
              <div className="flex items-center gap-2 py-4 text-caption text-fg-muted">
                <Spinner size="sm" />
                <span>正在读取 GitHub 授权状态...</span>
              </div>
            ) : ghConnection ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-sidebar px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {isSafeHttpUrl(ghConnection.avatarUrl) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={ghConnection.avatarUrl}
                      alt={ghConnection.login}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 shrink-0 rounded-full border border-hairline object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-hairline bg-subtle text-fg">
                      <GitHubMark className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Text as="span" variant="label" className="truncate font-semibold">
                        {ghConnection.name || ghConnection.login}
                      </Text>
                      {isSafeHttpUrl(ghConnection.profileUrl) ? (
                        <a
                          href={ghConnection.profileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono-code text-caption text-accent hover:underline"
                        >
                          @{ghConnection.login}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="font-mono-code text-caption text-fg-muted">
                          @{ghConnection.login}
                        </span>
                      )}
                    </div>
                    <Text variant="micro" tone="muted" className="mt-0.5">
                      团队共享授权 · 连接于 {formatShortTime(ghConnection.connectedAt)}
                      {ghConnection.connectedBy ? `（由 ${ghConnection.connectedBy.name} 授权）` : ""}
                    </Text>
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={!oauthConfigured || deviceStarting}
                      onClick={() => void handleStartDeviceFlow()}
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>切换账号</span>
                    </Button>
                    <Button
                      variant="subtle"
                      size="xs"
                      className="text-danger hover:not-disabled:border-danger-border hover:not-disabled:text-danger"
                      onClick={() => setDisconnectConfirmOpen(true)}
                    >
                      <Unlink className="h-3 w-3" />
                      <span>断开</span>
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {!oauthConfigured && (
                  <Alert tone="warning" icon={<AlertTriangle className="h-4 w-4" />}>
                    尚未配置 GitHub OAuth App Client ID（环境变量{" "}
                    <code className="font-mono-code">ORBIT_GITHUB_OAUTH_CLIENT_ID</code>
                    ）。填入 Client ID 并开启 Device Flow 后即可零配置一键授权；下方仍可展开手动
                    Webhook 凭据备用。
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-sidebar p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Text variant="label" className="font-semibold">
                      通过 GitHub Device Flow 一步授权
                    </Text>
                    <Text variant="caption" tone="secondary" className="leading-relaxed">
                      无需配置回调域名、无需手动复制 Webhook 密钥。授权后直接在下方勾选项目对应的
                      GitHub 仓库，自动完成 Webhook 安装与代码联动。
                    </Text>
                  </div>
                  {isAdmin ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!oauthConfigured || deviceStarting}
                      loading={deviceStarting}
                      onClick={() => void handleStartDeviceFlow()}
                      className="shrink-0"
                    >
                      {!deviceStarting && <GitHubMark className="h-3.5 w-3.5" />}
                      <span>一键连接 GitHub</span>
                    </Button>
                  ) : (
                    <Text as="span" variant="caption" tone="muted" className="shrink-0">
                      仅管理员可授权连接
                    </Text>
                  )}
                </div>
              </div>
            )}

            {/* Section B: Bound Repositories for Current Project */}
            <div className="space-y-3 border-t border-hairline pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-fg-muted" />
                  <Text as="span" variant="label" className="font-semibold">
                    当前项目已绑定仓库 ({boundRepos.length})
                  </Text>
                </div>
                {isAdmin && ghConnection && (
                  <Button variant="primary" size="xs" onClick={handleOpenRepoPicker}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>绑定仓库</span>
                  </Button>
                )}
              </div>

              {activeData && !activeData.isPublicWebhookOrigin && boundRepos.length > 0 && (
                <Alert tone="info" icon={<Info className="h-4 w-4" />}>
                  检测到当前 Orbit 访问地址为本地或内网环境，GitHub 无法回调推送 Webhook；可随时点击仓库右侧的「立即同步」主动拉取最新提交与 PR。
                </Alert>
              )}

              {boundRepos.length === 0 ? (
                <div className="rounded-card border border-dashed border-hairline bg-subtle/40 px-4 py-6 text-center">
                  <Text variant="caption" tone="muted">
                    {ghConnection
                      ? isAdmin
                        ? "当前项目尚未绑定 GitHub 仓库，点击右上角「绑定仓库」勾选一个或多个代码仓即可自动开启联动。"
                        : "当前项目尚未绑定 GitHub 仓库，请联系管理员绑定。"
                      : "完成上方 GitHub 一键授权后，即可在此为当前项目绑定一个或多个代码仓库。"}
                  </Text>
                </div>
              ) : (
                <div className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline">
                  {boundRepos.map((repo) => {
                    const isSyncing = syncingRepoId === repo.id;
                    const isRepairing = repairingRepoId === repo.id;
                    const statusBadge =
                      repo.webhookStatus === "ACTIVE"
                        ? { tone: "success" as const, label: "Webhook 实时推送" }
                        : repo.webhookStatus === "LOCAL_ONLY"
                          ? { tone: "neutral" as const, label: "本地 · 手动同步" }
                          : { tone: "warning" as const, label: "Webhook 待安装" };

                    return (
                      <div
                        key={repo.id}
                        className="flex flex-col gap-2.5 bg-surface px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {repo.isPrivate ? (
                              <Lock className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            ) : (
                              <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                            )}
                            {isSafeHttpUrl(repo.repoUrl) ? (
                              <a
                                href={repo.repoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-w-0 items-center gap-1 truncate font-mono-code text-caption font-semibold text-fg hover:text-accent"
                              >
                                <span className="truncate">{repo.repoFullName}</span>
                                <ExternalLink className="h-3 w-3 shrink-0 text-fg-muted" />
                              </a>
                            ) : (
                              <span className="truncate font-mono-code text-caption font-semibold text-fg">
                                {repo.repoFullName}
                              </span>
                            )}
                            <Badge tone="neutral" size="xs">
                              {repo.isPrivate ? "私有" : "公开"}
                            </Badge>
                            <Badge tone={statusBadge.tone} shape="pill" size="xs">
                              {statusBadge.label}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-micro text-fg-muted">
                            <span className="inline-flex items-center gap-1 font-mono-code">
                              <GitBranch className="h-3 w-3" />
                              {repo.defaultBranch}
                            </span>
                            <span>最近同步：{formatShortTime(repo.lastSyncedAt)}</span>
                          </div>

                          {repo.webhookError && repo.webhookStatus === "FAILED" && (
                            <Text variant="micro" className="text-warning">
                              {repo.webhookError}
                            </Text>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {isAdmin &&
                            ghConnection &&
                            activeData?.isPublicWebhookOrigin &&
                            repo.webhookStatus !== "ACTIVE" && (
                              <Button
                                variant="secondary"
                                size="xs"
                                disabled={Boolean(repairingRepoId)}
                                loading={isRepairing}
                                onClick={() => void handleRepairWebhook(repo)}
                              >
                                {!isRepairing && <Wrench className="h-3 w-3" />}
                                <span>安装 Webhook</span>
                              </Button>
                            )}
                          {canSync && ghConnection && (
                            <Button
                              variant="secondary"
                              size="xs"
                              disabled={Boolean(syncingRepoId)}
                              onClick={() => void handleSyncRepo(repo)}
                            >
                              <RefreshCw
                                className={cn("h-3 w-3", isSyncing && "animate-spin")}
                              />
                              <span>{isSyncing ? "同步中..." : "立即同步"}</span>
                            </Button>
                          )}
                          {isAdmin && (
                            <Button
                              variant="subtle"
                              size="xs"
                              title="解绑该仓库"
                              className="text-fg-muted hover:not-disabled:border-danger-border hover:not-disabled:text-danger"
                              onClick={() => setUnbindTarget(repo)}
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>解绑</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>

          {/* Collapsible Advanced / Manual GitHub Webhook Fallback */}
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setManualOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-subtle/60"
            >
              <div className="flex items-center gap-2 text-caption font-medium text-fg-secondary">
                <Webhook className="h-3.5 w-3.5 text-fg-muted" />
                <span>高级 · 手动 GitHub Webhook 凭据（备用）</span>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  tone={activeData?.config.enabled ? "success" : "neutral"}
                  shape="pill"
                  size="xs"
                >
                  {!activeData
                    ? "加载中"
                    : isUnconfigured
                      ? "未初始化"
                      : activeData.config.enabled
                        ? "验签监听中"
                        : "已暂停"}
                </Badge>
                {manualOpen ? (
                  <ChevronUp className="h-4 w-4 text-fg-muted" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-fg-muted" />
                )}
              </div>
            </button>

            {manualOpen && (
              <div className="space-y-4 border-t border-hairline px-4 py-4">
                {isUnconfigured && (
                  <Alert tone="info" icon={<Info className="h-4 w-4" />}>
                    {isAdmin
                      ? "当前项目尚未初始化 Webhook 密钥。绑定仓库、保存自动流转规则或点击「生成密钥」即可自动初始化。"
                      : "当前项目尚未初始化 GitHub Webhook 密钥，请联系管理员初始化。"}
                  </Alert>
                )}

                <Field label="Webhook Payload URL">
                  <div className="flex items-center gap-2">
                    <code className="font-mono-code flex-1 truncate rounded-control border border-hairline bg-subtle px-3 py-2 text-caption text-fg">
                      {activeData?.webhookUrl ?? "加载中..."}
                    </code>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!activeData}
                      onClick={() => activeData && void copyText("url", activeData.webhookUrl)}
                    >
                      {copiedField === "url" ? (
                        <Check className="h-3.5 w-3.5 text-success" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>复制</span>
                    </Button>
                  </div>
                </Field>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-caption">
                    <span className="font-medium text-fg-secondary">
                      Webhook Secret（X-Hub-Signature-256）
                    </span>
                    {!isAdmin && <span className="text-fg-muted">仅管理员可见完整密钥</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="font-mono-code flex-1 truncate rounded-control border border-hairline bg-subtle px-3 py-2 text-caption text-fg">
                      {!activeData
                        ? "加载中..."
                        : isUnconfigured
                          ? "尚未初始化密钥（绑定仓库或生成密钥后显示）"
                          : activeData.config.webhookSecret}
                    </code>
                    {isAdmin && activeData && (
                      <>
                        {!isUnconfigured && Boolean(activeData.config.webhookSecret) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void copyText("secret", activeData.config.webhookSecret)
                            }
                          >
                            {copiedField === "secret" ? (
                              <Check className="h-3.5 w-3.5 text-success" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>复制</span>
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={saving}
                          title={isUnconfigured ? "初始化项目 Webhook 密钥" : "轮换密钥"}
                          onClick={() =>
                            isUnconfigured
                              ? void handleSaveConfig(true)
                              : setRotateConfirmOpen(true)
                          }
                          className={cn(
                            isUnconfigured
                              ? "text-accent hover:border-accent-border"
                              : "text-warning hover:border-warning-border"
                          )}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{isUnconfigured ? "生成密钥" : "重置"}</span>
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                <div className="rounded-card border border-hairline bg-sidebar p-3.5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <Text as="span" variant="caption" className="font-semibold text-fg">
                      手动配置步骤（如需绕过自动安装）
                    </Text>
                    <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                      示例：feat({workspace.project.key}-8): 修复并发锁
                    </Text>
                  </div>
                  <ol className="list-decimal space-y-1 pl-4 text-caption leading-relaxed text-fg-secondary">
                    {GITHUB_MANUAL_STEPS.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Status Transition Rules */}
        <Card padding="md" className="flex flex-col justify-between space-y-4 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-label font-semibold text-fg">
                <span>自动状态流转规则</span>
                {formDirty && (
                  <Badge tone="warning" size="xs">
                    未保存
                  </Badge>
                )}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-caption text-fg-secondary">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={enabled}
                  onChange={(e) => {
                    setEnabled(e.target.checked);
                    setFormDirty(true);
                  }}
                  className="h-3.5 w-3.5 rounded accent-accent"
                />
                <span>启用联动</span>
              </label>
            </div>

            <div className="space-y-3.5">
              <Field
                label="收到代码提交（Push Commit）"
                hint="仅推进「待规划/待开始」任务，绝不倒退评审中或已完成任务。"
              >
                <Select
                  disabled={!isAdmin}
                  value={onCommitStatusId}
                  onChange={(e) => {
                    setOnCommitStatusId(e.target.value);
                    setFormDirty(true);
                  }}
                >
                  <option value="">仅关联提交，不修改状态</option>
                  {workspace.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      推进至「{s.name}」
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                label="发起合并请求（Open / Reopen PR）"
                hint="仅响应新开/重开/就绪事件；编辑标题或 Draft PR 仅同步元信息。"
              >
                <Select
                  disabled={!isAdmin}
                  value={onPrOpenStatusId}
                  onChange={(e) => {
                    setOnPrOpenStatusId(e.target.value);
                    setFormDirty(true);
                  }}
                >
                  <option value="">仅关联 PR，不修改状态</option>
                  {workspace.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      流转至「{s.name}」
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                label="代码合并主干（Merge PR）"
                hint="已标记「已完成」的任务不会因后续补充合并而被回退。"
              >
                <Select
                  disabled={!isAdmin}
                  value={onPrMergeStatusId}
                  onChange={(e) => {
                    setOnPrMergeStatusId(e.target.value);
                    setFormDirty(true);
                  }}
                >
                  <option value="">仅更新 PR 为已合并，不修改状态</option>
                  {workspace.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      流转至「{s.name}」（全子任务完成自动闭环父任务）
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-hairline pt-3.5">
            <Text as="span" variant="caption" tone="muted">
              {isAdmin ? "修改后立即作用于该项目所有绑定仓库" : "仅项目管理员可修改规则"}
            </Text>
            {isAdmin && (
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                onClick={() => void handleSaveConfig(false)}
              >
                {!saving && <Save className="h-3.5 w-3.5" />}
                <span>{saving ? "保存中..." : "保存规则"}</span>
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Recent Project GitHub Links */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3">
          <Text variant="label" className="font-semibold">
            最近关联的 GitHub 提交与 Pull Request ({activeData?.recentLinks.length ?? 0})
          </Text>
          <Text as="span" variant="caption" tone="muted">
            点击任务编号直达详情
          </Text>
        </div>

        {!activeData || activeData.recentLinks.length === 0 ? (
          <div className="p-10 text-center text-caption text-fg-muted">
            {!activeData && loading
              ? "正在加载代码关联动态..."
              : `暂无代码关联记录。绑定 GitHub 仓库后，在 Commit 或 PR 中包含任务编号（如 ${workspace.project.key}-1）即可自动关联。`}
          </div>
        ) : (
          <div className="divide-y divide-hairline">
            {activeData.recentLinks.map((link) => {
              const stateBadgeTone =
                link.state === "MERGED"
                  ? "success"
                  : link.state === "OPEN"
                    ? "accent"
                    : "neutral";

              return (
                <div
                  key={link.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-caption transition-colors duration-[var(--duration-fast)] hover:bg-subtle/70"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {link.kind === "PR" ? (
                      <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    ) : (
                      <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    )}
                    <Badge tone="neutral" size="xs" className="font-mono-code">
                      {link.repoFullName || "GitHub"}
                    </Badge>
                    <Text as="span" variant="mono" className="shrink-0 font-semibold">
                      {link.ref}
                    </Text>
                    <Badge tone={stateBadgeTone} size="xs" className="font-mono-code">
                      {link.state}
                    </Badge>
                    <Text as="span" variant="label" className="truncate">
                      {link.title}
                    </Text>
                    {isSafeHttpUrl(link.url) && (
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="在 GitHub 中打开"
                        className="shrink-0 text-fg-muted transition-colors hover:text-accent"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    <Text as="span" variant="caption" tone="muted">
                      {link.author}
                    </Text>
                    <Button
                      variant="subtle"
                      size="xs"
                      className="h-6 px-2 font-mono-code text-accent hover:not-disabled:border-accent-border hover:not-disabled:text-accent"
                      onClick={() => onSelectTask(link.task.id)}
                    >
                      {link.task.key}
                    </Button>
                    <StatusPill name={link.task.status.name} color={link.task.status.color} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Modal 1: GitHub OAuth Device Flow Modal */}
      <Modal
        open={deviceModalOpen}
        onClose={() => {
          setDeviceModalOpen(false);
          setDeviceFlow(null);
          setDeviceState("idle");
        }}
        title="一键连接 GitHub 账号"
        subtitle="使用 GitHub 官方设备码授权（RFC 8628 Device Flow），无需回调域名或密钥配置"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {deviceStarting ? (
            <div className="flex flex-col items-center justify-center gap-3 py-8">
              <Spinner size="md" />
              <Text variant="caption" tone="secondary">
                正在向 GitHub 申请一次性授权码...
              </Text>
            </div>
          ) : deviceState === "error" ? (
            <div className="space-y-4">
              <Alert tone="danger" icon={<AlertTriangle className="h-4 w-4" />}>
                {deviceError || "发起 GitHub 授权失败，请重试。"}
              </Alert>
              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDeviceModalOpen(false)}
                >
                  关闭
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleStartDeviceFlow()}
                >
                  重新发起
                </Button>
              </div>
            </div>
          ) : deviceState === "expired" || deviceState === "denied" ? (
            <div className="space-y-4">
              <Alert tone="warning" icon={<AlertTriangle className="h-4 w-4" />}>
                {deviceState === "expired"
                  ? "本次设备授权码已过期，请重新获取新的授权码。"
                  : "你在 GitHub 页面取消了本次授权，如需连接请重新发起。"}
              </Alert>
              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDeviceModalOpen(false)}
                >
                  取消
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleStartDeviceFlow()}
                >
                  重新获取授权码
                </Button>
              </div>
            </div>
          ) : deviceFlow ? (
            <>
              <div className="space-y-2 rounded-card border border-hairline bg-sidebar p-4 text-center">
                <Text variant="caption" tone="secondary">
                  第 1 步：复制下方 8 位设备授权码
                </Text>
                <div className="flex items-center justify-center gap-2 py-1">
                  <code className="font-mono-code rounded-control border border-accent-border bg-accent-soft px-4 py-2 text-2xl font-bold tracking-[0.2em] text-accent">
                    {deviceFlow.userCode}
                  </code>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void copyText("deviceCode", deviceFlow.userCode)}
                  >
                    {copiedField === "deviceCode" ? (
                      <Check className="h-3.5 w-3.5 text-success" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedField === "deviceCode" ? "已复制" : "复制"}</span>
                  </Button>
                </div>
                <Text variant="micro" tone="muted">
                  将申请权限：<span className="font-mono-code">repo</span>、
                  <span className="font-mono-code">admin:repo_hook</span>（用于拉取私有仓并自动创建
                  Webhook）
                </Text>
              </div>

              <div className="space-y-2">
                <Button
                  variant="primary"
                  size="md"
                  className="w-full"
                  onClick={() => void handleCopyAndOpenGitHub()}
                >
                  <GitHubMark className="h-4 w-4" />
                  <span>复制授权码并前往 GitHub 授权</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
                <Text variant="micro" tone="muted" className="text-center">
                  在打开的 GitHub 页面粘贴授权码并点击 Authorize；若仓库属于组织，顺手点击组织旁的
                  Grant。
                </Text>
              </div>

              <div className="flex items-center justify-between rounded-control border border-hairline bg-subtle/60 px-3.5 py-2.5 text-caption">
                <span className="inline-flex items-center gap-2 text-fg-secondary">
                  <Spinner size="xs" />
                  <span>正在自动等待 GitHub 授权完成...</span>
                </span>
                <span className="font-mono-code text-micro text-fg-muted">
                  剩余 {formatCountdown(deviceRemainingSec)}
                </span>
              </div>
            </>
          ) : null}
        </div>
      </Modal>

      {/* Modal 2: GitHub Repository Picker Modal */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={`为项目 ${workspace.project.key} 绑定 GitHub 仓库`}
        subtitle="选择仓库后将自动配置项目专属 Webhook（本地/内网环境可点击立即同步）"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <Input
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="筛选仓库名或简介，如 owner/repo..."
                className="pl-8"
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={pickerLoading}
              onClick={() => void fetchRemoteReposPage(1, false)}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", pickerLoading && "animate-spin")} />
              <span>刷新</span>
            </Button>
          </div>

          {pickerError && (
            <Alert tone="danger" icon={<AlertTriangle className="h-4 w-4" />}>
              {pickerError}
            </Alert>
          )}

          <div className="max-h-[320px] divide-y divide-hairline overflow-y-auto rounded-card border border-hairline">
            {pickerLoading && remoteRepos.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-caption text-fg-muted">
                <Spinner size="sm" />
                <span>正在拉取你的 GitHub 仓库列表...</span>
              </div>
            ) : filteredRemoteRepos.length === 0 ? (
              <div className="py-10 text-center text-caption text-fg-muted">
                {pickerQuery ? "没有匹配该关键词的仓库，可在下方直接输入 owner/repo 绑定。" : "未获取到可访问的 GitHub 仓库。"}
              </div>
            ) : (
              filteredRemoteRepos.map((repo) => {
                const alreadyBound = boundFullNameSet.has(repo.fullName.toLowerCase());
                const isBindingThis = bindingRepoName === repo.fullName;
                return (
                  <div
                    key={repo.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-subtle/60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {repo.isPrivate ? (
                          <Lock className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        ) : (
                          <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                        )}
                        <span className="truncate font-mono-code text-caption font-semibold text-fg">
                          {repo.fullName}
                        </span>
                        <Badge tone="neutral" size="xs">
                          {repo.isPrivate ? "私有" : "公开"}
                        </Badge>
                        {!repo.canAdminHooks && (
                          <Badge tone="warning" size="xs">
                            无 Webhook 管理权限
                          </Badge>
                        )}
                      </div>
                      {repo.description && (
                        <Text variant="micro" tone="muted" className="mt-0.5 truncate">
                          {repo.description}
                        </Text>
                      )}
                    </div>

                    {alreadyBound ? (
                      <Badge tone="success" shape="pill" size="xs" className="shrink-0">
                        已绑定
                      </Badge>
                    ) : (
                      <Button
                        variant="primary"
                        size="xs"
                        disabled={Boolean(bindingRepoName)}
                        loading={isBindingThis}
                        onClick={() => void handleBindRepo(repo.fullName)}
                        className="shrink-0"
                      >
                        {!isBindingThis && <Link2 className="h-3 w-3" />}
                        <span>绑定</span>
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {remoteHasMore && (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                size="xs"
                loading={pickerLoading}
                onClick={() => void fetchRemoteReposPage(remotePage + 1, true)}
              >
                加载更多仓库
              </Button>
            </div>
          )}

          {/* Manual owner/repo direct bind fallback (for orgs with >100 repos) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleBindRepo(manualRepoInput);
            }}
            className="flex items-center gap-2 border-t border-hairline pt-3.5"
          >
            <Input
              value={manualRepoInput}
              onChange={(e) => setManualRepoInput(e.target.value)}
              placeholder="或直接输入仓库全名，如 owner/repo"
              className="flex-1 font-mono-code"
            />
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={!manualRepoInput.trim() || Boolean(bindingRepoName)}
              loading={Boolean(bindingRepoName && bindingRepoName === manualRepoInput.trim())}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>直接绑定</span>
            </Button>
          </form>
        </div>
      </Modal>

      {/* Confirm Dialogs */}
      <ConfirmDialog
        open={rotateConfirmOpen}
        onClose={() => setRotateConfirmOpen(false)}
        onConfirm={() => void handleSaveConfig(true)}
        loading={saving}
        title="确认轮换 Webhook 密钥"
        description="旧密钥将立即失效。已自动托管 Webhook 的绑定仓库将同步更新新密钥；如您曾在其他仓库手动配置过旧密钥，请一并更新。"
        confirmLabel="确认重置密钥"
        variant="danger"
      />

      <ConfirmDialog
        open={disconnectConfirmOpen}
        onClose={() => setDisconnectConfirmOpen(false)}
        onConfirm={() => void handleDisconnectGitHub()}
        loading={disconnecting}
        title="确认断开 GitHub 授权连接"
        description="断开后将清除已加密保存的 GitHub 授权令牌，后续将无法自动绑定仓库或使用「立即同步」；已安装的仓库 Webhook 仍可继续工作。"
        confirmLabel="确认断开"
        variant="danger"
      />

      <ConfirmDialog
        open={Boolean(unbindTarget)}
        onClose={() => setUnbindTarget(null)}
        onConfirm={() => void handleUnbindRepo()}
        loading={unbinding}
        title="确认解绑 GitHub 仓库"
        description={
          unbindTarget
            ? `解绑 ${unbindTarget.repoFullName} 后，Orbit 将尝试自动移除该仓库中托管的 Webhook（已关联的历史 Commit/PR 记录会保留）。`
            : undefined
        }
        confirmLabel="确认解绑"
        variant="danger"
      />
    </FadeIn>
  );
}
