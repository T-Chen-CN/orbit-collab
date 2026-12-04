import crypto from "crypto";
import { assertProjectAccess, assertScope } from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import type {
  GitHubRepoSyncResult,
  GitIntegrationPayload,
  ProjectGitHubRepoItem,
  ProjectGitHubWebhookStatus,
} from "@/shared/types/orbit";
import { emitRealtime } from "./activity.service";
import {
  assertHumanAdminForGitHub,
  deleteGitHubRepoWebhook,
  fetchGitHubRepoMetadata,
  fetchGitHubRepoRecentActivity,
  getActiveGitHubTokenOrThrow,
  getGitHubConnectionStatus,
  isPublicWebhookOrigin,
  upsertGitHubRepoWebhook,
} from "./github-oauth.service";

export type GitProvider = "GITHUB";
export type GitEventAction = "COMMIT" | "PR_OPEN" | "PR_MERGE" | "PR_CLOSE" | "PR_SYNC";

export interface NormalizedGitEvent {
  provider: GitProvider;
  repoFullName: string;
  kind: "COMMIT" | "PR";
  eventAction: GitEventAction;
  ref: string;
  title: string;
  url: string;
  state: string;
  author: string;
  textToScan: string;
}

const MAX_COMMITS_PER_WEBHOOK = 50;

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * Extracts unique uppercase task keys matching a project prefix (e.g., CORE-8, #CORE-12, [core-15]).
 */
export function extractTaskKeys(text: string, projectKey: string): string[] {
  if (!text || !projectKey) return [];
  const escaped = projectKey.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(?<![A-Z0-9])(${escaped}-\\d+)(?!\\d)`, "gi");
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    found.add(m[1].toUpperCase());
  }
  return Array.from(found);
}

export function computeGitHubSignature(rawBody: string, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return `sha256=${digest}`;
}

export function verifyGitWebhookSignature(
  headers: Headers,
  rawBody: string,
  secret: string
): boolean {
  if (!secret) return false;

  const generic = headers.get("x-orbit-webhook-secret");
  if (generic && safeEqualString(generic, secret)) return true;

  const sig = headers.get("x-hub-signature-256") ?? "";
  if (!sig.startsWith("sha256=")) return false;
  return safeEqualString(sig, computeGitHubSignature(rawBody, secret));
}

function extractRepoFullName(body: Record<string, unknown>): string {
  const repoObj =
    body.repository && typeof body.repository === "object"
      ? (body.repository as Record<string, unknown>)
      : undefined;
  const fullName = typeof repoObj?.full_name === "string" ? repoObj.full_name.trim() : "";
  return fullName.slice(0, 150);
}

/**
 * Normalizes GitHub push & pull_request webhook payloads into a uniform list of Git events.
 * Only genuine open/reopen/ready_for_review actions map to PR_OPEN; metadata edits/labels/drafts
 * map to PR_SYNC so they never regress workflow status.
 */
export function parseGitWebhookEvents(
  headers: Headers,
  body: Record<string, unknown>
): NormalizedGitEvent[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }

  const ghEvent = (headers.get("x-github-event") ?? "").toLowerCase();
  if (ghEvent === "ping") {
    return [];
  }

  const repoFullName = extractRepoFullName(body);
  const events: NormalizedGitEvent[] = [];

  // 1. GitHub Push / Commit events
  const isPush = ghEvent === "push" || (!ghEvent && Array.isArray(body.commits));
  if (isPush && Array.isArray(body.commits)) {
    const branchRef = typeof body.ref === "string" ? body.ref.replace(/^refs\/heads\//, "") : "";
    const boundedCommits = body.commits.slice(0, MAX_COMMITS_PER_WEBHOOK);
    for (const item of boundedCommits) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const raw = item as Record<string, unknown>;
      const sha = String(raw.id ?? raw.sha ?? "").slice(0, 7) || "commit";
      const message = String(raw.message ?? "").trim();
      const firstLine = message.split("\n")[0] || sha;
      const authorObj =
        raw.author && typeof raw.author === "object"
          ? (raw.author as Record<string, unknown>)
          : undefined;
      const author = String(
        authorObj?.username ?? authorObj?.name ?? "Developer"
      ).slice(0, 100);
      events.push({
        provider: "GITHUB",
        repoFullName,
        kind: "COMMIT",
        eventAction: "COMMIT",
        ref: sha,
        title: firstLine.slice(0, 180),
        url: sanitizeHttpUrl(raw.url),
        state: "PUSHED",
        author,
        textToScan: `${branchRef} ${message}`,
      });
    }
    return events;
  }

  // 2. GitHub Pull Request events
  if (
    ghEvent === "pull_request" ||
    (!ghEvent && body.pull_request && typeof body.pull_request === "object")
  ) {
    const pr = (body.pull_request ?? {}) as Record<string, unknown>;
    const action = String(body.action ?? "").toLowerCase();
    const merged = Boolean(pr.merged);
    const isDraft = Boolean(pr.draft);
    const prRawState = String(pr.state ?? "open").toUpperCase();
    const num = pr.number ? `PR #${pr.number}` : "PR";
    const title = String(pr.title ?? num);
    const prBody = String(pr.body ?? "");
    const headRef = String(
      pr.head && typeof pr.head === "object"
        ? (pr.head as Record<string, unknown>).ref ?? ""
        : ""
    );
    const userObj =
      pr.user && typeof pr.user === "object" ? (pr.user as Record<string, unknown>) : undefined;

    let eventAction: GitEventAction = "PR_SYNC";
    let state = merged ? "MERGED" : prRawState === "CLOSED" ? "CLOSED" : isDraft ? "DRAFT" : "OPEN";

    if (action === "closed" && merged) {
      eventAction = "PR_MERGE";
      state = "MERGED";
    } else if (action === "closed") {
      eventAction = "PR_CLOSE";
      state = "CLOSED";
    } else if (
      (action === "opened" && !isDraft) ||
      action === "reopened" ||
      action === "ready_for_review"
    ) {
      eventAction = "PR_OPEN";
      state = "OPEN";
    }

    events.push({
      provider: "GITHUB",
      repoFullName,
      kind: "PR",
      eventAction,
      ref: num,
      title: title.slice(0, 180),
      url: sanitizeHttpUrl(pr.html_url),
      state,
      author: String(userObj?.login ?? userObj?.name ?? "Developer").slice(0, 100),
      textToScan: `${headRef} ${title} ${prBody}`,
    });
  }

  return events;
}

