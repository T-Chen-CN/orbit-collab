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
  secret: string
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
      if (Number.isFinite(tsNum) && Math.abs(Date.now() - tsNum) <= 60 * 60 * 1000) {
        if (safeEqualString(tok, computeGiteeSignature(timestamp, secret))) {
          return true;
        }
      }
    }
    return safeEqualString(tok, secret);
  }

  return false;
}

/**
 * Normalizes push & pull/merge request payloads from GitHub, GitLab, and Gitee
 * into a single uniform list of Git events.
 * Only genuine open/reopen/ready actions map to PR_OPEN; metadata edits/labels map to PR_SYNC
 * so they never regress workflow status.
 */
export function parseGitWebhookEvents(
  headers: Headers,
  body: Record<string, unknown>
): NormalizedGitEvent[] {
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
    for (const raw of body.commits as Record<string, unknown>[]) {
      const sha = String(raw.id ?? raw.sha ?? "").slice(0, 7) || "commit";
      const message = String(raw.message ?? "").trim();
      const firstLine = message.split("\n")[0] || sha;
      const authorObj = raw.author as Record<string, unknown> | undefined;
      const author = String(
        authorObj?.name ?? authorObj?.username ?? body.user_name ?? "Developer"
      );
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
  if (provider === "GITHUB" && (ghEvent === "pull_request" || body.pull_request)) {
    const pr = (body.pull_request ?? {}) as Record<string, unknown>;
    const action = String(body.action ?? "").toLowerCase();
    const merged = Boolean(pr.merged);
    const prRawState = String(pr.state ?? "open").toUpperCase();
    const num = pr.number ? `PR #${pr.number}` : "PR";
    const title = String(pr.title ?? num);
    const prBody = String(pr.body ?? "");
    const headRef = String((pr.head as Record<string, unknown> | undefined)?.ref ?? "");
    const userObj = pr.user as Record<string, unknown> | undefined;

    let eventAction: GitEventAction = "PR_SYNC";
    let state = merged ? "MERGED" : prRawState === "CLOSED" ? "CLOSED" : "OPEN";

    if (action === "closed" && merged) {
      eventAction = "PR_MERGE";
      state = "MERGED";
    } else if (action === "closed") {
      eventAction = "PR_CLOSE";
      state = "CLOSED";
    } else if (action === "opened" || action === "reopened" || action === "ready_for_review") {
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
      author: String(userObj?.login ?? userObj?.name ?? "Developer"),
      textToScan: `${headRef} ${title} ${prBody}`,
    });
    return events;
  }

  // 3. GitLab Merge Request
  if (
    provider === "GITLAB" &&
    (glEvent.includes("merge request") || objectKind === "merge_request" || body.object_attributes)
  ) {
    const mr = (body.object_attributes ?? {}) as Record<string, unknown>;
    const action = String(mr.action ?? "").toLowerCase();
    const mrState = String(mr.state ?? "").toLowerCase();
    const iid = mr.iid ? `MR !${mr.iid}` : "MR";
    const title = String(mr.title ?? iid);
    const desc = String(mr.description ?? "");
    const branch = String(mr.source_branch ?? "");
    const userObj = body.user as Record<string, unknown> | undefined;

    let eventAction: GitEventAction = "PR_SYNC";
    let state = mrState === "merged" ? "MERGED" : mrState === "closed" ? "CLOSED" : "OPEN";

    if (action === "merge" || mrState === "merged") {
      eventAction = "PR_MERGE";
      state = "MERGED";
    } else if (action === "close" || mrState === "closed") {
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
      author: String(userObj?.name ?? userObj?.username ?? "Developer"),
      textToScan: `${branch} ${title} ${desc}`,
    });
    return events;
  }

  // 4. Gitee Pull Request / Merge Request
  if (provider === "GITEE" && (geEvent.includes("merge") || geEvent.includes("pull") || body.pull_request)) {
    const pr = (body.pull_request ?? body) as Record<string, unknown>;
    const action = String(body.action ?? pr.state ?? "").toLowerCase();
    const merged = Boolean(pr.merged);
    const num = pr.number ? `PR !${pr.number}` : "PR";
    const title = String(pr.title ?? num);
    const prBody = String(pr.body ?? "");
    const branch = String((pr.head as Record<string, unknown> | undefined)?.ref ?? "");
    const userObj = (pr.user ?? body.sender) as Record<string, unknown> | undefined;

    let eventAction: GitEventAction = "PR_SYNC";
    let state = merged ? "MERGED" : action === "closed" ? "CLOSED" : "OPEN";

    if (action === "merge" || action === "merged" || merged) {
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
      author: String(userObj?.name ?? userObj?.login ?? "Developer"),
      textToScan: `${branch} ${title} ${prBody}`,
    });
  }

  return events;
}

