import crypto from "crypto";
import { assertProjectAccess, assertScope } from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { emitRealtime } from "./activity.service";

export type GitProvider = "GITHUB" | "GITLAB" | "GITEE";
export type GitEventAction = "COMMIT" | "PR_OPEN" | "PR_MERGE" | "PR_CLOSE" | "PR_SYNC";

export interface NormalizedGitEvent {
  provider: GitProvider;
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
const GITEE_MAX_PAST_SKEW_MS = 5 * 60 * 1000; // 5 minutes
const GITEE_MAX_FUTURE_SKEW_MS = 60 * 1000; // 1 minute
const MAX_REPLAY_ENTRIES = 2000;

const globalForWebhookReplay = globalThis as unknown as {
  orbitGiteeReplayCache: Map<string, number> | undefined;
};

function getGiteeReplayCache(): Map<string, number> {
  if (!globalForWebhookReplay.orbitGiteeReplayCache) {
    globalForWebhookReplay.orbitGiteeReplayCache = new Map();
  }
  return globalForWebhookReplay.orbitGiteeReplayCache;
}

function recordAndCheckGiteeReplay(cacheKey: string, now: number): boolean {
  const cache = getGiteeReplayCache();
  if (cache.size >= MAX_REPLAY_ENTRIES) {
    for (const [k, exp] of cache.entries()) {
      if (exp <= now) cache.delete(k);
    }
    while (cache.size >= MAX_REPLAY_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
  const existingExp = cache.get(cacheKey);
  if (existingExp && existingExp > now) {
    return false; // Replay detected
  }
  cache.set(cacheKey, now + GITEE_MAX_PAST_SKEW_MS + GITEE_MAX_FUTURE_SKEW_MS);
  return true;
}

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

export function detectGitProvider(headers: Headers, body?: Record<string, unknown>): GitProvider {
  if (headers.get("x-github-event")) return "GITHUB";
  if (headers.get("x-gitlab-event")) return "GITLAB";
  if (headers.get("x-gitee-event")) return "GITEE";
  const hint = typeof body?.provider === "string" ? body.provider.toUpperCase() : "";
  if (hint === "GITLAB" || hint === "GITEE" || hint === "GITHUB") return hint;
  if (body?.object_kind) return "GITLAB";
  return "GITHUB";
}

export function computeGitHubSignature(rawBody: string, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return `sha256=${digest}`;
}

export function computeGiteeSignature(timestamp: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(`${timestamp}\n${secret}`).digest("base64");
}

export function verifyGitWebhookSignature(
  provider: GitProvider,
  headers: Headers,
  rawBody: string,
  secret: string,
  options?: { replayScope?: string }
): boolean {
  if (!secret) return false;

  const generic = headers.get("x-orbit-webhook-secret");
  if (generic && safeEqualString(generic, secret)) return true;

  if (provider === "GITHUB") {
    const sig = headers.get("x-hub-signature-256") ?? "";
    if (!sig.startsWith("sha256=")) return false;
    return safeEqualString(sig, computeGitHubSignature(rawBody, secret));
  }

  if (provider === "GITLAB") {
    const tok = headers.get("x-gitlab-token") ?? "";
    return Boolean(tok) && safeEqualString(tok, secret);
  }

  if (provider === "GITEE") {
    const tok = headers.get("x-gitee-token") ?? "";
    if (!tok) return false;
    const timestamp = headers.get("x-gitee-timestamp");
    if (timestamp) {
      const tsNum = Number(timestamp);
      const now = Date.now();
      if (
        Number.isFinite(tsNum) &&
        now - tsNum <= GITEE_MAX_PAST_SKEW_MS &&
        tsNum - now <= GITEE_MAX_FUTURE_SKEW_MS
      ) {
        if (safeEqualString(tok, computeGiteeSignature(timestamp, secret))) {
          if (options?.replayScope) {
            const key = `${options.replayScope}:${timestamp}:${tok}`;
            if (!recordAndCheckGiteeReplay(key, now)) {
              return false;
            }
          }
          return true;
        }
      }
      return false;
    }
    return safeEqualString(tok, secret);
  }

  return false;
}

/**
 * Normalizes push & pull/merge request payloads from GitHub, GitLab, and Gitee
 * into a single uniform list of Git events.
 * Only genuine open/reopen/ready actions map to PR_OPEN; metadata edits/labels/drafts map to PR_SYNC
 * so they never regress workflow status or misclassify non-MR GitLab hooks.
 */
export function parseGitWebhookEvents(
  headers: Headers,
  body: Record<string, unknown>
): NormalizedGitEvent[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }

  const provider = detectGitProvider(headers, body);
  const ghEvent = (headers.get("x-github-event") ?? "").toLowerCase();
  const glEvent = (headers.get("x-gitlab-event") ?? "").toLowerCase();
  const geEvent = (headers.get("x-gitee-event") ?? "").toLowerCase();
  const objectKind = typeof body.object_kind === "string" ? body.object_kind.toLowerCase() : "";

  const events: NormalizedGitEvent[] = [];

  // 1. Push / Commit events (GitHub, GitLab, Gitee all share `commits[]`)
  const isPush =
    ghEvent === "push" ||
    glEvent.includes("push") ||
    geEvent.includes("push") ||
    objectKind === "push";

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
        authorObj?.name ?? authorObj?.username ?? body.user_name ?? "Developer"
      ).slice(0, 100);
      events.push({
        provider,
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

  // 2. GitHub Pull Request
  if (
    provider === "GITHUB" &&
    (ghEvent === "pull_request" || (body.pull_request && typeof body.pull_request === "object"))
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
    } else if ((action === "opened" && !isDraft) || action === "reopened" || action === "ready_for_review") {
      eventAction = "PR_OPEN";
      state = "OPEN";
    }

    events.push({
      provider: "GITHUB",
      kind: "PR",
      eventAction,
      ref: num,
      title: title.slice(0, 180),
      url: sanitizeHttpUrl(pr.html_url),
      state,
      author: String(userObj?.login ?? userObj?.name ?? "Developer").slice(0, 100),
      textToScan: `${headRef} ${title} ${prBody}`,
    });
    return events;
  }

  // 3. GitLab Merge Request (strictly exclude Issue / Note / Pipeline webhooks that also carry object_attributes)
  if (
    provider === "GITLAB" &&
    (glEvent.includes("merge request") || objectKind === "merge_request")
  ) {
    const mr = (
      body.object_attributes && typeof body.object_attributes === "object"
        ? body.object_attributes
        : {}
    ) as Record<string, unknown>;
    const action = String(mr.action ?? "").toLowerCase();
    const mrState = String(mr.state ?? "").toLowerCase();
    const iid = mr.iid ? `MR !${mr.iid}` : "MR";
    const title = String(mr.title ?? iid);
    const desc = String(mr.description ?? "");
    const branch = String(mr.source_branch ?? "");
    const userObj =
      body.user && typeof body.user === "object"
        ? (body.user as Record<string, unknown>)
        : undefined;

    let eventAction: GitEventAction = "PR_SYNC";
    let state = mrState === "merged" ? "MERGED" : mrState === "closed" ? "CLOSED" : "OPEN";

    // Only treat genuine merge action (or state=merged when no action provided) as PR_MERGE,
    // never re-triggering PR_MERGE when labels/title are updated on an already-merged MR
    if (action === "merge" || (!action && mrState === "merged")) {
      eventAction = "PR_MERGE";
      state = "MERGED";
    } else if (action === "close" || (!action && mrState === "closed")) {
      eventAction = "PR_CLOSE";
      state = "CLOSED";
    } else if (action === "open" || action === "reopen") {
      eventAction = "PR_OPEN";
      state = "OPEN";
    }

    events.push({
      provider: "GITLAB",
      kind: "PR",
      eventAction,
      ref: iid,
      title: title.slice(0, 180),
      url: sanitizeHttpUrl(mr.url),
      state,
      author: String(userObj?.name ?? userObj?.username ?? "Developer").slice(0, 100),
      textToScan: `${branch} ${title} ${desc}`,
    });
    return events;
  }

  // 4. Gitee Pull Request / Merge Request
  if (
    provider === "GITEE" &&
    (geEvent.includes("merge") ||
      geEvent.includes("pull") ||
      (body.pull_request && typeof body.pull_request === "object"))
  ) {
    const pr = (
      body.pull_request && typeof body.pull_request === "object" ? body.pull_request : body
    ) as Record<string, unknown>;
    const action = String(body.action ?? pr.state ?? "").toLowerCase();
    const merged = Boolean(pr.merged);
    const num = pr.number ? `PR !${pr.number}` : "PR";
    const title = String(pr.title ?? num);
    const prBody = String(pr.body ?? "");
    const branch = String(
      pr.head && typeof pr.head === "object" ? (pr.head as Record<string, unknown>).ref ?? "" : ""
    );
    const rawUser = pr.user ?? body.sender;
    const userObj =
      rawUser && typeof rawUser === "object" ? (rawUser as Record<string, unknown>) : undefined;

    let eventAction: GitEventAction = "PR_SYNC";
    let state = merged ? "MERGED" : action === "closed" ? "CLOSED" : "OPEN";

    if (action === "merge" || action === "merged" || (action === "closed" && merged)) {
      eventAction = "PR_MERGE";
      state = "MERGED";
    } else if (action === "close" || action === "closed") {
      eventAction = "PR_CLOSE";
      state = "CLOSED";
    } else if (action === "open" || action === "opened" || action === "reopen") {
      eventAction = "PR_OPEN";
      state = "OPEN";
    }

    events.push({
      provider: "GITEE",
      kind: "PR",
      eventAction,
      ref: num,
      title: title.slice(0, 180),
      url: sanitizeHttpUrl(pr.html_url),
      state,
      author: String(userObj?.name ?? userObj?.login ?? "Developer").slice(0, 100),
      textToScan: `${branch} ${title} ${prBody}`,
    });
  }

  return events;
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
 * Pure read-only view of a project's Git webhook configuration and recent links.
 * Never mutates the database on GET. Masks `webhookSecret` unless caller is Web-UI HUMAN ADMIN (Policy 1A).
 */
export async function getProjectGitIntegration(
  actor: ActorContext,
  projectId: string,
  origin: string
) {
  assertScope(actor, "read", "查看 Git 联动配置");
  assertProjectAccess(actor, projectId);

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    include: {
      statuses: { orderBy: { position: "asc" } },
      gitConfig: true,
    },
  });
  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");

  const config = project.gitConfig;
  const recentLinks = await prisma.gitLink.findMany({
    where: { task: { projectId: project.id } },
    orderBy: { createdAt: "desc" },
    take: 25,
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
    statuses: project.statuses,
    recentLinks: recentLinks.map((l) => ({
      id: l.id,
      provider: l.provider as GitProvider,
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
  }
) {
  assertScope(actor, "admin", "修改 Git Webhook 配置");
  assertProjectAccess(actor, projectId);

  const isHumanAdmin = actor.role === "ADMIN" && actor.actorType === "HUMAN";
  if (input.rotateSecret && !isHumanAdmin) {
    throw new PermissionError(
      "轮换 Git Webhook 明文密钥仅支持管理员在网页端人工操作。",
      403,
      "HUMAN_ONLY_OPERATION"
    );
  }

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true },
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
  const provider = detectGitProvider(headers, body);

  // Always verify signature BEFORE revealing whether project exists or webhook is enabled,
  // and NEVER write to the database on an unauthenticated request.
  if (
    !project ||
    !config ||
    !verifyGitWebhookSignature(provider, headers, rawBody, config.webhookSecret, {
      replayScope: project.id,
    })
  ) {
    throw new PermissionError(
      "Git Webhook 签名/密钥校验失败。",
      401,
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  if (!config.enabled) {
    return {
      processed: false,
      reason: "该项目已暂停 Git Webhook 自动联动",
      linkedCount: 0,
      transitions: [],
    };
  }

  const events = parseGitWebhookEvents(headers, body);
  if (events.length === 0) {
    return {
      processed: true,
      provider,
      matchedKeys: [],
      linkedCount: 0,
      transitions: [],
    };
  }

  const statusMap = new Map(project.statuses.map((s) => [s.id, s]));
  const matchedKeys = new Set<string>();
  const transitions: { taskKey: string; fromStatus: string; toStatus: string }[] = [];
  let linkedCount = 0;

  const syntheticActor: ActorContext = {
    userId: "",
    email: "webhook@orbit.dev",
    name: `${provider} Webhook`,
    title: "Git Webhook",
    avatarColor: "#0ea5e9",
    role: "ADMIN",
    dailyCapacityHours: 8,
    actorType: "AGENT",
    tokenName: `${provider} Webhook`,
    scopes: ["read", "write"],
    onlyAssignedToSelf: false,
    allowedProjectIds: [project.id],
  };

  const realtimeSummaries: { taskId: string; summary: string }[] = [];

  // Pre-collect all referenced keys across all events to avoid N+1 queries inside transaction
  const eventKeyLists = events.map((ev) => ({
    ev,
    keys: extractTaskKeys(ev.textToScan, project.key),
  }));
  const allKeys = Array.from(new Set(eventKeyLists.flatMap((x) => x.keys)));

  if (allKeys.length === 0) {
    return {
      processed: true,
      provider,
      matchedKeys: [],
      linkedCount: 0,
      transitions: [],
    };
  }

  await prisma.$transaction(async (tx) => {
    const initialTasks = await tx.task.findMany({
      where: { projectId: project.id, key: { in: allKeys } },
      include: { status: true },
    });
    const taskByKey = new Map(initialTasks.map((t) => [t.key, t]));

    for (const { ev, keys } of eventKeyLists) {
      if (keys.length === 0) continue;

      for (const key of keys) {
        const task = taskByKey.get(key);
        if (!task) continue;

        matchedKeys.add(task.key);
        await tx.gitLink.upsert({
          where: {
            taskId_provider_kind_ref: {
              taskId: task.id,
              provider: ev.provider,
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
            kind: ev.kind,
            ref: ev.ref,
            title: ev.title,
            url: ev.url,
            state: ev.state,
            author: ev.author,
          },
        });
        linkedCount += 1;

        let targetStatusId: string | null = null;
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

        let transitionNote = "";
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

          // Keep in-memory cache current for subsequent commits in the same push
          task.statusId = targetStatusId;
          task.status = targetStatus;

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

        const kindLabel = ev.kind === "COMMIT" ? `Commit ${ev.ref}` : `${ev.ref} (${ev.state})`;
        const summary = `${task.key} 收到 ${ev.provider} ${kindLabel}「${ev.title}」${transitionNote}`;

        await tx.activityLog.create({
          data: {
            projectId: project.id,
            taskId: task.id,
            actorUserId: null,
            actorType: "AGENT",
            mcpTokenName: `${ev.provider} Webhook`,
            action: "GIT_WEBHOOK",
            summary,
          },
        });
        realtimeSummaries.push({ taskId: task.id, summary });
      }
    }
  });

  for (const item of realtimeSummaries) {
    emitRealtime(
      { ...syntheticActor, actorType: "AGENT", name: `${provider} Webhook` },
      {
        projectId: project.id,
        taskId: item.taskId,
        summary: item.summary,
        realtimeType: "TASK_UPDATED",
      }
    );
  }

  return {
    processed: true,
    provider,
    matchedKeys: Array.from(matchedKeys),
    linkedCount,
    transitions,
  };
}