function formatBoundRepo(r: {
  id: string;
  projectId: string;
  githubRepoId: number;
  repoOwner: string;
  repoName: string;
  repoFullName: string;
  repoUrl: string;
  isPrivate: boolean;
  defaultBranch: string;
  remoteWebhookId: number | null;
  webhookStatus: string;
  webhookError: string;
  lastSyncedAt: Date | null;
  createdAt: Date;
}): ProjectGitHubRepoItem {
  return {
    id: r.id,
    projectId: r.projectId,
    githubRepoId: r.githubRepoId,
    repoOwner: r.repoOwner,
    repoName: r.repoName,
    repoFullName: r.repoFullName,
    repoUrl: r.repoUrl,
    isPrivate: r.isPrivate,
    defaultBranch: r.defaultBranch,
    remoteWebhookId: r.remoteWebhookId,
    webhookStatus: r.webhookStatus as ProjectGitHubWebhookStatus,
    webhookError: r.webhookError,
    lastSyncedAt: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

async function ensureProjectGitConfigForWrite(projectId: string) {
  const existing = await prisma.gitWebhookConfig.findUnique({ where: { projectId } });
  if (existing) return existing;

  const statuses = await prisma.workflowStatus.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
  });
  const inProg = statuses.find((s) => s.category === "IN_PROGRESS")?.id ?? null;
  const reviews = statuses.filter((s) => s.category === "REVIEW");
  const prOpen = reviews[0]?.id ?? inProg;
  const prMerge = reviews[1]?.id ?? statuses.find((s) => s.category === "DONE")?.id ?? null;

  return prisma.gitWebhookConfig.upsert({
    where: { projectId },
    update: {},
    create: {
      projectId,
      enabled: true,
      webhookSecret: `orb_wh_${crypto.randomBytes(16).toString("hex")}`,
      onCommitStatusId: inProg,
      onPrOpenStatusId: prOpen,
      onPrMergeStatusId: prMerge,
    },
  });
}

function normalizeOptionalStatusId(val: string | null | undefined): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const trimmed = val.trim();
  return trimmed ? trimmed : null;
}

/**
 * Pure read-only view of a project's GitHub integration state, bound repos, webhook rules, and recent links.
 * Never mutates the database on GET. Masks `webhookSecret` unless caller is Web-UI HUMAN ADMIN (Policy 1A).
 */
