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
  Info,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Unlink,
  Webhook,
  Wrench,
  X,
} from "lucide-react";
import {
  GIT_EVENT_KIND_OPTIONS,
  GitEventKindBadge,
  GitEventKindIcon,
  StatusPill,
  getGitStateBadgeTone,
} from "@/components/domain";
import {
  Alert,
  Badge,
  Button,
  Card,
  Collapse,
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
import { giteeApi, githubApi, projectsApi, tasksApi } from "@/client/api";
import { canRoleEditTask, cn } from "@/shared/utils";
import type {
  GitEventItem,
  GitEventKind,
  GitHubDeviceFlowStartPayload,
  GitHubRemoteRepoItem,
  GitIntegrationPayload,
  HostingProvider,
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

function GiteeMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn("h-4 w-4", className)}
    >
      <path d="M11.984 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.016 0zm6.09 5.333c.328 0 .593.266.592.593v1.482a.594.594 0 0 1-.593.592H9.777c-.982 0-1.778.796-1.778 1.778v5.63c0 .327.266.592.593.592h5.63c.982 0 1.778-.796 1.778-1.778v-.296a.593.593 0 0 0-.592-.593h-4.15a.592.592 0 0 1-.592-.592v-1.482a.593.593 0 0 1 .593-.592h6.815c.327 0 .593.265.593.592v3.408a4 4 0 0 1-4 4H5.926a.593.593 0 0 1-.593-.593V9.778a4.444 4.444 0 0 1 4.445-4.444h8.296Z" />
    </svg>
  );
}

const GITHUB_MANUAL_STEPS = [
  "进入 GitHub 仓库 Settings → Webhooks → Add webhook",
  "Payload URL 填入上方地址，Content type 选择 application/json",
  "Secret 粘贴上方 Webhook 密钥（系统使用 X-Hub-Signature-256 HMAC-SHA256 验签）",
  "触发事件勾选 Pushes、Pull requests、Branch or tag creation/deletion、Releases 即可全量采集",
];

const GITEE_MANUAL_STEPS = [
  "进入 Gitee 仓库 管理 → WebHooks → 添加 WebHook",
  "URL 填入上方 Payload URL",
  "勾选「WebHook 签名密钥」（推荐，HMAC-SHA256 验签）或「WebHook 密码」并粘贴上方密钥",
  "事件勾选 Push、Tag Push、Pull Request 即可实时全量采集",
];