async function ensureProjectGitConfig(projectId: string) {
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

export async function getProjectGitIntegration(
  actor: ActorContext,
  projectId: string,
  origin: string
) {
  assertScope(actor, "read", "查看 Git 联动配置");
  assertProjectAccess(actor, projectId);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { statuses: { orderBy: { position: "asc" } } },
  });
  if (!project) throw new AppError("项目不存在。", 404);

  const config = await ensureProjectGitConfig(project.id);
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

  const isAdmin = actor.role === "ADMIN" && actor.actorType === "HUMAN";
  return {
    projectKey: project.key,
    webhookUrl: `${origin}/api/webhooks/git/${project.key}`,
    config: {
      enabled: config.enabled,
      webhookSecret: isAdmin ? config.webhookSecret : "••••••••••••••••••••••••",
      secretVisible: isAdmin,
      onCommitStatusId: config.onCommitStatusId,
      onPrOpenStatusId: config.onPrOpenStatusId,
      onPrMergeStatusId: config.onPrMergeStatusId,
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

  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) throw new AppError("项目不存在。", 404);

  const existing = await ensureProjectGitConfig(projectId);
  const statuses = await prisma.workflowStatus.findMany({
    where: { projectId },
    select: { id: true },
  });
  const validIds = new Set(statuses.map((s) => s.id));

  for (const sid of [input.onCommitStatusId, input.onPrOpenStatusId, input.onPrMergeStatusId]) {
    if (sid && !validIds.has(sid)) {
      throw new AppError("目标状态列不属于当前项目。", 400, "INVALID_STATUS");
    }
  }

  return prisma.gitWebhookConfig.update({
    where: { id: existing.id },
    data: {
      enabled: input.enabled ?? existing.enabled,
      onCommitStatusId:
        input.onCommitStatusId !== undefined ? input.onCommitStatusId : existing.onCommitStatusId,
      onPrOpenStatusId:
        input.onPrOpenStatusId !== undefined ? input.onPrOpenStatusId : existing.onPrOpenStatusId,
      onPrMergeStatusId:
        input.onPrMergeStatusId !== undefined ? input.onPrMergeStatusId : existing.onPrMergeStatusId,
      webhookSecret: input.rotateSecret
        ? `orb_wh_${crypto.randomBytes(16).toString("hex")}`
        : existing.webhookSecret,
    },
  });
}

export async function processGitWebhook(
  projectKey: string,
  headers: Headers,
  rawBody: string,
  body: Record<string, unknown>
) {
  const project = await prisma.project.findUnique({
    where: { key: projectKey.toUpperCase() },
    include: { statuses: { orderBy: { position: "asc" } } },
  });
  if (!project) {
    throw new AppError(`未找到项目 ${projectKey}。`, 404, "PROJECT_NOT_FOUND");
  }

  const config = await ensureProjectGitConfig(project.id);
  if (!config.enabled) {
    return {
      processed: false,
      reason: "该项目已暂停 Git Webhook 自动联动",
      linkedCount: 0,
      transitions: [],
    };
  }

  const provider = detectGitProvider(headers, body);
  const valid = verifyGitWebhookSignature(provider, headers, rawBody, config.webhookSecret);
  if (!valid) {
    throw new PermissionError(
      `Git Webhook 签名/密钥校验失败（Provider: ${provider}）。`,
      401,
      "INVALID_WEBHOOK_SIGNATURE"
    );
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

  await prisma.$transaction(async (tx) => {
    for (const ev of events) {
      const keys = extractTaskKeys(ev.textToScan, project.key);
      if (keys.length === 0) continue;

      const tasks = await tx.task.findMany({
        where: { projectId: project.id, key: { in: keys } },
        include: { status: true },
      });

      for (const task of tasks) {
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

        // Decide target workflow status according to project automation rules
        let targetStatusId: string | null = null;
        if (ev.eventAction === "COMMIT" && config.onCommitStatusId) {
          // Only advance from BACKLOG/TODO so commits never regress REVIEW/DONE tasks
          if (task.status.category === "BACKLOG" || task.status.category === "TODO") {
            targetStatusId = config.onCommitStatusId;
          }
        } else if (ev.eventAction === "PR_OPEN" && config.onPrOpenStatusId) {
          if (task.status.category !== "DONE") {
            targetStatusId = config.onPrOpenStatusId;
          }
        } else if (ev.eventAction === "PR_MERGE" && config.onPrMergeStatusId) {
          // Never regress already DONE tasks when a late PR merges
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