export async function getProjectGitIntegration(
  actor: ActorContext,
  projectId: string,
  origin: string
): Promise<GitIntegrationPayload> {
  assertScope(actor, "read", "查看 GitHub 联动配置");
  assertProjectAccess(actor, projectId);

  const [project, github] = await Promise.all([
    prisma.project.findFirst({
      where: {
        id: projectId,
        ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
      },
      include: {
        statuses: { orderBy: { position: "asc" } },
        gitConfig: true,
        githubRepos: { orderBy: { createdAt: "asc" } },
      },
    }),
    getGitHubConnectionStatus(),
  ]);

  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");

  const config = project.gitConfig;
  const recentLinks = await prisma.gitLink.findMany({
    where: { task: { projectId: project.id } },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      task: {
        select: {
          id: true,
          key: true,
          title: true,
          status: { select: { name: true, color: true } },
        },
      },
    },
  });

  const canSeeSecret = actor.role === "ADMIN" && actor.actorType === "HUMAN";
  return {
    projectKey: project.key,
    webhookUrl: `${origin}/api/webhooks/git/${project.key}`,
    isPublicWebhookOrigin: isPublicWebhookOrigin(origin),
    github,
    boundRepos: project.githubRepos.map(formatBoundRepo),
    config: config
      ? {
          enabled: config.enabled,
          configured: true,
          webhookSecret: canSeeSecret ? config.webhookSecret : "••••••••••••••••••••••••",
          secretVisible: canSeeSecret,
          onCommitStatusId: config.onCommitStatusId,
          onPrOpenStatusId: config.onPrOpenStatusId,
          onPrMergeStatusId: config.onPrMergeStatusId,
        }
      : {
          enabled: false,
          configured: false,
          webhookSecret: canSeeSecret ? "" : "••••••••••••••••••••••••",
          secretVisible: canSeeSecret,
          onCommitStatusId: null,
          onPrOpenStatusId: null,
          onPrMergeStatusId: null,
        },
    statuses: project.statuses.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      color: s.color,
    })),
    recentLinks: recentLinks.map((l) => ({
      id: l.id,
      provider: "GITHUB" as const,
      repoFullName: l.repoFullName,
      kind: l.kind as "COMMIT" | "PR" | "BRANCH",
      ref: l.ref,
      title: l.title,
      url: l.url,
      state: l.state,
      author: l.author,
      task: l.task,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}

/**
 * Policy 1A:
 * - Admin (Web UI or MCP) can toggle `enabled` and configure status automation rules.
 * - Rotating or reading plaintext `webhookSecret` remains strictly Web-UI HUMAN ADMIN only.
 * - Rotating the secret automatically syncs it to any bound GitHub repository webhooks.
 */
export async function updateProjectGitConfig(
  actor: ActorContext,
  projectId: string,
  input: {
    enabled?: boolean;
    onCommitStatusId?: string | null;
    onPrOpenStatusId?: string | null;
    onPrMergeStatusId?: string | null;
    rotateSecret?: boolean;
  },
  origin?: string
) {
  assertScope(actor, "admin", "修改 GitHub 代码联动配置");
  assertProjectAccess(actor, projectId);

  const isHumanAdmin = actor.role === "ADMIN" && actor.actorType === "HUMAN";
  if (input.rotateSecret && !isHumanAdmin) {
    throw new PermissionError(
      "轮换 GitHub Webhook 明文密钥仅支持管理员在网页端人工操作。",
      403,
      "HUMAN_ONLY_OPERATION"
    );
  }

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true, key: true },
  });
  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");

  const existing = await ensureProjectGitConfigForWrite(projectId);
  const statuses = await prisma.workflowStatus.findMany({
    where: { projectId },
    select: { id: true },
  });
  const validIds = new Set(statuses.map((s) => s.id));

  const onCommitStatusId = normalizeOptionalStatusId(input.onCommitStatusId);
  const onPrOpenStatusId = normalizeOptionalStatusId(input.onPrOpenStatusId);
  const onPrMergeStatusId = normalizeOptionalStatusId(input.onPrMergeStatusId);

  for (const sid of [onCommitStatusId, onPrOpenStatusId, onPrMergeStatusId]) {
    if (sid && !validIds.has(sid)) {
      throw new AppError("目标状态列不属于当前项目。", 400, "INVALID_STATUS");
    }
  }

  const updated = await prisma.gitWebhookConfig.update({
    where: { id: existing.id },
    data: {
      enabled: input.enabled ?? existing.enabled,
      onCommitStatusId:
        onCommitStatusId !== undefined ? onCommitStatusId : existing.onCommitStatusId,
      onPrOpenStatusId:
        onPrOpenStatusId !== undefined ? onPrOpenStatusId : existing.onPrOpenStatusId,
      onPrMergeStatusId:
        onPrMergeStatusId !== undefined ? onPrMergeStatusId : existing.onPrMergeStatusId,
      webhookSecret: input.rotateSecret
        ? `orb_wh_${crypto.randomBytes(16).toString("hex")}`
        : existing.webhookSecret,
    },
  });

  // When rotating secret, automatically push the new secret to bound GitHub repository webhooks
  const webhookSyncResults: { repoFullName: string; synced: boolean; error?: string }[] = [];
  if (input.rotateSecret && origin && isPublicWebhookOrigin(origin)) {
    const boundRepos = await prisma.projectGitHubRepo.findMany({
      where: { projectId: project.id, remoteWebhookId: { not: null } },
    });
    if (boundRepos.length > 0) {
      let token: string | null = null;
      try {
        const active = await getActiveGitHubTokenOrThrow();
        token = active.token;
      } catch {
        token = null;
      }
      if (token) {
        const webhookUrl = `${origin}/api/webhooks/git/${project.key}`;
        for (const repo of boundRepos) {
          try {
            const { hookId } = await upsertGitHubRepoWebhook(
              token,
              repo.repoFullName,
              webhookUrl,
              updated.webhookSecret,
              repo.remoteWebhookId
            );
            await prisma.projectGitHubRepo.update({
              where: { id: repo.id },
              data: {
                remoteWebhookId: hookId,
                webhookStatus: "ACTIVE",
                webhookError: "",
              },
            });
            webhookSyncResults.push({ repoFullName: repo.repoFullName, synced: true });
          } catch (err) {
            const message = err instanceof Error ? err.message : "远端 Webhook 密钥同步失败";
            await prisma.projectGitHubRepo.update({
              where: { id: repo.id },
              data: {
                webhookStatus: "FAILED",
                webhookError: message.slice(0, 300),
              },
            });
            webhookSyncResults.push({
              repoFullName: repo.repoFullName,
              synced: false,
              error: message,
            });
          }
        }
      }
    }
  }

  return {
    id: updated.id,
    projectId: updated.projectId,
    enabled: updated.enabled,
    configured: true,
    webhookSecret: isHumanAdmin ? updated.webhookSecret : "••••••••••••••••••••••••",
    secretVisible: isHumanAdmin,
    onCommitStatusId: updated.onCommitStatusId,
    onPrOpenStatusId: updated.onPrOpenStatusId,
    onPrMergeStatusId: updated.onPrMergeStatusId,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    webhookSyncResults,
  };
}

