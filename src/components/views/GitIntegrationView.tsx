"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  GitCommitHorizontal,
  GitPullRequest,
  Info,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Webhook,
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
  PageHeader,
  SegmentedControl,
  Select,
  Text,
} from "@/design-system";
import { projectsApi } from "@/client/api";
import { cn } from "@/shared/utils";
import {
  GitIntegrationPayload,
  ProjectWorkspaceData,
  ToastItem,
  UserSummary,
} from "@/shared/types/orbit";

const PROVIDER_META: Record<
  "GITHUB" | "GITLAB" | "GITEE",
  { label: string; headerName: string; guideSteps: string[] }
> = {
  GITHUB: {
    label: "GitHub",
    headerName: "X-Hub-Signature-256 (HMAC-SHA256)",
    guideSteps: [
      "进入仓库 Settings → Webhooks → Add webhook",
      "Payload URL 填入上方地址，Content type 选择 application/json",
      "Secret 粘贴上方 Webhook 密钥（系统使用 X-Hub-Signature-256 验签）",
      "触发事件勾选 Push 与 Pull requests 即可生效",
    ],
  },
  GITLAB: {
    label: "GitLab",
    headerName: "X-Gitlab-Token",
    guideSteps: [
      "进入项目 Settings → Webhooks → Add new webhook",
      "URL 填入上方地址，Secret token 粘贴上方 Webhook 密钥",
      "Trigger 勾选 Push events 与 Merge request events",
      "保存后在 GitLab 仓库触发一次真实 Push 或 MR 测试即可验证",
    ],
  },
  GITEE: {
    label: "Gitee",
    headerName: "X-Gitee-Token（支持密码或 HMAC-SHA256 签名密钥）",
    guideSteps: [
      "进入仓库 管理 → WebHooks → 添加 WebHook",
      "URL 填入上方地址，WebHook 密码或签名密钥粘贴上方密钥（两者均支持自动验签）",
      "触发事件勾选 Push 与 Pull Request",
      "提交带任务编号的 Commit 或 PR 即可触发自动关联与状态流转",
    ],
  },
};

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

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

  const [data, setData] = useState<GitIntegrationPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [guideProvider, setGuideProvider] = useState<"GITHUB" | "GITLAB" | "GITEE">("GITHUB");
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);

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
          title: err instanceof Error ? err.message : "加载 Git 联动配置失败",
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

  // Reset cached credentials & form on mount / project switch so previous project's secret never flashes
  useEffect(() => {
    setData(null);
    setFormDirty(false);
    void loadConfig(true);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadConfig]);

  // Background refresh ONLY when refreshSignal actually increments (no duplicate mount fetch)
  useEffect(() => {
    if (refreshSignal !== prevRefreshSignalRef.current) {
      prevRefreshSignalRef.current = refreshSignal;
      if (refreshSignal > 0) {
        void loadConfig(false);
      }
    }
  }, [refreshSignal, loadConfig]);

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

  // Gate rendering to matching project so stale cross-project credentials never appear
  const activeData = data && data.projectKey === workspace.project.key ? data : null;
  const isUnconfigured = activeData?.config.configured === false;

  async function handleSaveConfig(rotateSecret = false) {
    if (!isAdmin || saving) return;
    const wasUnconfigured = isUnconfigured;
    setSaving(true);
    try {
      await projectsApi.updateGitConfig(workspace.project.id, {
        enabled,
        onCommitStatusId: onCommitStatusId || null,
        onPrOpenStatusId: onPrOpenStatusId || null,
        onPrMergeStatusId: onPrMergeStatusId || null,
        rotateSecret,
      });
      setRotateConfirmOpen(false);
      await loadConfig(true);
      onToast({
        title: rotateSecret
          ? wasUnconfigured
            ? "已初始化 Webhook 密钥"
            : "已轮换 Webhook 密钥"
          : "已保存 Git 自动流转规则",
        variant: "success",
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
        title="Git 代码仓联动"
        description={
          <>
            提交 Commit 或发起 PR/MR 时在标题或分支名中携带任务编号（如{" "}
            <span className="font-mono-code font-medium text-fg">{workspace.project.key}-8</span>
            ），系统自动验签、挂载代码链接并按规则推进任务状态。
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

      {/* Top Row: Credentials + Automation Rules */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Webhook Endpoint & Platform Guide */}
        <Card padding="md" className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-label font-semibold text-fg">
              <Webhook className="h-4 w-4 text-fg-muted" />
              项目级 Webhook 接入凭据
            </div>
            <Badge
              tone={activeData?.config.enabled ? "success" : "neutral"}
              shape="pill"
              size="md"
              className="gap-1.5"
            >
              <ShieldCheck className="h-3 w-3" />
              {!activeData
                ? "加载中..."
                : isUnconfigured
                  ? "未初始化"
                  : activeData.config.enabled
                    ? "验签监听中"
                    : "已暂停监听"}
            </Badge>
          </div>

          {isUnconfigured && (
            <Alert tone="info" icon={<Info className="h-4 w-4" />}>
              {isAdmin
                ? "当前项目尚未初始化 Webhook 密钥。保存右侧自动流转规则或点击下方「生成密钥」即可自动初始化项目专属密钥。"
                : "当前项目尚未初始化 Git Webhook 配置，请联系管理员保存规则或生成密钥。"}
            </Alert>
          )}

          <div className="space-y-3">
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
                  Webhook Secret（{PROVIDER_META[guideProvider].headerName}）
                </span>
                {!isAdmin && <span className="text-fg-muted">仅管理员可见完整密钥</span>}
              </div>
              <div className="flex items-center gap-2">
                <code className="font-mono-code flex-1 truncate rounded-control border border-hairline bg-subtle px-3 py-2 text-caption text-fg">
                  {!activeData
                    ? "加载中..."
                    : isUnconfigured
                      ? "尚未初始化密钥（保存规则或生成密钥后显示）"
                      : activeData.config.webhookSecret}
                </code>
                {isAdmin && activeData && (
                  <>
                    {!isUnconfigured && Boolean(activeData.config.webhookSecret) && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void copyText("secret", activeData.config.webhookSecret)}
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
                        isUnconfigured ? void handleSaveConfig(true) : setRotateConfirmOpen(true)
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
          </div>

          {/* Platform Quick Guide Tabs */}
          <div className="rounded-card border border-hairline bg-sidebar p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl
                size="xs"
                value={guideProvider}
                onChange={setGuideProvider}
                options={[
                  { value: "GITHUB", label: PROVIDER_META.GITHUB.label },
                  { value: "GITLAB", label: PROVIDER_META.GITLAB.label },
                  { value: "GITEE", label: PROVIDER_META.GITEE.label },
                ]}
              />
              <Text as="span" variant="micro" tone="muted" className="font-mono-code">
                示例：feat({workspace.project.key}-8): 修复并发锁
              </Text>
            </div>
            <ol className="list-decimal space-y-1 pl-4 text-caption leading-relaxed text-fg-secondary">
              {PROVIDER_META[guideProvider].guideSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>
        </Card>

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
                label="发起合并请求（Open / Reopen PR / MR）"
                hint="仅响应新开/重开/就绪事件；编辑标题仅同步元信息。"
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
                label="代码合并主干（Merge PR / MR）"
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
              {isAdmin ? "修改后立即作用于该项目仓库" : "仅项目管理员可修改规则"}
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

      {/* Recent Project Git Links */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3">
          <Text variant="label" className="font-semibold">
            最近关联的代码提交与 PR/MR ({activeData?.recentLinks.length ?? 0})
          </Text>
          <Text as="span" variant="caption" tone="muted">
            点击任务编号直达详情
          </Text>
        </div>

        {!activeData || activeData.recentLinks.length === 0 ? (
          <div className="p-10 text-center text-caption text-fg-muted">
            {!activeData && loading
              ? "正在加载代码关联动态..."
              : "暂无代码关联记录，在 GitHub / GitLab / Gitee 配置上述 Webhook 即可自动接收提交与合并事件。"}
          </div>
        ) : (
          <div className="divide-y divide-hairline">
            {activeData.recentLinks.map((link) => {
              const pMeta = PROVIDER_META[link.provider] ?? PROVIDER_META.GITHUB;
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
                    <Badge tone="neutral" size="xs">
                      {pMeta.label}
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
                        title="在代码托管平台中打开"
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

      <ConfirmDialog
        open={rotateConfirmOpen}
        onClose={() => setRotateConfirmOpen(false)}
        onConfirm={() => void handleSaveConfig(true)}
        loading={saving}
        title="确认轮换 Webhook 密钥"
        description="旧密钥将立即失效，请同步更新代码仓库中的 Webhook Secret。"
        confirmLabel="确认重置密钥"
        variant="danger"
      />
    </FadeIn>
  );
}