export function GitIntegrationView({
  workspace,
  currentUser,
  refreshSignal = 0,
  onSelectTask,
  onRefresh,
  onToast,
}: {
  workspace: ProjectWorkspaceData;
  currentUser: UserSummary;
  refreshSignal?: number;
  onSelectTask: (taskId: string) => void;
  onRefresh?: () => Promise<void>;
  onToast: (t: Omit<ToastItem, "id">) => void;
}) {
  const isAdmin = currentUser.role === "ADMIN";
  const canWrite = currentUser.role !== "VIEWER";

  const [data, setData] = useState<GitIntegrationPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [activePlatform, setActivePlatform] = useState<HostingProvider>("GITHUB");
  const platformAutoInitRef = useRef(false);

  // Confirm dialogs
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [giteeDisconnectConfirmOpen, setGiteeDisconnectConfirmOpen] = useState(false);
  const [giteeDisconnecting, setGiteeDisconnecting] = useState(false);
  const [unbindTarget, setUnbindTarget] = useState<ProjectGitHubRepoItem | null>(null);
  const [unbinding, setUnbinding] = useState(false);

  // Gitee PAT / OAuth Connect modal state
  const [giteeModalOpen, setGiteeModalOpen] = useState(false);
  const [giteePatInput, setGiteePatInput] = useState("");
  const [giteeConnecting, setGiteeConnecting] = useState(false);
  const [giteeConnectError, setGiteeConnectError] = useState("");

  // Per-repo & config busy states
  const [syncingRepoId, setSyncingRepoId] = useState<string | null>(null);
  const [repairingRepoId, setRepairingRepoId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  // Device Flow modal state
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [deviceStarting, setDeviceStarting] = useState(false);
  const [deviceFlow, setDeviceFlow] = useState<GitHubDeviceFlowStartPayload | null>(null);
  const [deviceState, setDeviceState] = useState<"idle" | "pending" | "expired" | "denied" | "error">("idle");
  const [deviceError, setDeviceError] = useState("");
  const [deviceRemainingSec, setDeviceRemainingSec] = useState(0);

  // Repo Picker modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPlatform, setPickerPlatform] = useState<HostingProvider>("GITHUB");
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [remoteRepos, setRemoteRepos] = useState<GitHubRemoteRepoItem[]>([]);
  const [remotePage, setRemotePage] = useState(1);
  const [remoteHasMore, setRemoteHasMore] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [manualRepoInput, setManualRepoInput] = useState("");
  const [bindingRepoName, setBindingRepoName] = useState<string | null>(null);

  // Full Git Events filters
  const [attrFilter, setAttrFilter] = useState<"all" | "unlinked" | "linked">("all");
  const [kindFilter, setKindFilter] = useState<string>("");
  const [repoFilter, setRepoFilter] = useState<string>("");
  const [eventSearch, setEventSearch] = useState("");

  // Assign Tasks to GitEvent Modal
  const [assignTarget, setAssignTarget] = useState<GitEventItem | null>(null);
  const [assignTaskQuery, setAssignTaskQuery] = useState("");
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [assigningTasks, setAssigningTasks] = useState(false);
  const [unlinkingKey, setUnlinkingKey] = useState<string | null>(null);
  const [expandedTaskEventIds, setExpandedTaskEventIds] = useState<Record<string, boolean>>({});

  // Manual Record Git Event Modal
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [recordingEvent, setRecordingEvent] = useState(false);
  const [recKind, setRecKind] = useState<GitEventKind>("COMMIT");
  const [recRef, setRecRef] = useState("");
  const [recTitle, setRecTitle] = useState("");
  const [recUrl, setRecUrl] = useState("");
  const [recRepo, setRecRepo] = useState("");
  const [recState, setRecState] = useState("");
  const [recAuthor, setRecAuthor] = useState("");
  const [recTaskIds, setRecTaskIds] = useState<string[]>([]);
  const [recTaskQuery, setRecTaskQuery] = useState("");

  const onToastRef = useRef(onToast);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const prevRefreshSignalRef = useRef(refreshSignal);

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

  // Handle Gitee OAuth redirect toast params if present in URL
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const oauthState = url.searchParams.get("gitee_oauth");
    const oauthErr = url.searchParams.get("gitee_error");
    if (!oauthState && !oauthErr) return;

    if (oauthState === "connected") {
      setActivePlatform("GITEE");
      platformAutoInitRef.current = true;
      onToastRef.current({
        title: "已成功授权连接 Gitee 账号",
        description: "现在可以点击「绑定仓库」选择要追踪的 Gitee 代码仓。",
        variant: "success",
      });
    } else if (oauthState === "cancelled") {
      setActivePlatform("GITEE");
      platformAutoInitRef.current = true;
      onToastRef.current({
        title: "已取消 Gitee OAuth 授权",
        description: "如需连接可重新发起授权，或直接使用 Gitee 私人令牌连接。",
        variant: "warning",
      });
    } else if (oauthState === "unauthorized") {
      setActivePlatform("GITEE");
      platformAutoInitRef.current = true;
      onToastRef.current({
        title: "Gitee OAuth 授权未生效",
        description: "仅系统管理员账号可执行代码平台连接操作。",
        variant: "error",
      });
    } else if (oauthState === "failed" || oauthErr) {
      setActivePlatform("GITEE");
      platformAutoInitRef.current = true;
      onToastRef.current({
        title: "Gitee OAuth 授权失败",
        description: oauthErr || "换取或校验授权令牌未通过，请重试或改用 Gitee 私人令牌连接。",
        variant: "error",
      });
    }

    url.searchParams.delete("gitee_oauth");
    url.searchParams.delete("gitee_error");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  }, []);

  const loadConfig = useCallback(async () => {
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
      if (!platformAutoInitRef.current) {
        platformAutoInitRef.current = true;
        const hasGh = Boolean(res.github?.connection);
        const hasGitee =
          Boolean(res.gitee?.connection) ||
          res.boundRepos.some((r) => r.provider === "GITEE");
        if (!hasGh && hasGitee) {
          setActivePlatform("GITEE");
        }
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
        title: err instanceof Error ? err.message : "加载代码仓与 Git 动作失败",
        variant: "error",
      });
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [workspace.project.id]);

  // Reset cached data on mount / project switch
  useEffect(() => {
    setData(null);
    setAttrFilter("all");
    setKindFilter("");
    setRepoFilter("");
    setEventSearch("");
    void loadConfig();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadConfig]);

  // Background refresh ONLY when refreshSignal increments
  useEffect(() => {
    if (refreshSignal !== prevRefreshSignalRef.current) {
      prevRefreshSignalRef.current = refreshSignal;
      if (refreshSignal > 0) {
        void loadConfig();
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
              description: "现在可以点击「绑定仓库」选择要追踪的 GitHub 代码仓。",
              variant: "success",
            });
            void loadConfig();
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
      await loadConfig();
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

  async function handleConnectGiteePat(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin || giteeConnecting) return;
    const trimmed = giteePatInput.trim();
    if (!trimmed) {
      setGiteeConnectError("请粘贴你的 Gitee 私人令牌（Personal Access Token）。");
      return;
    }
    setGiteeConnecting(true);
    setGiteeConnectError("");
    try {
      const res = await giteeApi.connectWithPat(trimmed);
      setGiteePatInput("");
      setGiteeModalOpen(false);
      setActivePlatform("GITEE");
      await loadConfig();
      onToast({
        title: `已连接 Gitee 账号 @${res.connection.login}`,
        description: "令牌已通过 AES-256-GCM 加密存储，现在可一键绑定 Gitee 仓库并自动安装 WebHook。",
        variant: "success",
      });
    } catch (err) {
      setGiteeConnectError(err instanceof Error ? err.message : "验证 Gitee 私人令牌失败");
    } finally {
      setGiteeConnecting(false);
    }
  }

  async function handleDisconnectGitee() {
    if (!isAdmin || giteeDisconnecting) return;
    setGiteeDisconnecting(true);
    try {
      await giteeApi.disconnect();
      setGiteeDisconnectConfirmOpen(false);
      await loadConfig();
      onToast({ title: "已断开 Gitee 账号连接", variant: "success" });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "断开 Gitee 连接失败",
        variant: "error",
      });
    } finally {
      setGiteeDisconnecting(false);
    }
  }

  const fetchRemoteReposPage = useCallback(
    async (page: number, append: boolean, provider: HostingProvider) => {
      setPickerLoading(true);
      setPickerError("");
      try {
        const res =
          provider === "GITEE"
            ? await giteeApi.listRemoteRepos({ page })
            : await githubApi.listRemoteRepos({ page });
        setRemoteRepos((prev) => (append ? [...prev, ...res.repos] : res.repos));
        setRemotePage(page);
        setRemoteHasMore(res.hasMore);
      } catch (err) {
        setPickerError(
          err instanceof Error
            ? err.message
            : `拉取 ${provider === "GITEE" ? "Gitee" : "GitHub"} 仓库列表失败`
        );
      } finally {
        setPickerLoading(false);
      }
    },
    []
  );

  function handleOpenRepoPicker(provider: HostingProvider) {
    if (!isAdmin) return;
    setPickerPlatform(provider);
    setPickerOpen(true);
    setPickerQuery("");
    setManualRepoInput("");
    setRemoteRepos([]);
    setRemotePage(1);
    setRemoteHasMore(false);
    void fetchRemoteReposPage(1, false, provider);
  }

  async function handleBindRepo(repoFullName: string) {
    if (!isAdmin || bindingRepoName) return;
    const target = repoFullName.trim();
    if (!target) return;

    const platformLabel = pickerPlatform === "GITEE" ? "Gitee" : "GitHub";
    setBindingRepoName(target);
    try {
      const res = await githubApi.bindProjectRepo(workspace.project.id, target, pickerPlatform);
      await loadConfig();
      setManualRepoInput("");
      if (res.webhookInstalled) {
        onToast({
          title: `已绑定 ${platformLabel} 仓库 ${res.repo.repoFullName}`,
          description: `已自动安装 ${platformLabel} Webhook，实时全量采集提交、PR、分支、标签与发布动态。`,
          variant: "success",
        });
      } else if (res.repo.webhookStatus === "LOCAL_ONLY") {
        onToast({
          title: `已绑定 ${platformLabel} 仓库 ${res.repo.repoFullName}`,
          description: `本地/内网环境无法接收 ${platformLabel} Webhook，可点击「立即同步」全量拉取记录。`,
          variant: "default",
        });
      } else {
        onToast({
          title: `已绑定 ${res.repo.repoFullName}（Webhook 未自动安装）`,
          description: res.repo.webhookError || "请检查仓库管理员权限，或使用「立即同步」。",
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
      await loadConfig();
      onToast({
        title: `已解绑仓库 ${removedName}`,
        description: res.warning
          ? res.warning
          : res.remoteWebhookRemoved
            ? "已同步清理该仓库上的 Orbit Webhook（历史 Git 记录保留）。"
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
    const platformLabel = repo.provider === "GITEE" ? "Gitee" : "GitHub";
    setRepairingRepoId(repo.id);
    try {
      await githubApi.repairRepoWebhook(workspace.project.id, repo.id);
      await loadConfig();
      onToast({
        title: `已为 ${repo.repoFullName} 安装/更新 ${platformLabel} Webhook`,
        description: "已订阅 Push、PR、Branch/Tag 与 Release 全量事件。",
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "安装 Webhook 失败",
        variant: "error",
      });
      await loadConfig();
    } finally {
      setRepairingRepoId(null);
    }
  }

  async function handleSyncRepo(repo: ProjectGitHubRepoItem) {
    if (!canWrite || syncingRepoId) return;
    setSyncingRepoId(repo.id);
    try {
      const res = await githubApi.syncProjectRepo(workspace.project.id, repo.id);
      await loadConfig();
      const scannedSummary = [
        `${res.scannedCommits} 提交`,
        `${res.scannedPrs} PR`,
        `${res.scannedBranches} 分支`,
        `${res.scannedTags} 标签`,
        `${res.scannedReleases} 发布`,
      ].join(" · ");
      onToast({
        title: `${res.repoFullName} 全量同步完成`,
        description: `扫描 ${scannedSummary}；新增 ${res.newEventsCount} 条、更新 ${res.updatedEventsCount} 条，当前未归属 ${res.unlinkedEventsCount} 条。`,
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

  async function handleUpdateWebhookConfig(patch: { enabled?: boolean; rotateSecret?: boolean }) {
    if (!isAdmin || savingConfig) return;
    const wasUnconfigured = activeData?.config.configured === false;
    setSavingConfig(true);
    try {
      const res = await projectsApi.updateGitConfig(workspace.project.id, patch);
      setRotateConfirmOpen(false);
      await loadConfig();
      if (patch.rotateSecret) {
        const syncResults = res.config.webhookSyncResults ?? [];
        const failedSync = syncResults.filter((r) => !r.synced);
        const syncedCount = syncResults.filter((r) => r.synced).length;
        onToast({
          title: wasUnconfigured ? "已初始化 Webhook 密钥" : "已轮换 Webhook 密钥",
          description:
            syncResults.length > 0
              ? failedSync.length === 0
                ? `已自动同步新密钥至 ${syncedCount} 个已绑定 GitHub 仓库。`
                : `已同步 ${syncedCount} 个仓库，${failedSync.length} 个仓库同步失败，请在上方点击重试安装。`
              : undefined,
          variant: failedSync.length > 0 ? "warning" : "success",
        });
      } else {
        onToast({
          title: res.config.enabled ? "已开启 Webhook 实时采集" : "已暂停 Webhook 实时采集",
          variant: "success",
        });
      }
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "保存失败", variant: "error" });
    } finally {
      setSavingConfig(false);
    }
  }

  // Gate rendering to matching project
  const activeData = data && data.projectKey === workspace.project.key ? data : null;
  const isUnconfigured = activeData?.config.configured === false;
  const ghConnection = activeData?.github.connection ?? null;
  const oauthConfigured = activeData?.github.oauthConfigured ?? false;
  const giteeConnection = activeData?.gitee?.connection ?? null;
  const giteeOAuthConfigured = activeData?.gitee?.oauthConfigured ?? false;
  const boundRepos = useMemo(() => activeData?.boundRepos ?? [], [activeData]);
  const allEvents = useMemo(() => activeData?.events ?? [], [activeData]);
  const summary = activeData?.summary ?? { totalEvents: 0, linkedEvents: 0, unlinkedEvents: 0 };

  const boundFullNameSet = useMemo(
    () =>
      new Set(
        boundRepos.map((r) => `${r.provider ?? "GITHUB"}:${r.repoFullName.toLowerCase()}`)
      ),
    [boundRepos]
  );

  const editableTasks = useMemo(
    () =>
      workspace.tasks.filter((t) =>
        canRoleEditTask(currentUser.role, currentUser.id, t.assigneeId)
      ),
    [workspace.tasks, currentUser.role, currentUser.id]
  );

  const editableTaskIdSet = useMemo(
    () => new Set(editableTasks.map((t) => t.id)),
    [editableTasks]
  );

  const repoFilterOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of boundRepos) if (r.repoFullName) set.add(r.repoFullName);
    for (const ev of allEvents) if (ev.repoFullName) set.add(ev.repoFullName);
    return Array.from(set).sort();
  }, [boundRepos, allEvents]);

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    return allEvents.filter((ev) => {
      if (attrFilter === "unlinked" && !ev.isUnlinked) return false;
      if (attrFilter === "linked" && ev.isUnlinked) return false;
      if (kindFilter && ev.kind !== kindFilter) return false;
      if (repoFilter && ev.repoFullName !== repoFilter) return false;
      if (q) {
        const taskStr = ev.tasks.map((t) => `${t.key} ${t.title}`).join(" ");
        const hay = `${ev.ref} ${ev.title} ${ev.author} ${ev.repoFullName} ${taskStr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allEvents, attrFilter, kindFilter, repoFilter, eventSearch]);

  const filteredRemoteRepos = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return remoteRepos;
    return remoteRepos.filter(
      (r) => r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)
    );
  }, [remoteRepos, pickerQuery]);

  // Assign Tasks modal helpers
  function openAssignModal(ev: GitEventItem) {
    setAssignTarget(ev);
    setAssignTaskQuery("");
    setSelectedTaskIds([]);
  }

  const assignAlreadyLinkedIds = useMemo(
    () => new Set((assignTarget?.tasks ?? []).map((t) => t.id)),
    [assignTarget]
  );

  const filteredAssignableTasks = useMemo(() => {
    const q = assignTaskQuery.trim().toLowerCase();
    return editableTasks.filter((t) => {
      if (!q) return true;
      return `${t.key} ${t.title}`.toLowerCase().includes(q);
    });
  }, [editableTasks, assignTaskQuery]);

  async function handleAssignTasksSubmit() {
    if (!assignTarget || selectedTaskIds.length === 0 || assigningTasks) return;
    setAssigningTasks(true);
    try {
      await Promise.all(
        selectedTaskIds.map((tid) =>
          tasksApi.linkGitEvents(tid, { gitEventIds: [assignTarget.id] })
        )
      );
      const count = selectedTaskIds.length;
      const refLabel = assignTarget.ref;
      setAssignTarget(null);
      setSelectedTaskIds([]);
      await Promise.all([loadConfig(), onRefresh?.()]);
      onToast({
        title: `已将 ${refLabel} 关联至 ${count} 项任务`,
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "关联任务失败",
        variant: "error",
      });
    } finally {
      setAssigningTasks(false);
    }
  }

  async function handleUnlinkFromEventRow(taskId: string, taskKey: string, gitEventId: string) {
    const busyKey = `${taskId}:${gitEventId}`;
    if (unlinkingKey) return;
    setUnlinkingKey(busyKey);
    try {
      await tasksApi.unlinkGitEvent(taskId, gitEventId);
      await Promise.all([loadConfig(), onRefresh?.()]);
      onToast({
        title: `已解除与 ${taskKey} 的关联`,
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "解除关联失败",
        variant: "error",
      });
    } finally {
      setUnlinkingKey(null);
    }
  }

  // Manual Record modal helpers
  function openRecordModal() {
    setRecordModalOpen(true);
    setRecKind("COMMIT");
    setRecRef("");
    setRecTitle("");
    setRecUrl("");
    setRecRepo(boundRepos.length === 1 ? boundRepos[0].repoFullName : "");
    setRecState("");
    setRecAuthor("");
    setRecTaskIds([]);
    setRecTaskQuery("");
  }

  const filteredRecordTasks = useMemo(() => {
    const q = recTaskQuery.trim().toLowerCase();
    return editableTasks.filter((t) => {
      if (!q) return true;
      return `${t.key} ${t.title}`.toLowerCase().includes(q);
    });
  }, [editableTasks, recTaskQuery]);

  async function handleRecordEventSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite || recordingEvent) return;
    if (!recRef.trim() && !recUrl.trim()) {
      onToast({ title: "请填写引用标识（SHA / PR号 / 分支 / 标签）或 Git 链接", variant: "error" });
      return;
    }
    setRecordingEvent(true);
    try {
      await projectsApi.recordGitEvent(workspace.project.id, {
        kind: recKind,
        ref: recRef.trim() || undefined,
        title: recTitle.trim() || undefined,
        url: recUrl.trim() || undefined,
        repoFullName: recRepo.trim() || undefined,
        state: recState.trim() || undefined,
        author: recAuthor.trim() || undefined,
        taskIds: recTaskIds,
      });
      setRecordModalOpen(false);
      await Promise.all([loadConfig(), onRefresh?.()]);
      onToast({
        title:
          recTaskIds.length > 0
            ? `已录入 Git 动作并归属至 ${recTaskIds.length} 项任务`
            : "已录入 Git 动作（标记为未归属）",
        variant: "success",
      });
    } catch (err) {
      onToast({
        title: err instanceof Error ? err.message : "录入 Git 动作失败",
        variant: "error",
      });
    } finally {
      setRecordingEvent(false);
    }
  }

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-8 px-6 py-8 md:px-8">
      <PageHeader
        title="代码仓与全量 Git 动作追踪"
        description="支持同时连接 GitHub 与 Gitee（码云），通过 Webhook 与主动同步全量采集项目仓库的 Commit、PR、Branch、Tag、Release 等所有 Git 动作。系统不依赖正则猜测，也不自动修改任务状态；未归属任何任务的动作将显性标出，支持页面手动归属或通过 MCP 关联。"
        actions={
          <div className="flex items-center gap-2">
            {canWrite && (
              <Button variant="primary" size="sm" onClick={openRecordModal}>
                <Plus className="h-3.5 w-3.5" />
                <span>手动录入 Git 动作</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void loadConfig()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              <span>刷新动态</span>
            </Button>
          </div>
        }
      />

      {/* Top Row: GitHub Connection & Bound Repos (7 cols) + Attribution Summary & Webhook Status (5 cols) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          {/* Card 1: Workspace Dual-Platform (GitHub + Gitee) Connection & Bound Repos */}
          <Card padding="md" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-control border border-hairline bg-sidebar p-0.5">
                <button
                  type="button"
                  onClick={() => setActivePlatform("GITHUB")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-caption font-medium transition-colors",
                    activePlatform === "GITHUB"
                      ? "bg-surface text-fg shadow-xs"
                      : "text-fg-secondary hover:text-fg"
                  )}
                >
                  <GitHubMark className="h-3.5 w-3.5" />
                  <span>GitHub</span>
                  {ghConnection && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-success"
                      title={`已连接 @${ghConnection.login}`}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActivePlatform("GITEE")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-caption font-medium transition-colors",
                    activePlatform === "GITEE"
                      ? "bg-surface text-fg shadow-xs"
                      : "text-fg-secondary hover:text-fg"
                  )}
                >
                  <GiteeMark className="h-3.5 w-3.5" />
                  <span>Gitee（码云）</span>
                  {giteeConnection && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-success"
                      title={`已连接 @${giteeConnection.login}`}
                    />
                  )}
                </button>
              </div>

              <Badge
                tone={
                  (activePlatform === "GITEE" ? giteeConnection : ghConnection)
                    ? "success"
                    : "neutral"
                }
                shape="pill"
                size="md"
                className="gap-1.5"
              >
                <ShieldCheck className="h-3 w-3" />
                {!activeData
                  ? "加载中..."
                  : (activePlatform === "GITEE" ? giteeConnection : ghConnection)
                    ? "已授权连接"
                    : "未连接"}
              </Badge>
            </div>

            {!activeData ? (
              <div className="flex items-center gap-2 py-4 text-caption text-fg-muted">
                <Spinner size="sm" />
                <span>正在读取代码平台授权状态...</span>
              </div>
            ) : activePlatform === "GITEE" ? (
              giteeConnection ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-sidebar px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {isSafeHttpUrl(giteeConnection.avatarUrl) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={giteeConnection.avatarUrl}
                        alt={giteeConnection.login}
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 shrink-0 rounded-full border border-hairline object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-hairline bg-subtle text-fg">
                        <GiteeMark className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Text as="span" variant="label" className="truncate font-semibold">
                          {giteeConnection.name || giteeConnection.login}
                        </Text>
                        {isSafeHttpUrl(giteeConnection.profileUrl) ? (
                          <a
                            href={giteeConnection.profileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono-code text-caption text-accent hover:underline"
                          >
                            @{giteeConnection.login}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="font-mono-code text-caption text-fg-muted">
                            @{giteeConnection.login}
                          </span>
                        )}
                        <Badge tone="neutral" size="xs">
                          {giteeConnection.authMethod === "OAUTH" ? "OAuth 2.0" : "私人令牌"}
                        </Badge>
                      </div>
                      <Text variant="micro" tone="muted" className="mt-0.5">
                        团队共享授权 · 连接于 {formatShortTime(giteeConnection.connectedAt)}
                        {giteeConnection.connectedBy
                          ? `（由 ${giteeConnection.connectedBy.name} 授权）`
                          : ""}
                      </Text>
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => {
                          setGiteeConnectError("");
                          setGiteePatInput("");
                          setGiteeModalOpen(true);
                        }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>更新令牌</span>
                      </Button>
                      <Button
                        variant="subtle"
                        size="xs"
                        className="text-danger hover:not-disabled:border-danger-border hover:not-disabled:text-danger"
                        onClick={() => setGiteeDisconnectConfirmOpen(true)}
                      >
                        <Unlink className="h-3 w-3" />
                        <span>断开</span>
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-sidebar p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Text variant="label" className="font-semibold">
                      连接 Gitee（码云）私人令牌或 OAuth
                    </Text>
                    <Text variant="caption" tone="secondary" className="leading-relaxed">
                      无需配置环境变量，直接填入 Gitee 私人令牌（AES-256-GCM 加密存储）即可一键搜索绑定个人或企业组织下的
                      Gitee 仓库、自动配置 HMAC-SHA256 签名 WebHook，并随时全量同步历史提交、PR、分支与标签。
                    </Text>
                  </div>
                  {isAdmin ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setGiteeConnectError("");
                        setGiteePatInput("");
                        setGiteeModalOpen(true);
                      }}
                      className="shrink-0"
                    >
                      <GiteeMark className="h-3.5 w-3.5" />
                      <span>连接 Gitee 账号</span>
                    </Button>
                  ) : (
                    <Text as="span" variant="caption" tone="muted" className="shrink-0">
                      仅管理员可授权连接
                    </Text>
                  )}
                </div>
              )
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
                    ）。填入 Client ID 并开启 Device Flow 后即可一键授权；右侧仍可展开手动 Webhook
                    凭据备用。
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-hairline bg-sidebar p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Text variant="label" className="font-semibold">
                      通过 GitHub Device Flow 一步授权
                    </Text>
                    <Text variant="caption" tone="secondary" className="leading-relaxed">
                      授权后直接在下方勾选项目对应的 GitHub 仓库，自动配置 Webhook 实时采集仓库全部
                      Git 动作，也可随时点击「立即同步」全量回溯历史记录。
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

            {/* Bound Repositories */}
            <div className="space-y-3 border-t border-hairline pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-fg-muted" />
                  <Text as="span" variant="label" className="font-semibold">
                    当前项目已绑定仓库 ({boundRepos.length})
                  </Text>
                </div>
                {isAdmin && (ghConnection || giteeConnection) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ghConnection && (
                      <Button
                        variant={
                          activePlatform === "GITHUB" || !giteeConnection ? "primary" : "secondary"
                        }
                        size="xs"
                        onClick={() => handleOpenRepoPicker("GITHUB")}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{giteeConnection ? "绑定 GitHub 仓" : "绑定仓库"}</span>
                      </Button>
                    )}
                    {giteeConnection && (
                      <Button
                        variant={
                          activePlatform === "GITEE" || !ghConnection ? "primary" : "secondary"
                        }
                        size="xs"
                        onClick={() => handleOpenRepoPicker("GITEE")}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{ghConnection ? "绑定 Gitee 仓" : "绑定 Gitee 仓库"}</span>
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {activeData && !activeData.isPublicWebhookOrigin && boundRepos.length > 0 && (
                <Alert tone="info" icon={<Info className="h-4 w-4" />}>
                  检测到当前 Orbit 访问地址为本地或内网环境，外部代码平台无法回调推送 Webhook；可随时点击仓库右侧的「立即同步」全量拉取最新提交、PR、分支、标签与发布记录。
                </Alert>
              )}

              {boundRepos.length === 0 ? (
                <div className="rounded-card border border-dashed border-hairline bg-subtle/40 px-4 py-6 text-center">
                  <Text variant="caption" tone="muted">
                    {ghConnection || giteeConnection
                      ? isAdmin
                        ? "当前项目尚未绑定代码仓库，点击右上角「绑定仓库」勾选一个或多个 GitHub / Gitee 代码仓即可开始全量采集。"
                        : "当前项目尚未绑定代码仓库，请联系管理员绑定。"
                      : "在上方连接 GitHub 或 Gitee（码云）账号后，即可在此为当前项目绑定一个或多个代码仓库。"}
                  </Text>
                </div>
              ) : (
                <div className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline">
                  {boundRepos.map((repo) => {
                    const isGiteeRepo = repo.provider === "GITEE";
                    const repoPlatformConnected = isGiteeRepo
                      ? Boolean(giteeConnection)
                      : Boolean(ghConnection);
                    const isSyncing = syncingRepoId === repo.id;
                    const isRepairing = repairingRepoId === repo.id;
                    const statusBadge =
                      repo.webhookStatus === "ACTIVE"
                        ? { tone: "success" as const, label: "Webhook 实时采集" }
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
                            <Badge tone="neutral" size="xs" className="gap-1">
                              {isGiteeRepo ? (
                                <GiteeMark className="h-2.5 w-2.5" />
                              ) : (
                                <GitHubMark className="h-2.5 w-2.5" />
                              )}
                              <span>{isGiteeRepo ? "Gitee" : "GitHub"}</span>
                            </Badge>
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
                            repoPlatformConnected &&
                            activeData?.isPublicWebhookOrigin && (
                              <Button
                                variant="secondary"
                                size="xs"
                                disabled={Boolean(repairingRepoId)}
                                loading={isRepairing}
                                title={
                                  repo.webhookStatus === "ACTIVE"
                                    ? "更新远端 Webhook 订阅事件（Push/PR/Branch/Tag/Release）"
                                    : `安装 ${isGiteeRepo ? "Gitee" : "GitHub"} Webhook`
                                }
                                onClick={() => void handleRepairWebhook(repo)}
                              >
                                {!isRepairing && <Wrench className="h-3 w-3" />}
                                <span>
                                  {repo.webhookStatus === "ACTIVE" ? "更新 Webhook" : "安装 Webhook"}
                                </span>
                              </Button>
                            )}
                          {canWrite && repoPlatformConnected && (
                            <Button
                              variant="secondary"
                              size="xs"
                              disabled={Boolean(syncingRepoId)}
                              onClick={() => void handleSyncRepo(repo)}
                            >
                              <RefreshCw
                                className={cn("h-3 w-3", isSyncing && "animate-spin")}
                              />
                              <span>{isSyncing ? "全量同步中..." : "立即同步"}</span>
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
        </div>

        {/* Right Column: Attribution Overview + Webhook Ingestion Control */}
        <div className="space-y-5 lg:col-span-5">
          <Card padding="md" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <Text variant="label" className="font-semibold">
                Git 动作归属总览
              </Text>
              <Badge
                tone={summary.unlinkedEvents > 0 ? "warning" : "success"}
                shape="pill"
                size="xs"
              >
                {summary.unlinkedEvents > 0
                  ? `${summary.unlinkedEvents} 条待归属`
                  : "全部已归属"}
              </Badge>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setAttrFilter("all")}
                className={cn(
                  "rounded-control border p-3 text-left transition-colors",
                  attrFilter === "all"
                    ? "border-accent-border bg-accent-soft/60"
                    : "border-hairline bg-sidebar hover:bg-subtle/60"
                )}
              >
                <Text variant="micro" tone="muted">
                  全量动作
                </Text>
                <div className="mt-1 font-mono-code text-xl font-semibold text-fg tabular-nums">
                  {summary.totalEvents}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAttrFilter("unlinked")}
                className={cn(
                  "rounded-control border p-3 text-left transition-colors",
                  attrFilter === "unlinked"
                    ? "border-warning-border bg-warning-soft"
                    : summary.unlinkedEvents > 0
                      ? "border-warning-border/70 bg-warning-soft/50 hover:bg-warning-soft"
                      : "border-hairline bg-sidebar hover:bg-subtle/60"
                )}
              >
                <Text
                  variant="micro"
                  className={summary.unlinkedEvents > 0 ? "font-medium text-warning" : "text-fg-muted"}
                >
                  未归属任务
                </Text>
                <div
                  className={cn(
                    "mt-1 font-mono-code text-xl font-semibold tabular-nums",
                    summary.unlinkedEvents > 0 ? "text-warning" : "text-fg"
                  )}
                >
                  {summary.unlinkedEvents}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAttrFilter("linked")}
                className={cn(
                  "rounded-control border p-3 text-left transition-colors",
                  attrFilter === "linked"
                    ? "border-success-border bg-success-soft/60"
                    : "border-hairline bg-sidebar hover:bg-subtle/60"
                )}
              >
                <Text variant="micro" tone="muted">
                  已归属任务
                </Text>
                <div className="mt-1 font-mono-code text-xl font-semibold text-fg tabular-nums">
                  {summary.linkedEvents}
                </div>
              </button>
            </div>

            <div className="space-y-2.5 rounded-card border border-hairline bg-sidebar p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-caption font-semibold text-fg">
                  <Webhook className="h-3.5 w-3.5 text-fg-muted" />
                  <span>Webhook 全量采集接收</span>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-caption text-fg-secondary">
                  <input
                    type="checkbox"
                    disabled={!isAdmin || savingConfig || !activeData}
                    checked={Boolean(activeData?.config.enabled)}
                    onChange={(e) => void handleUpdateWebhookConfig({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 rounded accent-accent"
                  />
                  <span>{activeData?.config.enabled ? "监听中" : "已暂停"}</span>
                </label>
              </div>
              <Text variant="caption" tone="secondary" className="leading-relaxed">
                Webhook 持续捕获仓库的全部 Push、PR、Branch、Tag 与 Release 事件并原样入库，
                <strong className="font-medium text-fg">不做正则猜测、绝不自动修改任务状态</strong>
                ；所有任务归属均由团队或 AI（MCP）按实际功能显式关联。
              </Text>
            </div>
          </Card>

          {/* Collapsible Manual Webhook Credentials */}
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setManualOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-subtle/60"
            >
              <div className="flex items-center gap-2 text-caption font-medium text-fg-secondary">
                <Webhook className="h-3.5 w-3.5 text-fg-muted" />
                <span>高级 · 手动 GitHub / Gitee Webhook 凭据（备用）</span>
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
                      ? "当前项目尚未初始化 Webhook 密钥。绑定仓库或点击「生成密钥」即可自动初始化。"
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
                      Webhook Secret（GitHub X-Hub-Signature-256 / Gitee 签名密钥或密码）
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
                          disabled={savingConfig}
                          title={isUnconfigured ? "初始化项目 Webhook 密钥" : "轮换密钥"}
                          onClick={() =>
                            isUnconfigured
                              ? void handleUpdateWebhookConfig({ rotateSecret: true })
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
                  <Text as="div" variant="caption" className="mb-2 font-semibold text-fg">
                    {activePlatform === "GITEE" ? "Gitee" : "GitHub"} 手动配置步骤（如需绕过自动安装）
                  </Text>
                  <ol className="list-decimal space-y-1 pl-4 text-caption leading-relaxed text-fg-secondary">
                    {(activePlatform === "GITEE" ? GITEE_MANUAL_STEPS : GITHUB_MANUAL_STEPS).map(
                      (step, idx) => (
                        <li key={idx}>{step}</li>
                      )
                    )}
                  </ol>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Full Untruncated Project Git Events Feed */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Text variant="label" className="font-semibold">
              项目全量 Git 动作流 ({filteredEvents.length}
              {filteredEvents.length !== summary.totalEvents ? ` / ${summary.totalEvents}` : ""})
            </Text>
            {summary.unlinkedEvents > 0 && (
              <Badge tone="warning" size="xs" className="gap-1">
                <AlertTriangle className="h-3 w-3" />
                {summary.unlinkedEvents} 条未归属任务
              </Badge>
            )}
            {activeData?.truncated && (
              <Badge
                tone="neutral"
                size="xs"
                title="历史总计与未归属统计仍基于全库精确计数，列表默认展示最新 500 条动作"
              >
                仅展示最新 {allEvents.length} 条
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-control border border-hairline bg-sidebar p-0.5">
              <Button
                variant={attrFilter === "all" ? "primary" : "ghost"}
                size="xs"
                onClick={() => setAttrFilter("all")}
              >
                全部 ({summary.totalEvents})
              </Button>
              <Button
                variant={attrFilter === "unlinked" ? "primary" : "ghost"}
                size="xs"
                onClick={() => setAttrFilter("unlinked")}
                className={
                  attrFilter !== "unlinked" && summary.unlinkedEvents > 0
                    ? "text-warning"
                    : undefined
                }
              >
                未归属 ({summary.unlinkedEvents})
              </Button>
              <Button
                variant={attrFilter === "linked" ? "primary" : "ghost"}
                size="xs"
                onClick={() => setAttrFilter("linked")}
              >
                已归属 ({summary.linkedEvents})
              </Button>
            </div>

            <Select
              size="sm"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              className="w-28"
            >
              <option value="">全部类型</option>
              {GIT_EVENT_KIND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>

            {repoFilterOptions.length > 1 && (
              <Select
                size="sm"
                value={repoFilter}
                onChange={(e) => setRepoFilter(e.target.value)}
                className="w-40 font-mono-code"
              >
                <option value="">全部仓库</option>
                {repoFilterOptions.map((repoName) => (
                  <option key={repoName} value={repoName}>
                    {repoName}
                  </option>
                ))}
              </Select>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <Input
                size="sm"
                value={eventSearch}
                onChange={(e) => setEventSearch(e.target.value)}
                placeholder="搜索 ref / 说明 / 作者..."
                className="w-56 pl-8"
              />
            </div>
          </div>
        </div>

        {!activeData && loading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-caption text-fg-muted">
            <Spinner size="sm" />
            <span>正在加载项目全量 Git 动作...</span>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-10 text-center text-caption text-fg-muted">
            {summary.totalEvents === 0
              ? "当前项目尚无任何 Git 动作记录。绑定仓库后可通过 Webhook 自动采集、点击「立即同步」全量拉取，或通过「手动录入」/ MCP 登记。"
              : "当前筛选条件下暂无匹配的 Git 动作。"}
          </div>
        ) : (
          <div className="divide-y divide-hairline">
            {filteredEvents.map((ev) => {
              const stateBadgeTone = getGitStateBadgeTone(ev.state);
              const isMultiTask = !ev.isUnlinked && ev.tasks.length > 1;
              const singleTask = !ev.isUnlinked && ev.tasks.length === 1 ? ev.tasks[0] : null;
              const isTasksExpanded = isMultiTask && Boolean(expandedTaskEventIds[ev.id]);

              return (
                <div
                  key={ev.id}
                  className={cn(
                    "relative px-5 py-3 text-caption transition-colors duration-[var(--duration-fast)] hover:bg-subtle/60",
                    ev.isUnlinked && "bg-warning-soft/25 pl-6"
                  )}
                >
                  {ev.isUnlinked && (
                    <span
                      className="absolute inset-y-0 left-0 w-[3px] bg-warning-solid"
                      title="尚未归属到任何任务"
                    />
                  )}

                  {/* Row 1: Full-width Commit Metadata & Title on Left, Compact Fixed-Width Controls on Right */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <GitEventKindIcon kind={ev.kind} />
                        <GitEventKindBadge kind={ev.kind} />
                        <Badge tone="neutral" size="xs" className="font-mono-code">
                          {ev.repoFullName ||
                            (ev.provider === "GIT"
                              ? "本地 Git"
                              : ev.provider === "GITEE"
                                ? "Gitee"
                                : "GitHub")}
                        </Badge>
                        {ev.repoFullName && ev.provider === "GITEE" && (
                          <Badge tone="neutral" size="xs">
                            Gitee
                          </Badge>
                        )}
                        <Text as="span" variant="mono" className="shrink-0 font-semibold">
                          {ev.ref}
                        </Text>
                        <Badge tone={stateBadgeTone} size="xs" className="font-mono-code">
                          {ev.state}
                        </Badge>
                        {ev.author && (
                          <span className="text-micro text-fg-muted">作者：{ev.author}</span>
                        )}
                        <span className="font-mono-code text-micro text-fg-muted">
                          {formatShortTime(ev.occurredAt)}
                        </span>
                      </div>

                      <div className="flex items-start gap-1.5 pl-5">
                        <Text
                          as="span"
                          variant="label"
                          className="min-w-0 break-words font-medium leading-snug text-fg"
                        >
                          {ev.title}
                        </Text>
                        {isSafeHttpUrl(ev.url) && (
                          <a
                            href={ev.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={ev.provider === "GITEE" ? "在 Gitee 中打开" : "在 GitHub 中打开"}
                            className="mt-0.5 shrink-0 text-fg-muted transition-colors hover:text-accent"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2 pl-5 sm:pl-0 sm:pt-0.5">
                      {ev.isUnlinked ? (
                        <Badge tone="warning" shape="pill" size="xs" className="gap-1 font-medium">
                          <AlertTriangle className="h-3 w-3" />
                          未归属
                        </Badge>
                      ) : singleTask ? (
                        (() => {
                          const canUnlinkSingle = editableTaskIdSet.has(singleTask.id);
                          const isUnlinkingSingle = unlinkingKey === `${singleTask.id}:${ev.id}`;
                          return (
                            <div className="inline-flex items-center gap-1 rounded-control border border-hairline bg-surface px-1.5 py-0.5">
                              <button
                                type="button"
                                onClick={() => onSelectTask(singleTask.id)}
                                title={`${singleTask.key} · ${singleTask.title}`}
                                className="inline-flex items-center font-mono-code text-caption font-medium text-accent hover:underline"
                              >
                                {singleTask.key}
                              </button>
                              <StatusPill
                                name={singleTask.status.name}
                                color={singleTask.status.color}
                              />
                              {canUnlinkSingle && (
                                <button
                                  type="button"
                                  disabled={Boolean(unlinkingKey)}
                                  title={`解除与 ${singleTask.key} 的关联`}
                                  onClick={() =>
                                    void handleUnlinkFromEventRow(
                                      singleTask.id,
                                      singleTask.key,
                                      ev.id
                                    )
                                  }
                                  className="rounded p-0.5 text-fg-muted transition-colors hover:text-danger disabled:opacity-40"
                                >
                                  <X
                                    className={cn(
                                      "h-3 w-3",
                                      isUnlinkingSingle && "animate-pulse"
                                    )}
                                  />
                                </button>
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        <button
                          type="button"
                          aria-expanded={isTasksExpanded}
                          onClick={() =>
                            setExpandedTaskEventIds((prev) => ({
                              ...prev,
                              [ev.id]: !prev[ev.id],
                            }))
                          }
                          className={cn(
                            "inline-flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-caption font-medium transition-colors duration-[var(--duration-fast)]",
                            isTasksExpanded
                              ? "border-accent-border bg-accent-soft text-accent"
                              : "border-hairline bg-surface text-fg-secondary hover:border-strong hover:text-fg"
                          )}
                        >
                          <ChevronDown
                            className={cn(
                              "h-3.5 w-3.5 transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
                              !isTasksExpanded && "-rotate-90"
                            )}
                          />
                          <span>已关联 {ev.tasks.length} 个任务</span>
                        </button>
                      )}

                      {canWrite && editableTasks.length > 0 && (
                        <Button
                          variant={ev.isUnlinked ? "primary" : "secondary"}
                          size="xs"
                          onClick={() => openAssignModal(ev)}
                        >
                          <Link2 className="h-3 w-3" />
                          <span>{ev.isUnlinked ? "关联任务" : "追加任务"}</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Collapsible Multi-Task Drawer (default collapsed so multi-task commits stay ultra-clean) */}
                  {isMultiTask && (
                    <Collapse open={isTasksExpanded}>
                      <div className="flex flex-wrap items-center gap-1.5 pl-5 pt-2.5">
                        {ev.tasks.map((t) => {
                          const canUnlinkThis = editableTaskIdSet.has(t.id);
                          const isUnlinkingThis = unlinkingKey === `${t.id}:${ev.id}`;
                          return (
                            <div
                              key={t.id}
                              className="inline-flex max-w-full items-center gap-1 rounded-control border border-hairline bg-surface px-1.5 py-0.5"
                            >
                              <button
                                type="button"
                                onClick={() => onSelectTask(t.id)}
                                title={`${t.key} · ${t.title}`}
                                className="inline-flex items-center gap-1.5 font-mono-code text-caption font-medium text-accent hover:underline"
                              >
                                <span>{t.key}</span>
                              </button>
                              <StatusPill name={t.status.name} color={t.status.color} />
                              {canUnlinkThis && (
                                <button
                                  type="button"
                                  disabled={Boolean(unlinkingKey)}
                                  title={`解除与 ${t.key} 的关联`}
                                  onClick={() =>
                                    void handleUnlinkFromEventRow(t.id, t.key, ev.id)
                                  }
                                  className="rounded p-0.5 text-fg-muted transition-colors hover:text-danger disabled:opacity-40"
                                >
                                  <X className={cn("h-3 w-3", isUnlinkingThis && "animate-pulse")} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </Collapse>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Modal 1: Assign Tasks to a Git Event */}
      <Modal
        open={Boolean(assignTarget)}
        onClose={() => {
          if (!assigningTasks) setAssignTarget(null);
        }}
        title={assignTarget ? `归属 Git 动作 · ${assignTarget.ref}` : "关联任务"}
        subtitle="支持将单条 Git 动作归属给一个或多个任务；关联后不会修改任务状态"
        maxWidth="max-w-lg"
      >
        {assignTarget && (
          <div className="space-y-4">
            <div className="rounded-card border border-hairline bg-sidebar p-3 text-caption">
              <div className="flex flex-wrap items-center gap-1.5">
                <GitEventKindIcon kind={assignTarget.kind} />
                <GitEventKindBadge kind={assignTarget.kind} />
                <Text as="span" variant="mono" className="font-semibold">
                  {assignTarget.ref}
                </Text>
                <Badge tone="neutral" size="xs" className="font-mono-code">
                  {assignTarget.repoFullName || "本地 Git"}
                </Badge>
              </div>
              <Text variant="caption" tone="secondary" className="mt-1">
                {assignTarget.title}
              </Text>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <Input
                size="sm"
                value={assignTaskQuery}
                onChange={(e) => setAssignTaskQuery(e.target.value)}
                placeholder="按任务编号或标题搜索..."
                className="pl-8"
              />
            </div>

            <div className="max-h-[280px] divide-y divide-hairline overflow-y-auto rounded-card border border-hairline">
              {filteredAssignableTasks.length === 0 ? (
                <div className="py-8 text-center text-caption text-fg-muted">
                  没有匹配的可操作任务
                </div>
              ) : (
                filteredAssignableTasks.map((t) => {
                  const already = assignAlreadyLinkedIds.has(t.id);
                  const checked = selectedTaskIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={cn(
                        "flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-caption hover:bg-subtle/60",
                        already && "cursor-default opacity-60"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={already}
                          checked={already || checked}
                          onChange={() =>
                            setSelectedTaskIds((prev) =>
                              prev.includes(t.id)
                                ? prev.filter((id) => id !== t.id)
                                : [...prev, t.id]
                            )
                          }
                          className="h-3.5 w-3.5 rounded accent-accent"
                        />
                        <Text as="span" variant="mono" tone="muted" className="shrink-0">
                          {t.key}
                        </Text>
                        <span className="truncate text-fg">{t.title}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {already && (
                          <Badge tone="success" size="xs">
                            已关联
                          </Badge>
                        )}
                        <StatusPill name={t.status.name} color={t.status.color} />
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-hairline pt-3">
              <Text as="span" variant="caption" tone="muted">
                已新选 {selectedTaskIds.length} 项任务
              </Text>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={assigningTasks}
                  onClick={() => setAssignTarget(null)}
                >
                  取消
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={assigningTasks}
                  disabled={selectedTaskIds.length === 0}
                  onClick={() => void handleAssignTasksSubmit()}
                >
                  确认关联 ({selectedTaskIds.length})
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal 2: Manual Record Git Event Modal */}
      <Modal
        open={recordModalOpen}
        onClose={() => {
          if (!recordingEvent) setRecordModalOpen(false);
        }}
        title="手动录入 Git 动作"
        subtitle="登记任意 Commit、PR、Branch、Tag、Release、Merge、Revert 等动作并选择归属任务"
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleRecordEventSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Git 动作类型" required>
              <Select
                size="sm"
                value={recKind}
                onChange={(e) => setRecKind(e.target.value as GitEventKind)}
              >
                {GIT_EVENT_KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="引用标识（SHA / PR号 / 分支 / 标签）">
              <Input
                size="sm"
                value={recRef}
                onChange={(e) => setRecRef(e.target.value)}
                placeholder="如 a83f21c / #42 / feat/auth / v1.5.0"
                className="font-mono-code"
              />
            </Field>
          </div>

          <Field label="标题 / 动作说明">
            <Input
              size="sm"
              value={recTitle}
              onChange={(e) => setRecTitle(e.target.value)}
              placeholder="如 feat: 实现全量 Git 动作显式归属"
            />
          </Field>

          <Field
            label="Git 链接 URL（可选）"
            hint="粘贴 GitHub 或 Gitee 的 Commit / PR / Branch / Release 链接时会自动补全仓库与引用标识"
          >
            <Input
              size="sm"
              value={recUrl}
              onChange={(e) => setRecUrl(e.target.value)}
              placeholder="https://gitee.com/owner/repo/commit/... 或 https://github.com/..."
            />
          </Field>

          <div className="grid grid-cols-3 gap-2.5">
            <Field label="仓库名（可选）">
              <Input
                size="sm"
                value={recRepo}
                onChange={(e) => setRecRepo(e.target.value)}
                placeholder="owner/repo"
                list="bound-repos-datalist"
                className="font-mono-code"
              />
              <datalist id="bound-repos-datalist">
                {boundRepos.map((r) => (
                  <option key={r.id} value={r.repoFullName} />
                ))}
              </datalist>
            </Field>
            <Field label="状态（可选）">
              <Input
                size="sm"
                value={recState}
                onChange={(e) => setRecState(e.target.value)}
                placeholder="COMMITTED / MERGED"
                className="font-mono-code"
              />
            </Field>
            <Field label="作者（可选）">
              <Input
                size="sm"
                value={recAuthor}
                onChange={(e) => setRecAuthor(e.target.value)}
                placeholder={currentUser.name}
              />
            </Field>
          </div>

          <div className="space-y-2 border-t border-hairline pt-3">
            <div className="flex items-center justify-between">
              <Text variant="caption" className="font-medium text-fg">
                归属任务（可多选，已选 {recTaskIds.length} 项）
              </Text>
              <Input
                size="xs"
                value={recTaskQuery}
                onChange={(e) => setRecTaskQuery(e.target.value)}
                placeholder="筛选任务..."
                className="w-40"
              />
            </div>
            <div className="max-h-[128px] divide-y divide-hairline overflow-y-auto rounded-card border border-hairline">
              {filteredRecordTasks.length === 0 ? (
                <div className="py-5 text-center text-caption text-fg-muted">
                  暂无可关联任务（留空将记录为「未归属」）
                </div>
              ) : (
                filteredRecordTasks.map((t) => {
                  const checked = recTaskIds.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-caption hover:bg-subtle/60"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setRecTaskIds((prev) =>
                              prev.includes(t.id)
                                ? prev.filter((id) => id !== t.id)
                                : [...prev, t.id]
                            )
                          }
                          className="h-3.5 w-3.5 rounded accent-accent"
                        />
                        <Text as="span" variant="mono" tone="muted" className="shrink-0">
                          {t.key}
                        </Text>
                        <span className="truncate">{t.title}</span>
                      </div>
                      <StatusPill name={t.status.name} color={t.status.color} />
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-hairline pt-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={recordingEvent}
              onClick={() => setRecordModalOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={recordingEvent}>
              保存 Git 动作
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal 3: GitHub OAuth Device Flow Modal */}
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
                  <span className="font-mono-code">admin:repo_hook</span>（用于全量拉取仓库并自动创建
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

      {/* Modal 4: GitHub / Gitee Repository Picker Modal */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={`为项目 ${workspace.project.key} 绑定 ${
          pickerPlatform === "GITEE" ? "Gitee（码云）" : "GitHub"
        } 仓库`}
        subtitle="选择仓库后将自动配置全量 Webhook 采集（本地/内网环境可点击立即同步）"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          {ghConnection && giteeConnection && (
            <div className="flex items-center gap-1 rounded-control border border-hairline bg-sidebar p-0.5">
              <button
                type="button"
                onClick={() => {
                  if (pickerPlatform !== "GITHUB") handleOpenRepoPicker("GITHUB");
                }}
                className={cn(
                  "inline-flex flex-1 items-center justify-center gap-1.5 rounded-[5px] px-2.5 py-1.5 text-caption font-medium transition-colors",
                  pickerPlatform === "GITHUB"
                    ? "bg-surface text-fg shadow-xs"
                    : "text-fg-secondary hover:text-fg"
                )}
              >
                <GitHubMark className="h-3.5 w-3.5" />
                <span>GitHub 仓库</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pickerPlatform !== "GITEE") handleOpenRepoPicker("GITEE");
                }}
                className={cn(
                  "inline-flex flex-1 items-center justify-center gap-1.5 rounded-[5px] px-2.5 py-1.5 text-caption font-medium transition-colors",
                  pickerPlatform === "GITEE"
                    ? "bg-surface text-fg shadow-xs"
                    : "text-fg-secondary hover:text-fg"
                )}
              >
                <GiteeMark className="h-3.5 w-3.5" />
                <span>Gitee（码云）仓库</span>
              </button>
            </div>
          )}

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
              onClick={() => void fetchRemoteReposPage(1, false, pickerPlatform)}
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
                <span>
                  正在拉取你的 {pickerPlatform === "GITEE" ? "Gitee" : "GitHub"} 仓库列表...
                </span>
              </div>
            ) : filteredRemoteRepos.length === 0 ? (
              <div className="py-10 text-center text-caption text-fg-muted">
                {pickerQuery
                  ? "没有匹配该关键词的仓库，可在下方直接输入 owner/repo 绑定。"
                  : `未获取到可访问的 ${pickerPlatform === "GITEE" ? "Gitee" : "GitHub"} 仓库。`}
              </div>
            ) : (
              filteredRemoteRepos.map((repo) => {
                const alreadyBound = boundFullNameSet.has(
                  `${pickerPlatform}:${repo.fullName.toLowerCase()}`
                );
                const isBindingThis = bindingRepoName === repo.fullName;
                return (
                  <div
                    key={`${pickerPlatform}-${repo.id || repo.fullName}`}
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
                onClick={() => void fetchRemoteReposPage(remotePage + 1, true, pickerPlatform)}
              >
                加载更多仓库
              </Button>
            </div>
          )}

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

      {/* Modal 5: Gitee PAT / OAuth Connect Modal */}
      <Modal
        open={giteeModalOpen}
        onClose={() => {
          if (!giteeConnecting) setGiteeModalOpen(false);
        }}
        title="连接 Gitee（码云）账号"
        subtitle="支持私人令牌（开箱即用，推荐）或 OAuth 2.0 授权，令牌使用 AES-256-GCM 加密落库"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleConnectGiteePat} className="space-y-4">
          {giteeConnectError && (
            <Alert tone="danger" icon={<AlertTriangle className="h-4 w-4" />}>
              {giteeConnectError}
            </Alert>
          )}

          <div className="space-y-2 rounded-card border border-hairline bg-sidebar p-3.5 text-caption">
            <div className="flex items-center justify-between gap-2">
              <Text as="span" variant="caption" className="font-semibold text-fg">
                获取 Gitee 私人令牌（30 秒完成）
              </Text>
              <a
                href="https://gitee.com/profile/personal_access_tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              >
                <span>打开 Gitee 生成令牌</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <Text variant="micro" tone="secondary" className="leading-relaxed">
              建议勾选权限：<code className="font-mono-code">user_info</code>、
              <code className="font-mono-code">projects</code>、
              <code className="font-mono-code">pull_requests</code>、
              <code className="font-mono-code">hook</code>（用于拉取组织/个人仓库、同步动态并自动创建
              WebHook）。
            </Text>
          </div>

          <Field label="Gitee 私人令牌（Personal Access Token）" required>
            <Input
              type="password"
              autoComplete="off"
              value={giteePatInput}
              onChange={(e) => setGiteePatInput(e.target.value)}
              placeholder="粘贴 Gitee 生成的 32 位私人令牌..."
              className="font-mono-code"
            />
          </Field>

          {giteeOAuthConfigured && (
            <div className="space-y-2 border-t border-hairline pt-3">
              <Text variant="micro" tone="muted">
                或使用当前实例已配置的 Gitee OAuth 应用授权：
              </Text>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => {
                  window.location.href = giteeApi.getOAuthStartUrl();
                }}
              >
                <GiteeMark className="h-3.5 w-3.5" />
                <span>通过 Gitee OAuth 2.0 一键跳转授权</span>
              </Button>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-hairline pt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={giteeConnecting}
              onClick={() => setGiteeModalOpen(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={giteeConnecting}
              disabled={!giteePatInput.trim()}
            >
              验证并连接
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Dialogs */}
      <ConfirmDialog
        open={rotateConfirmOpen}
        onClose={() => setRotateConfirmOpen(false)}
        onConfirm={() => void handleUpdateWebhookConfig({ rotateSecret: true })}
        loading={savingConfig}
        title="确认轮换 Webhook 密钥"
        description="旧密钥将立即失效。已自动托管 Webhook 的 GitHub 与 Gitee 绑定仓库将同步更新新密钥；如您曾在其他仓库手动配置过旧密钥，请一并更新。"
        confirmLabel="确认重置密钥"
        variant="danger"
      />

      <ConfirmDialog
        open={disconnectConfirmOpen}
        onClose={() => setDisconnectConfirmOpen(false)}
        onConfirm={() => void handleDisconnectGitHub()}
        loading={disconnecting}
        title="确认断开 GitHub 授权连接"
        description="断开后将清除已加密保存的 GitHub 授权令牌，后续将无法自动绑定 GitHub 仓库或使用「立即同步」；已安装的仓库 Webhook 仍可继续工作。"
        confirmLabel="确认断开"
        variant="danger"
      />

      <ConfirmDialog
        open={giteeDisconnectConfirmOpen}
        onClose={() => setGiteeDisconnectConfirmOpen(false)}
        onConfirm={() => void handleDisconnectGitee()}
        loading={giteeDisconnecting}
        title="确认断开 Gitee 授权连接"
        description="断开后将清除已加密保存的 Gitee 令牌，后续将无法自动绑定 Gitee 仓库或对其执行「立即同步」；已安装的仓库 WebHook 仍可继续工作。"
        confirmLabel="确认断开"
        variant="danger"
      />

      <ConfirmDialog
        open={Boolean(unbindTarget)}
        onClose={() => setUnbindTarget(null)}
        onConfirm={() => void handleUnbindRepo()}
        loading={unbinding}
        title={`确认解绑 ${unbindTarget?.provider === "GITEE" ? "Gitee" : "GitHub"} 仓库`}
        description={
          unbindTarget
            ? `解绑 ${unbindTarget.repoFullName} 后，Orbit 将尝试自动移除该仓库中托管的 Webhook（已采集的历史 Git 动作及任务归属记录会完整保留）。`
            : undefined
        }
        confirmLabel="确认解绑"
        variant="danger"
      />
    </FadeIn>
  );
}