/**
 * Binds a GitHub repository to an Orbit project and automatically installs the GitHub Webhook
 * when Orbit is hosted on a publicly reachable origin.
 */
export async function bindProjectGitHubRepo(
  actor: ActorContext,
  projectId: string,
  repoFullName: string,
  origin: string
): Promise<{ repo: ProjectGitHubRepoItem; webhookInstalled: boolean }> {
  assertHumanAdminForGitHub(actor, "绑定 GitHub 仓库");
  assertProjectAccess(actor, projectId);

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true, key: true, name: true },
  });
  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");

  const { token } = await getActiveGitHubTokenOrThrow();
  const meta = await fetchGitHubRepoMetadata(token, repoFullName);
  const config = await ensureProjectGitConfigForWrite(project.id);

  const existingBinding = await prisma.projectGitHubRepo.findUnique({
    where: {
      projectId_repoFullName: {
        projectId: project.id,
        repoFullName: meta.fullName,
      },
    },
  });

  let remoteWebhookId: number | null = existingBinding?.remoteWebhookId ?? null;
  let webhookStatus: ProjectGitHubWebhookStatus = "LOCAL_ONLY";
  let webhookError = "";
  let webhookInstalled = false;

  if (isPublicWebhookOrigin(origin)) {
    const webhookUrl = `${origin}/api/webhooks/git/${project.key}`;
    try {
      const { hookId } = await upsertGitHubRepoWebhook(
        token,
        meta.fullName,
        webhookUrl,
        config.webhookSecret,
        existingBinding?.remoteWebhookId
      );
      remoteWebhookId = hookId;
      webhookStatus = "ACTIVE";
      webhookError = "";
      webhookInstalled = true;
    } catch (err) {
      webhookStatus = "FAILED";
      webhookError = (
        err instanceof Error
          ? err.message
          : "自动安装 Webhook 失败，请确认当前 GitHub 账号具备仓库 Admin 权限。"
      ).slice(0, 300);
    }
  } else {
    webhookStatus = "LOCAL_ONLY";
    webhookError =
      "当前实例位于本地或内网地址，GitHub 无法回调 Webhook；可直接点击「立即同步」拉取提交与 PR。";
  }

  const saved = await prisma.projectGitHubRepo.upsert({
    where: {
      projectId_repoFullName: {
        projectId: project.id,
        repoFullName: meta.fullName,
      },
    },
    update: {
      githubRepoId: meta.id,
      repoOwner: meta.owner,
      repoName: meta.name,
      repoUrl: meta.htmlUrl,
      isPrivate: meta.isPrivate,
      defaultBranch: meta.defaultBranch,
      remoteWebhookId,
      webhookStatus,
      webhookError,
    },
    create: {
      projectId: project.id,
      githubRepoId: meta.id,
      repoOwner: meta.owner,
      repoName: meta.name,
      repoFullName: meta.fullName,
      repoUrl: meta.htmlUrl,
      isPrivate: meta.isPrivate,
      defaultBranch: meta.defaultBranch,
      remoteWebhookId,
      webhookStatus,
      webhookError,
    },
  });

  const summary = `${actor.name} 将 GitHub 仓库 ${meta.fullName} 绑定至项目 ${project.key}${
    webhookInstalled ? "（已自动安装 Webhook）" : ""
  }`;
  await prisma.activityLog.create({
    data: {
      projectId: project.id,
      actorUserId: actor.userId,
      actorType: "HUMAN",
      action: "GITHUB_REPO_BOUND",
      summary,
    },
  });

  emitRealtime(actor, {
    projectId: project.id,
    summary,
    realtimeType: "PROJECT_UPDATED",
  });

  return {
    repo: formatBoundRepo(saved),
    webhookInstalled,
  };
}

