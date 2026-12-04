"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  GitCommitHorizontal,
  GitPullRequest,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import { Modal, StatusPill } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { ProjectWorkspaceData, ToastItem, UserSummary } from "@/types/orbit";

interface GitIntegrationPayload {
  projectKey: string;
  webhookUrl: string;
  config: {
    enabled: boolean;
    webhookSecret: string;
    secretVisible: boolean;
    onCommitStatusId: string | null;
    onPrOpenStatusId: string | null;
    onPrMergeStatusId: string | null;
  };
  statuses: {
    id: string;
    name: string;
    category: string;
    color: string;
  }[];
  recentLinks: {
    id: string;
    provider: "GITHUB" | "GITLAB" | "GITEE";
    kind: "COMMIT" | "PR" | "BRANCH";
    ref: string;
    title: string;
    url: string;
    state: string;
    author: string;
    task: {
      id: string;
      key: string;
      title: string;
      status: { name: string; color: string };
    };
    createdAt: string;
  }[];
}

const PROVIDER_META: Record<
  "GITHUB" | "GITLAB" | "GITEE",
  { label: string; headerName: string; badgeClass: string; guideSteps: string[] }
> = {
  GITHUB: {
    label: "GitHub",
    headerName: "X-Hub-Signature-256 (HMAC-SHA256)",
    badgeClass:
      "border-slate-500/35 bg-slate-500/12 text-slate-700 dark:text-slate-300",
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
    badgeClass:
      "border-orange-500/35 bg-orange-500/12 text-orange-700 dark:text-orange-300",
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
    badgeClass:
      "border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300",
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
  useEffect(() => {
    formDirtyRef.current = formDirty;
    onToastRef.current = onToast;
  }, [formDirty, onToast]);

  const loadConfig = useCallback(
    async (forceSyncForm = false) => {
      setLoading(true);
      try {
        const res = await apiFetch<GitIntegrationPayload>(
          `/api/projects/${workspace.project.id}/git-config`
        );
        setData(res);
        if (forceSyncForm || !formDirtyRef.current) {
          setEnabled(res.config.enabled);
          setOnCommitStatusId(res.config.onCommitStatusId ?? "");
          setOnPrOpenStatusId(res.config.onPrOpenStatusId ?? "");
          setOnPrMergeStatusId(res.config.onPrMergeStatusId ?? "");
          setFormDirty(false);
        }
      } catch (err) {
        onToastRef.current({
          title: err instanceof Error ? err.message : "加载 Git 联动配置失败",
          variant: "error",
        });
      } finally {
        setLoading(false);
      }
    },
    [workspace.project.id]
  );

  // Reset form on project switch
  useEffect(() => {
    setFormDirty(false);
    void loadConfig(true);
  }, [loadConfig]);

  // Background refresh on SSE without clobbering unsaved form edits
  useEffect(() => {
    if (refreshSignal > 0) {
      void loadConfig(false);
    }
  }, [refreshSignal, loadConfig]);

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      onToast({ title: "复制失败，请手动选中复制", variant: "error" });
    }
  }

  async function handleSaveConfig(rotateSecret = false) {
    if (!isAdmin) return;
    setSaving(true);
    try {
      await apiFetch(`/api/projects/${workspace.project.id}/git-config`, {
        method: "PATCH",
        body: JSON.stringify({
          enabled,
          onCommitStatusId: onCommitStatusId || null,
          onPrOpenStatusId: onPrOpenStatusId || null,
          onPrMergeStatusId: onPrMergeStatusId || null,
          rotateSecret,
        }),
      });
      setRotateConfirmOpen(false);
      await loadConfig(true);
      onToast({
        title: rotateSecret ? "已轮换 Webhook 密钥" : "已保存 Git 自动流转规则",
        variant: "success",
      });
    } catch (err) {
      onToast({ title: err instanceof Error ? err.message : "保存失败", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            Git 代码仓联动
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            提交 Commit 或发起 PR/MR 时在标题或分支名中携带任务编号（如{" "}
            <span className="font-mono-code font-medium text-[var(--text-primary)]">
              {workspace.project.key}-8
            </span>
            ），系统自动验签、挂载代码链接并按规则推进任务状态。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConfig(true)}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          刷新动态
        </button>
      </div>

      {/* Top Row: Credentials + Automation Rules */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Webhook Endpoint & Platform Guide */}
        <section className="orbit-card space-y-4 rounded-xl p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
              <Webhook className="h-4 w-4 text-[var(--text-muted)]" />
              项目级 Webhook 接入凭据
            </div>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                data?.config.enabled
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                  : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              )}
            >
              <ShieldCheck className="h-3 w-3" />
              {data?.config.enabled ? "验签监听中" : "已暂停监听"}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                Webhook Payload URL
              </label>
              <div className="flex items-center gap-2">
                <code className="font-mono-code flex-1 truncate rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]">
                  {data?.webhookUrl ?? "加载中..."}
                </code>
                <button
                  type="button"
                  onClick={() => data && void copyText("url", data.webhookUrl)}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-xs hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  {copiedField === "url" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  复制
                </button>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--text-secondary)]">
                  Webhook Secret（{PROVIDER_META[guideProvider].headerName}）
                </span>
                {!isAdmin && <span className="text-[var(--text-muted)]">仅管理员可见完整密钥</span>}
              </div>
              <div className="flex items-center gap-2">
                <code className="font-mono-code flex-1 truncate rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]">
                  {data?.config.webhookSecret ?? "••••••••••••••••••••••••"}
                </code>
                {isAdmin && data && (
                  <>
                    <button
                      type="button"
                      onClick={() => void copyText("secret", data.config.webhookSecret)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-xs hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      {copiedField === "secret" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotateConfirmOpen(true)}
                      disabled={saving}
                      title="轮换密钥"
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-amber-600 shadow-xs hover:border-amber-500/40 disabled:opacity-50 dark:text-amber-400"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      重置
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Platform Quick Guide Tabs */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                {(["GITHUB", "GITLAB", "GITEE"] as const).map((p) => (
                  <button
                    type="button"
                    key={p}
                    onClick={() => setGuideProvider(p)}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-medium transition-all",
                      guideProvider === p
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    )}
                  >
                    {PROVIDER_META[p].label}
                  </button>
                ))}
              </div>
              <span className="font-mono-code text-[10.5px] text-[var(--text-muted)]">
                示例：feat({workspace.project.key}-8): 修复并发锁
              </span>
            </div>
            <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-secondary)]">
              {PROVIDER_META[guideProvider].guideSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>
        </section>

        {/* Status Transition Rules */}
        <section className="orbit-card flex flex-col justify-between space-y-4 rounded-xl p-5 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <span>自动状态流转规则</span>
                {formDirty && (
                  <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                    未保存
                  </span>
                )}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={enabled}
                  onChange={(e) => {
                    setEnabled(e.target.checked);
                    setFormDirty(true);
                  }}
                  className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                />
                <span>启用联动</span>
              </label>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                  收到代码提交（Push Commit）
                </label>
                <select
                  disabled={!isAdmin}
                  value={onCommitStatusId}
                  onChange={(e) => {
                    setOnCommitStatusId(e.target.value);
                    setFormDirty(true);
                  }}
                  className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs disabled:opacity-60"
                >
                  <option value="">仅关联提交，不修改状态</option>
                  {workspace.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      推进至「{s.name}」
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
                  仅推进「待规划/待开始」任务，绝不倒退评审中或已完成任务。
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                  发起合并请求（Open / Reopen PR / MR）
                </label>
                <select
                  disabled={!isAdmin}
                  value={onPrOpenStatusId}
                  onChange={(e) => {
                    setOnPrOpenStatusId(e.target.value);
                    setFormDirty(true);
                  }}
                  className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs disabled:opacity-60"
                >
                  <option value="">仅关联 PR，不修改状态</option>
                  {workspace.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      流转至「{s.name}」
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
                  仅响应新开/重开/就绪事件；编辑标题仅同步元信息。
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                  代码合并主干（Merge PR / MR）
                </label>
                <select
                  disabled={!isAdmin}
                  value={onPrMergeStatusId}
                  onChange={(e) => {
                    setOnPrMergeStatusId(e.target.value);
                    setFormDirty(true);
                  }}
                  className="orbit-input h-9 w-full rounded-lg px-2.5 text-xs disabled:opacity-60"
                >
                  <option value="">仅更新 PR 为已合并，不修改状态</option>
                  {workspace.statuses.map((s) => (
                    <option key={s.id} value={s.id}>
                      流转至「{s.name}」（全子任务完成自动闭环父任务）
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10.5px] text-[var(--text-muted)]">
                  已标记「已完成」的任务不会因后续补充合并而被回退。
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-3.5">
            <span className="text-[11px] text-[var(--text-muted)]">
              {isAdmin ? "修改后立即作用于该项目仓库" : "仅项目管理员可修改规则"}
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => void handleSaveConfig(false)}
                disabled={saving}
                className="orbit-btn-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "保存中..." : "保存规则"}
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Recent Project Git Links */}
      <section className="orbit-card overflow-hidden rounded-xl">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3">
          <div className="text-[13px] font-semibold text-[var(--text-primary)]">
            最近关联的代码提交与 PR/MR ({data?.recentLinks.length ?? 0})
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">点击任务编号直达详情</span>
        </div>

        {!data || data.recentLinks.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)]">
            暂无代码关联记录，在 GitHub / GitLab / Gitee 配置上述 Webhook 即可自动接收提交与合并事件。
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {data.recentLinks.map((link) => {
              const pMeta = PROVIDER_META[link.provider] ?? PROVIDER_META.GITHUB;
              const stateTone =
                link.state === "MERGED"
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                  : link.state === "OPEN"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]";

              return (
                <div
                  key={link.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs transition-colors hover:bg-[var(--bg-subtle)]/70"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {link.kind === "PR" ? (
                      <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    ) : (
                      <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <span className="shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                      {pMeta.label}
                    </span>
                    <span className="font-mono-code shrink-0 text-[11px] font-semibold text-[var(--text-primary)]">
                      {link.ref}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded px-1.5 py-0.5 font-mono-code text-[10px] font-medium",
                        stateTone
                      )}
                    >
                      {link.state}
                    </span>
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {link.title}
                    </span>
                    {isSafeHttpUrl(link.url) && (
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="在代码托管平台中打开"
                        className="shrink-0 text-[var(--text-muted)] hover:text-[var(--accent)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-[11px] text-[var(--text-muted)]">{link.author}</span>
                    <button
                      type="button"
                      onClick={() => onSelectTask(link.task.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono-code text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent-border)]"
                    >
                      {link.task.key}
                    </button>
                    <StatusPill name={link.task.status.name} color={link.task.status.color} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={rotateConfirmOpen}
        onClose={() => setRotateConfirmOpen(false)}
        title="确认轮换 Webhook 密钥"
        subtitle="旧密钥将立即失效，请同步更新代码仓库中的 Webhook Secret。"
        maxWidth="max-w-md"
      >
        <div className="flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={() => setRotateConfirmOpen(false)}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveConfig(true)}
            className="rounded-lg bg-amber-600 px-3.5 py-1.5 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
          >
            确认重置密钥
          </button>
        </div>
      </Modal>
    </div>
  );
}