/**
 * Unbinds a GitHub repository from an Orbit project and best-effort removes the managed GitHub webhook.
 */
export async function unbindProjectGitHubRepo(
  actor: ActorContext,
  projectId: string,
  repoId: string
): Promise<{ unbound: boolean; remoteWebhookRemoved: boolean; warning?: string }> {
  assertHumanAdminForGitHub(actor, "解绑 GitHub 仓库");
  assertProjectAccess(actor, projectId);

  const binding = await prisma.projectGitHubRepo.findFirst({
    where: { id: repoId, projectId },
    include: { project: { select: { id: true, key: true } } },
  });
  if (!binding) {
    throw new AppError("未找到该项目下的仓库绑定记录。", 404, "REPO_BINDING_NOT_FOUND");
  }

  let remoteWebhookRemoved = false;
  let warning: string | undefined;

  if (binding.remoteWebhookId) {
    try {
      const { token } = await getActiveGitHubTokenOrThrow();
      await deleteGitHubRepoWebhook(token, binding.repoFullName, binding.remoteWebhookId);
      remoteWebhookRemoved = true;
    } catch (err) {
      warning =
        err instanceof Error
          ? `本地已解绑，但清理远端 GitHub Webhook 未成功：${err.message}`
          : "本地已解绑，但未能自动清理远端 GitHub Webhook。";
    }
  }

  await prisma.projectGitHubRepo.delete({ where: { id: binding.id } });

  const summary = `${actor.name} 解绑了项目 ${binding.project.key} 的 GitHub 仓库 ${binding.repoFullName}`;
  await prisma.activityLog.create({
    data: {
      projectId: binding.projectId,
      actorUserId: actor.userId,
      actorType: "HUMAN",
      action: "GITHUB_REPO_UNBOUND",
      summary,
    },
  });

  emitRealtime(actor, {
    projectId: binding.projectId,
    summary,
    realtimeType: "PROJECT_UPDATED",
  });

  return {
    unbound: true,
    remoteWebhookRemoved,
    warning,
  };
}

/**
 * Retries or repairs GitHub Webhook installation on a bound repository.
 */
export async function repairProjectGitHubRepoWebhook(
  actor: ActorContext,
  projectId: string,
  repoId: string,
  origin: string
): Promise<{ repo: ProjectGitHubRepoItem }> {
  assertHumanAdminForGitHub(actor, "安装或修复 GitHub Webhook");
  assertProjectAccess(actor, projectId);

  if (!isPublicWebhookOrigin(origin)) {
    throw new AppError(
      "当前实例运行在本地或内网地址，GitHub 无法回调 Webhook。请部署至公网 HTTPS 域名后再安装，或直接使用「立即同步」。",
      400,
      "NON_PUBLIC_WEBHOOK_ORIGIN"
    );
  }

  const binding = await prisma.projectGitHubRepo.findFirst({
    where: { id: repoId, projectId },
    include: { project: { select: { id: true, key: true } } },
  });
  if (!binding) {
    throw new AppError("未找到该项目下的仓库绑定记录。", 404, "REPO_BINDING_NOT_FOUND");
  }

  const { token } = await getActiveGitHubTokenOrThrow();
  const config = await ensureProjectGitConfigForWrite(projectId);
  const webhookUrl = `${origin}/api/webhooks/git/${binding.project.key}`;

  try {
    const { hookId } = await upsertGitHubRepoWebhook(
      token,
      binding.repoFullName,
      webhookUrl,
      config.webhookSecret,
      binding.remoteWebhookId
    );
    const updated = await prisma.projectGitHubRepo.update({
      where: { id: binding.id },
      data: {
        remoteWebhookId: hookId,
        webhookStatus: "ACTIVE",
        webhookError: "",
      },
    });
    return { repo: formatBoundRepo(updated) };
  } catch (err) {
    const message = err instanceof Error ? err.message : "安装 GitHub Webhook 失败";
    await prisma.projectGitHubRepo.update({
      where: { id: binding.id },
      data: {
        webhookStatus: "FAILED",
        webhookError: message.slice(0, 300),
      },
    });
    throw err;
  }
}

interface ApplyEventsParams {
  project: {
    id: string;
    key: string;
    statuses: { id: string; name: string; category: string }[];
  };
  config: {
    enabled: boolean;
    onCommitStatusId: string | null;
    onPrOpenStatusId: string | null;
    onPrMergeStatusId: string | null;
  };
  events: NormalizedGitEvent[];
  mode: "webhook" | "sync";
  actorForRealtime: ActorContext;
  activitySourceLabel: string;
  actorUserIdForLog: string | null;
  actorTypeForLog: "HUMAN" | "AGENT";
}

async function applyNormalizedGitEventsToProject(params: ApplyEventsParams) {
  const {
    project,
    config,
    events,
    mode,
    actorForRealtime,
    activitySourceLabel,
    actorUserIdForLog,
    actorTypeForLog,
  } = params;

  const statusMap = new Map(project.statuses.map((s) => [s.id, s]));
  const matchedKeys = new Set<string>();
  const transitions: { taskKey: string; fromStatus: string; toStatus: string }[] = [];
  let linkedCount = 0;
  let newLinksCount = 0;
  const realtimeSummaries: { taskId: string; summary: string }[] = [];

  const eventKeyLists = events.map((ev) => ({
    ev,
    keys: extractTaskKeys(ev.textToScan, project.key),
  }));
  const allKeys = Array.from(new Set(eventKeyLists.flatMap((x) => x.keys)));

  if (allKeys.length === 0) {
    return {
      matchedKeys: [] as string[],
      linkedCount: 0,
      newLinksCount: 0,
      transitions,
    };
  }

  await prisma.$transaction(async (tx) => {
    const initialTasks = await tx.task.findMany({
      where: { projectId: project.id, key: { in: allKeys } },
      include: { status: true },
    });
    const taskByKey = new Map(initialTasks.map((t) => [t.key, t]));

    // Preload existing GitLinks for matched tasks to keep active sync idempotent
    const existingLinksByKey = new Map<string, { state: string; title: string; url: string }>();
    if (initialTasks.length > 0) {
      const existingLinks = await tx.gitLink.findMany({
        where: { taskId: { in: initialTasks.map((t) => t.id) } },
        select: {
          taskId: true,
          provider: true,
          repoFullName: true,
          kind: true,
          ref: true,
          state: true,
          title: true,
          url: true,
        },
      });
      for (const l of existingLinks) {
        existingLinksByKey.set(
          `${l.taskId}|${l.provider}|${l.repoFullName}|${l.kind}|${l.ref}`,
          { state: l.state, title: l.title, url: l.url }
        );
      }
    }

    for (const { ev, keys } of eventKeyLists) {
      if (keys.length === 0) continue;

      for (const key of keys) {
        const task = taskByKey.get(key);
        if (!task) continue;

        matchedKeys.add(task.key);
        const linkLookupKey = `${task.id}|${ev.provider}|${ev.repoFullName}|${ev.kind}|${ev.ref}`;
        const prevLink = existingLinksByKey.get(linkLookupKey);
        const linkChanged =
          !prevLink ||
          prevLink.state !== ev.state ||
          prevLink.title !== ev.title ||
          prevLink.url !== ev.url;

        await tx.gitLink.upsert({
          where: {
            taskId_provider_repoFullName_kind_ref: {
              taskId: task.id,
              provider: ev.provider,
              repoFullName: ev.repoFullName,
              kind: ev.kind,
              ref: ev.ref,
            },
          },
          update: {
            title: ev.title,
            url: ev.url,
            state: ev.state,
            author: ev.author,
          },
          create: {
            taskId: task.id,
            provider: ev.provider,
            repoFullName: ev.repoFullName,
            kind: ev.kind,
            ref: ev.ref,
            title: ev.title,
            url: ev.url,
            state: ev.state,
            author: ev.author,
          },
        });
        existingLinksByKey.set(linkLookupKey, {
          state: ev.state,
          title: ev.title,
          url: ev.url,
        });
        linkedCount += 1;
        if (!prevLink) {
          newLinksCount += 1;
        }

        let targetStatusId: string | null = null;
        if (config.enabled) {
          if (ev.eventAction === "COMMIT" && config.onCommitStatusId) {
            if (task.status.category === "BACKLOG" || task.status.category === "TODO") {
              targetStatusId = config.onCommitStatusId;
            }
          } else if (ev.eventAction === "PR_OPEN" && config.onPrOpenStatusId) {
            if (task.status.category !== "DONE") {
              targetStatusId = config.onPrOpenStatusId;
            }
          } else if (ev.eventAction === "PR_MERGE" && config.onPrMergeStatusId) {
            if (task.status.category !== "DONE") {
              targetStatusId = config.onPrMergeStatusId;
            }
          }
        }

        let transitionNote = "";
        let transitioned = false;
        if (targetStatusId && targetStatusId !== task.statusId && statusMap.has(targetStatusId)) {
          const targetStatus = statusMap.get(targetStatusId)!;
          await tx.task.update({
            where: { id: task.id },
            data: { statusId: targetStatusId },
          });
          transitions.push({
            taskKey: task.key,
            fromStatus: task.status.name,
            toStatus: targetStatus.name,
          });
          transitionNote = `，状态自动流转「${task.status.name} → ${targetStatus.name}」`;
          transitioned = true;

          // Keep in-memory cache current for subsequent commits/PRs in the same batch
          task.statusId = targetStatusId;
          task.status = {
            ...task.status,
            id: targetStatus.id,
            name: targetStatus.name,
            category: targetStatus.category,
          };

          // Auto-complete parent task if all subtasks are now DONE
          if (task.parentId && targetStatus.category === "DONE") {
            const siblings = await tx.task.findMany({
              where: { parentId: task.parentId },
              include: { status: { select: { category: true } } },
            });
            const doneStatus = project.statuses.find((s) => s.category === "DONE");
            if (
              doneStatus &&
              siblings.length > 0 &&
              siblings.every((s) => s.status.category === "DONE")
            ) {
              await tx.task.update({
                where: { id: task.parentId },
                data: { statusId: doneStatus.id },
              });
            }
          }
        }

        // In active sync mode, skip duplicate activity log entries when nothing changed
        if (mode === "webhook" || linkChanged || transitioned) {
          const repoTag = ev.repoFullName ? `${ev.repoFullName} ` : "";
          const kindLabel = ev.kind === "COMMIT" ? `Commit ${ev.ref}` : `${ev.ref} (${ev.state})`;
          const summary = `${task.key} 收到 GitHub ${repoTag}${kindLabel}「${ev.title}」${transitionNote}`;

          await tx.activityLog.create({
            data: {
              projectId: project.id,
              taskId: task.id,
              actorUserId: actorUserIdForLog,
              actorType: actorTypeForLog,
              mcpTokenName: activitySourceLabel,
              action: mode === "sync" ? "GITHUB_SYNC" : "GIT_WEBHOOK",
              summary,
            },
          });
          realtimeSummaries.push({ taskId: task.id, summary });
        }
      }
    }
  });

  for (const item of realtimeSummaries) {
    emitRealtime(actorForRealtime, {
      projectId: project.id,
      taskId: item.taskId,
      summary: item.summary,
      realtimeType: "TASK_UPDATED",
    });
  }

  return {
    matchedKeys: Array.from(matchedKeys),
    linkedCount,
    newLinksCount,
    transitions,
  };
}

/**
 * Actively pulls recent commits & pull requests from a bound GitHub repository.
 * Ideal for local/intranet Orbit instances or backfilling history right after binding.
 */
export async function syncProjectGitHubRepo(
  actor: ActorContext,
  projectId: string,
  repoId: string
): Promise<GitHubRepoSyncResult> {
  assertScope(actor, "write", "同步 GitHub 仓库动态");
  assertProjectAccess(actor, projectId);

  const binding = await prisma.projectGitHubRepo.findFirst({
    where: { id: repoId, projectId },
    include: {
      project: {
        include: {
          statuses: { orderBy: { position: "asc" } },
          gitConfig: true,
        },
      },
    },
  });
  if (!binding) {
    throw new AppError("未找到该项目下的仓库绑定记录。", 404, "REPO_BINDING_NOT_FOUND");
  }

  const { token } = await getActiveGitHubTokenOrThrow();
  const { commits, pulls } = await fetchGitHubRepoRecentActivity(
    token,
    binding.repoFullName,
    binding.defaultBranch
  );

  // Order chronologically / monotonically: commits -> open/closed PRs -> merged PRs
  const events: NormalizedGitEvent[] = [];

  for (const c of [...commits].reverse()) {
    const firstLine = c.message.split("\n")[0] || c.sha.slice(0, 7);
    events.push({
      provider: "GITHUB",
      repoFullName: binding.repoFullName,
      kind: "COMMIT",
      eventAction: "COMMIT",
      ref: c.sha.slice(0, 7),
      title: firstLine.slice(0, 180),
      url: c.htmlUrl,
      state: "PUSHED",
      author: c.author,
      textToScan: c.message,
    });
  }

  const openOrClosedPrs = pulls.filter((p) => !p.merged);
  const mergedPrs = pulls.filter((p) => p.merged);

  for (const p of [...openOrClosedPrs, ...mergedPrs]) {
    const state = p.merged
      ? "MERGED"
      : p.state === "closed"
        ? "CLOSED"
        : p.draft
          ? "DRAFT"
          : "OPEN";
    const eventAction: GitEventAction = p.merged
      ? "PR_MERGE"
      : p.state === "closed"
        ? "PR_CLOSE"
        : p.draft
          ? "PR_SYNC"
          : "PR_OPEN";
    events.push({
      provider: "GITHUB",
      repoFullName: binding.repoFullName,
      kind: "PR",
      eventAction,
      ref: `PR #${p.number}`,
      title: p.title.slice(0, 180),
      url: p.htmlUrl,
      state,
      author: p.author,
      textToScan: `${p.headRef} ${p.title} ${p.body}`,
    });
  }

  const config = binding.project.gitConfig ?? {
    enabled: false,
    onCommitStatusId: null,
    onPrOpenStatusId: null,
    onPrMergeStatusId: null,
  };

  const applied = await applyNormalizedGitEventsToProject({
    project: {
      id: binding.project.id,
      key: binding.project.key,
      statuses: binding.project.statuses,
    },
    config,
    events,
    mode: "sync",
    actorForRealtime: actor,
    activitySourceLabel: "GitHub Sync",
    actorUserIdForLog: actor.userId || null,
    actorTypeForLog: actor.actorType,
  });

  await prisma.projectGitHubRepo.update({
    where: { id: binding.id },
    data: { lastSyncedAt: new Date() },
  });

  return {
    repoFullName: binding.repoFullName,
    scannedCommits: commits.length,
    scannedPrs: pulls.length,
    matchedKeys: applied.matchedKeys,
    linkedCount: applied.linkedCount,
    newLinksCount: applied.newLinksCount,
    transitions: applied.transitions,
  };
}

export async function processGitWebhook(
  projectKey: string,
  headers: Headers,
  rawBody: string,
  body: Record<string, unknown>
) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("无效的 JSON Webhook 负载对象。", 400, "INVALID_WEBHOOK_PAYLOAD");
  }

  const project = await prisma.project.findUnique({
    where: { key: projectKey.toUpperCase() },
    include: {
      statuses: { orderBy: { position: "asc" } },
      gitConfig: true,
    },
  });

  const config = project?.gitConfig ?? null;

  // Always verify signature BEFORE revealing whether project exists or webhook is enabled,
  // and NEVER write to the database on an unauthenticated request.
  if (!project || !config || !verifyGitWebhookSignature(headers, rawBody, config.webhookSecret)) {
    throw new PermissionError(
      "GitHub Webhook 签名校验失败。",
      401,
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  const ghEvent = (headers.get("x-github-event") ?? "").toLowerCase();
  const repoFullName = extractRepoFullName(body);

  // Touch bound repo timestamp on valid incoming webhook (including ping)
  if (repoFullName) {
    await prisma.projectGitHubRepo
      .updateMany({
        where: { projectId: project.id, repoFullName },
        data: { lastSyncedAt: new Date() },
      })
      .catch(() => {
        // best-effort timestamp refresh
      });
  }

  if (ghEvent === "ping") {
    return {
      processed: true,
      provider: "GITHUB" as const,
      event: "ping",
      matchedKeys: [],
      linkedCount: 0,
      transitions: [],
    };
  }

  if (!config.enabled) {
    return {
      processed: false,
      reason: "该项目已暂停 GitHub 自动联动",
      linkedCount: 0,
      transitions: [],
    };
  }

  const events = parseGitWebhookEvents(headers, body);
  if (events.length === 0) {
    return {
      processed: true,
      provider: "GITHUB" as const,
      matchedKeys: [],
      linkedCount: 0,
      transitions: [],
    };
  }

  const syntheticActor: ActorContext = {
    userId: "",
    email: "webhook@orbit.dev",
    name: "GitHub Webhook",
    title: "GitHub Webhook",
    avatarColor: "#0ea5e9",
    role: "ADMIN",
    dailyCapacityHours: 8,
    actorType: "AGENT",
    tokenName: "GitHub Webhook",
    scopes: ["read", "write"],
    onlyAssignedToSelf: false,
    allowedProjectIds: [project.id],
  };

  const applied = await applyNormalizedGitEventsToProject({
    project: {
      id: project.id,
      key: project.key,
      statuses: project.statuses,
    },
    config,
    events,
    mode: "webhook",
    actorForRealtime: syntheticActor,
    activitySourceLabel: "GitHub Webhook",
    actorUserIdForLog: null,
    actorTypeForLog: "AGENT",
  });

  return {
    processed: true,
    provider: "GITHUB" as const,
    matchedKeys: applied.matchedKeys,
    linkedCount: applied.linkedCount,
    transitions: applied.transitions,
  };
}
