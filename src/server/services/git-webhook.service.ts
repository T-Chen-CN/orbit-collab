import crypto from "crypto";
import {
  assertProjectAccess,
  assertScope,
  assertTaskWriteAccess,
} from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import type {
  GitEventItem,
  GitEventKind,
  GitHubRepoSyncResult,
  GitIntegrationPayload,
  GitProvider,
  HostingProvider,
  ProjectGitHubRepoItem,
  ProjectGitHubWebhookStatus,
  TaskGitLinkItem,
} from "@/shared/types/orbit";
import { emitRealtime, writeActivityLog } from "./activity.service";
import {
  assertHumanAdminForGitee,
  deleteGiteeRepoWebhook,
  fetchGiteeRepoMetadata,
  fetchGiteeRepoRecentActivity,
  getActiveGiteeTokenOrThrow,
  getGiteeConnectionStatus,
  upsertGiteeRepoWebhook,
} from "./gitee.service";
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

export const GIT_EVENT_KINDS: readonly GitEventKind[] = [
  "COMMIT",
  "PR",
  "BRANCH",
  "TAG",
  "RELEASE",
  "MERGE",
  "REVERT",
  "OTHER",
] as const;

const COMMIT_LIKE_KINDS = new Set<GitEventKind>(["COMMIT", "MERGE", "REVERT"]);
const GIT_EVENT_KIND_SET = new Set<string>(GIT_EVENT_KINDS);

export interface NormalizedGitEvent {
  provider: GitProvider;
  repoFullName: string;
  kind: GitEventKind;
  ref: string;
  title: string;
  url: string;
  state: string;
  author: string;
  occurredAt: Date | null;
  metadata?: Record<string, unknown> | null;
}

export interface ManualGitEventInput {
  provider?: GitProvider;
  repoFullName?: string;
  kind?: string;
  ref?: string;
  title?: string;
  url?: string;
  state?: string;
  author?: string;
  occurredAt?: string | null;
  metadata?: Record<string, unknown> | null;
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

export function parseDateSafe(raw: unknown): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw === "string" || typeof raw === "number") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function parseMetadataJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeGitKind(raw?: string | null, fallback: GitEventKind = "COMMIT"): GitEventKind {
  if (!raw || !raw.trim()) return fallback;
  const upper = raw.trim().toUpperCase();
  if (upper === "PULL_REQUEST" || upper === "MR" || upper === "MERGE_REQUEST") return "PR";
  if (GIT_EVENT_KIND_SET.has(upper)) {
    return upper as GitEventKind;
  }
  throw new AppError(
    `不支持的 Git 动作类型「${raw}」，可选值：${GIT_EVENT_KINDS.join(", ")}。`,
    400,
    "INVALID_GIT_KIND"
  );
}

export function classifyCommitKind(message: string, parentCount?: number): "COMMIT" | "MERGE" | "REVERT" {
  const firstLine = (message || "").trim().split("\n")[0] ?? "";
  if (/^revert\b/i.test(firstLine)) return "REVERT";
  if (
    (typeof parentCount === "number" && parentCount > 1) ||
    /^merge\s+(pull request|branch|remote-tracking branch|tag)\b/i.test(firstLine)
  ) {
    return "MERGE";
  }
  return "COMMIT";
}

export function normalizeGitRef(kind: GitEventKind, rawRef: string): { ref: string; fullSha?: string } {
  const trimmed = rawRef.trim();
  if (!trimmed) {
    throw new AppError("Git 动作引用标识（ref / SHA / PR 号 / 分支名）不能为空。", 400, "INVALID_GIT_REF");
  }

  if (COMMIT_LIKE_KINDS.has(kind)) {
    if (/^[0-9a-f]{7,40}$/i.test(trimmed)) {
      const lower = trimmed.toLowerCase();
      return {
        ref: lower.slice(0, 7),
        fullSha: lower.length > 7 ? lower : undefined,
      };
    }
    return { ref: trimmed.slice(0, 120) };
  }

  if (kind === "PR") {
    const numMatch = /^(?:pr\s*#?|#)?(\d+)$/i.exec(trimmed);
    if (numMatch) {
      return { ref: `PR #${numMatch[1]}` };
    }
    return { ref: trimmed.slice(0, 120) };
  }

  if (kind === "BRANCH") {
    return { ref: trimmed.replace(/^refs\/heads\//, "").slice(0, 160) };
  }

  if (kind === "TAG") {
    return { ref: trimmed.replace(/^refs\/tags\//, "").slice(0, 160) };
  }

  return { ref: trimmed.slice(0, 160) };
}

export function parseGitHubEventUrl(rawUrl: string): {
  repoFullName?: string;
  kind?: GitEventKind;
  ref?: string;
  fullSha?: string;
} {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) return {};
  try {
    const parsed = new URL(safe);
    if (parsed.hostname.toLowerCase() !== "github.com") return {};
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 4) return {};
    const owner = segments[0];
    const repo = segments[1];
    const repoFullName = `${owner}/${repo}`;
    const section = segments[2].toLowerCase();

    if (section === "commit" && segments[3]) {
      const sha = segments[3];
      return {
        repoFullName,
        kind: "COMMIT",
        ref: /^[0-9a-f]{7,40}$/i.test(sha) ? sha.toLowerCase().slice(0, 7) : sha,
        fullSha: /^[0-9a-f]{8,40}$/i.test(sha) ? sha.toLowerCase() : undefined,
      };
    }
    if (section === "pull" && segments[3] && /^\d+$/.test(segments[3])) {
      return {
        repoFullName,
        kind: "PR",
        ref: `PR #${segments[3]}`,
      };
    }
    if (section === "tree" && segments[3]) {
      return {
        repoFullName,
        kind: "BRANCH",
        ref: decodeURIComponent(segments.slice(3).join("/")),
      };
    }
    if (section === "releases" && segments[3]?.toLowerCase() === "tag" && segments[4]) {
      return {
        repoFullName,
        kind: "RELEASE",
        ref: decodeURIComponent(segments.slice(4).join("/")),
      };
    }
    return { repoFullName };
  } catch {
    return {};
  }
}

export function inferGitHubEventUrl(
  repoFullName: string,
  kind: GitEventKind,
  ref: string,
  fullSha?: string
): string {
  const trimmedRepo = repoFullName.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9._-]{1,100}$/.test(trimmedRepo)) {
    return "";
  }
  const base = `https://github.com/${trimmedRepo}`;
  if (COMMIT_LIKE_KINDS.has(kind)) {
    const target = fullSha || ref;
    if (/^[0-9a-f]{7,40}$/i.test(target)) {
      return `${base}/commit/${encodeURIComponent(target)}`;
    }
    return "";
  }
  if (kind === "PR") {
    const m = /^PR #(\d+)$/i.exec(ref);
    return m ? `${base}/pull/${m[1]}` : "";
  }
  if (kind === "BRANCH") {
    return `${base}/tree/${encodeURIComponent(ref)}`;
  }
  if (kind === "TAG" || kind === "RELEASE") {
    return `${base}/releases/tag/${encodeURIComponent(ref)}`;
  }
  return "";
}

export function parseGiteeEventUrl(rawUrl: string): {
  repoFullName?: string;
  kind?: GitEventKind;
  ref?: string;
  fullSha?: string;
} {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) return {};
  try {
    const parsed = new URL(safe);
    if (parsed.hostname.toLowerCase() !== "gitee.com") return {};
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 2) return {};
    const owner = segments[0];
    const repo = segments[1].replace(/\.git$/i, "");
    const repoFullName = `${owner}/${repo}`;
    if (segments.length < 4) return { repoFullName };
    const section = segments[2].toLowerCase();

    if ((section === "commit" || section === "commits") && segments[3]) {
      const sha = segments[3];
      return {
        repoFullName,
        kind: "COMMIT",
        ref: /^[0-9a-f]{7,40}$/i.test(sha) ? sha.toLowerCase().slice(0, 7) : sha,
        fullSha: /^[0-9a-f]{8,40}$/i.test(sha) ? sha.toLowerCase() : undefined,
      };
    }
    if ((section === "pulls" || section === "pull") && segments[3] && /^\d+$/.test(segments[3])) {
      return {
        repoFullName,
        kind: "PR",
        ref: `PR #${segments[3]}`,
      };
    }
    if (section === "tree" && segments[3]) {
      return {
        repoFullName,
        kind: "BRANCH",
        ref: decodeURIComponent(segments.slice(3).join("/")),
      };
    }
    if (section === "releases" && segments[3]?.toLowerCase() === "tag" && segments[4]) {
      return {
        repoFullName,
        kind: "RELEASE",
        ref: decodeURIComponent(segments.slice(4).join("/")),
      };
    }
    if (section === "tags" && segments[3]) {
      return {
        repoFullName,
        kind: "TAG",
        ref: decodeURIComponent(segments.slice(3).join("/")),
      };
    }
    return { repoFullName };
  } catch {
    return {};
  }
}

export function inferGiteeEventUrl(
  repoFullName: string,
  kind: GitEventKind,
  ref: string,
  fullSha?: string
): string {
  const trimmedRepo = repoFullName.trim().replace(/\.git$/i, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}\/[a-zA-Z0-9._-]{1,100}$/.test(trimmedRepo)) {
    return "";
  }
  const base = `https://gitee.com/${trimmedRepo}`;
  if (COMMIT_LIKE_KINDS.has(kind)) {
    const target = fullSha || ref;
    if (/^[0-9a-f]{7,40}$/i.test(target)) {
      return `${base}/commit/${encodeURIComponent(target)}`;
    }
    return "";
  }
  if (kind === "PR") {
    const m = /^PR #(\d+)$/i.exec(ref);
    return m ? `${base}/pulls/${m[1]}` : "";
  }
  if (kind === "BRANCH") {
    return `${base}/tree/${encodeURIComponent(ref)}`;
  }
  if (kind === "TAG" || kind === "RELEASE") {
    return `${base}/releases/tag/${encodeURIComponent(ref)}`;
  }
  return "";
}

export function parseHostingEventUrl(rawUrl: string): {
  provider?: HostingProvider;
  repoFullName?: string;
  kind?: GitEventKind;
  ref?: string;
  fullSha?: string;
} {
  const gh = parseGitHubEventUrl(rawUrl);
  if (gh.repoFullName) {
    return { provider: "GITHUB", ...gh };
  }
  const ge = parseGiteeEventUrl(rawUrl);
  if (ge.repoFullName) {
    return { provider: "GITEE", ...ge };
  }
  return {};
}

function defaultStateForKind(kind: GitEventKind): string {
  switch (kind) {
    case "COMMIT":
    case "MERGE":
    case "REVERT":
      return "COMMITTED";
    case "PR":
      return "OPEN";
    case "BRANCH":
      return "ACTIVE";
    case "TAG":
      return "CREATED";
    case "RELEASE":
      return "PUBLISHED";
    default:
      return "RECORDED";
  }
}

export function computeGitHubSignature(rawBody: string, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return `sha256=${digest}`;
}

export function computeGiteeSignature(timestamp: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}\n${secret}`)
    .digest("base64");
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
  if (sig.startsWith("sha256=") && safeEqualString(sig, computeGitHubSignature(rawBody, secret))) {
    return true;
  }

  // Gitee dual-mode webhook verification:
  // 1) Password mode (encryption_type = 0): X-Gitee-Token === secret
  // 2) Signing key mode (encryption_type = 1): X-Gitee-Token === Base64(HMAC-SHA256(secret, `${timestamp}\n${secret}`))
  const giteeToken = (headers.get("x-gitee-token") ?? "").trim();
  if (giteeToken) {
    if (safeEqualString(giteeToken, secret)) {
      return true;
    }
    const tsRaw = (headers.get("x-gitee-timestamp") ?? "").trim();
    if (/^\d{10,16}$/.test(tsRaw)) {
      const tsNum = Number(tsRaw);
      const tsMs = tsRaw.length <= 10 ? tsNum * 1000 : tsNum;
      if (Number.isFinite(tsMs) && Math.abs(Date.now() - tsMs) <= 60 * 60 * 1000) {
        const expected = computeGiteeSignature(tsRaw, secret);
        if (
          safeEqualString(giteeToken, expected) ||
          safeEqualString(giteeToken, encodeURIComponent(expected))
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function detectWebhookProvider(headers: Headers, body: Record<string, unknown>): HostingProvider {
  if (
    headers.get("x-gitee-event") ||
    headers.get("x-gitee-ping") ||
    headers.get("x-gitee-token") ||
    typeof body.hook_name === "string"
  ) {
    return "GITEE";
  }
  return "GITHUB";
}

function extractRepoFullName(body: Record<string, unknown>): string {
  const repoObj =
    body.repository && typeof body.repository === "object"
      ? (body.repository as Record<string, unknown>)
      : undefined;
  const fullName = typeof repoObj?.full_name === "string" ? repoObj.full_name.trim() : "";
  return fullName.slice(0, 150);
}

function extractGiteeRepoFullName(body: Record<string, unknown>): string {
  const projObj =
    body.project && typeof body.project === "object"
      ? (body.project as Record<string, unknown>)
      : undefined;
  const repoObj =
    body.repository && typeof body.repository === "object"
      ? (body.repository as Record<string, unknown>)
      : undefined;

  for (const candidate of [projObj?.path_with_namespace, repoObj?.path_with_namespace]) {
    if (typeof candidate === "string" && /^[^/\s]+\/[^/\s]+$/.test(candidate.trim())) {
      return candidate.trim().replace(/\.git$/i, "").slice(0, 150);
    }
  }

  for (const urlCandidate of [
    projObj?.html_url,
    projObj?.git_http_url,
    projObj?.url,
    repoObj?.html_url,
    repoObj?.git_http_url,
    repoObj?.url,
  ]) {
    if (typeof urlCandidate === "string") {
      const parsed = parseGiteeEventUrl(urlCandidate);
      if (parsed.repoFullName && /^[^/\s]+\/[^/\s]+$/.test(parsed.repoFullName)) {
        return parsed.repoFullName.slice(0, 150);
      }
    }
  }

  const fallback = typeof repoObj?.full_name === "string" ? repoObj.full_name.trim() : "";
  if (/^[^/\s]+\/[^/\s]+$/.test(fallback)) {
    return fallback.replace(/\.git$/i, "").slice(0, 150);
  }
  return "";
}

function extractSenderLogin(body: Record<string, unknown>): string {
  const sender =
    body.sender && typeof body.sender === "object"
      ? (body.sender as Record<string, unknown>)
      : undefined;
  const pusher =
    body.pusher && typeof body.pusher === "object"
      ? (body.pusher as Record<string, unknown>)
      : undefined;
  return String(
    sender?.login ?? sender?.user_name ?? sender?.name ?? pusher?.name ?? body.user_name ?? "Developer"
  ).slice(0, 100);
}

function isAllZeroGitSha(raw: unknown): boolean {
  return typeof raw === "string" && /^0{7,40}$/.test(raw.trim());
}

function parseGiteeWebhookEvents(
  headers: Headers,
  body: Record<string, unknown>
): NormalizedGitEvent[] {
  const giteePing = (headers.get("x-gitee-ping") ?? "").toLowerCase();
  const giteeEvent = (headers.get("x-gitee-event") ?? "").toLowerCase().trim();
  const hookName = typeof body.hook_name === "string" ? body.hook_name.toLowerCase().trim() : "";
  if (giteePing === "true" || giteeEvent === "ping") {
    return [];
  }

  const repoFullName = extractGiteeRepoFullName(body);
  const senderLogin = extractSenderLogin(body);
  const events: NormalizedGitEvent[] = [];
  const rawRef = typeof body.ref === "string" ? body.ref : "";

  // 1. Tag Push Hook
  if (
    giteeEvent === "tag push hook" ||
    hookName === "tag_push_hooks" ||
    rawRef.startsWith("refs/tags/")
  ) {
    const tagName = rawRef.replace(/^refs\/tags\//, "").trim();
    if (tagName) {
      const isDelete = body.deleted === true || isAllZeroGitSha(body.after);
      events.push({
        provider: "GITEE",
        repoFullName,
        kind: "TAG",
        ref: tagName.slice(0, 160),
        title: `${isDelete ? "删除" : "创建"}标签 ${tagName}`.slice(0, 240),
        url: isDelete ? "" : inferGiteeEventUrl(repoFullName, "TAG", tagName),
        state: isDelete ? "DELETED" : "CREATED",
        author: senderLogin,
        occurredAt: new Date(),
        metadata: { action: isDelete ? "deleted" : "created", refType: "tag" },
      });
    }
    return events;
  }

  // 2. Push Hook -> all commits + branch create/delete
  if (
    giteeEvent === "push hook" ||
    hookName === "push_hooks" ||
    (!giteeEvent && !hookName && Array.isArray(body.commits))
  ) {
    const branchRef = rawRef.replace(/^refs\/heads\//, "");
    const rawCommits = Array.isArray(body.commits) ? body.commits : [];

    for (const item of rawCommits) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const raw = item as Record<string, unknown>;
      const fullShaRaw = String(raw.id ?? raw.sha ?? "").trim();
      const shortSha = fullShaRaw ? fullShaRaw.toLowerCase().slice(0, 7) : "commit";
      const message = String(raw.message ?? "").trim();
      const firstLine = message.split("\n")[0] || shortSha;
      const authorObj =
        raw.author && typeof raw.author === "object"
          ? (raw.author as Record<string, unknown>)
          : undefined;
      const author = String(
        authorObj?.user_name ?? authorObj?.username ?? authorObj?.name ?? senderLogin
      ).slice(0, 100);
      const kind = classifyCommitKind(message);
      const url =
        sanitizeHttpUrl(raw.url) ||
        inferGiteeEventUrl(repoFullName, kind, shortSha, fullShaRaw || undefined);

      events.push({
        provider: "GITEE",
        repoFullName,
        kind,
        ref: shortSha,
        title: firstLine.slice(0, 240),
        url,
        state: "PUSHED",
        author,
        occurredAt: parseDateSafe(raw.timestamp) ?? new Date(),
        metadata: {
          ...(fullShaRaw ? { fullSha: fullShaRaw } : {}),
          ...(branchRef ? { branch: branchRef } : {}),
        },
      });
    }

    if (rawCommits.length === 0 && rawRef.startsWith("refs/heads/") && branchRef) {
      const isDeleted = body.deleted === true || isAllZeroGitSha(body.after);
      const isCreated = body.created === true || isAllZeroGitSha(body.before);
      if (isDeleted) {
        events.push({
          provider: "GITEE",
          repoFullName,
          kind: "BRANCH",
          ref: branchRef.slice(0, 160),
          title: `删除分支 ${branchRef}`.slice(0, 240),
          url: "",
          state: "DELETED",
          author: senderLogin,
          occurredAt: new Date(),
          metadata: { action: "deleted" },
        });
      } else if (isCreated) {
        events.push({
          provider: "GITEE",
          repoFullName,
          kind: "BRANCH",
          ref: branchRef.slice(0, 160),
          title: `创建分支 ${branchRef}`.slice(0, 240),
          url: inferGiteeEventUrl(repoFullName, "BRANCH", branchRef),
          state: "ACTIVE",
          author: senderLogin,
          occurredAt: new Date(),
          metadata: { action: "created" },
        });
      }
    }

    return events;
  }

  // 3. Pull Request / Merge Request Hook
  if (
    giteeEvent === "merge request hook" ||
    hookName === "merge_request_hooks" ||
    (body.pull_request && typeof body.pull_request === "object") ||
    (body.merge_request && typeof body.merge_request === "object")
  ) {
    const pr = ((body.pull_request ?? body.merge_request) ?? {}) as Record<string, unknown>;
    const action = String(body.action ?? body.state ?? "").toLowerCase();
    const prRawState = String(pr.state ?? body.state ?? "open").toUpperCase();
    const merged = Boolean(
      pr.merged || pr.merged_at || prRawState === "MERGED" || action === "merge"
    );
    const isDraft = Boolean(pr.draft);
    const rawNum = pr.number ?? pr.iid ?? body.iid;
    const num = rawNum ? `PR #${rawNum}` : "PR";
    const title = String(pr.title ?? body.title ?? num);
    const headRef = String(
      (pr.head && typeof pr.head === "object"
        ? (pr.head as Record<string, unknown>).ref
        : undefined) ??
        body.source_branch ??
        ""
    );
    const baseRef = String(
      (pr.base && typeof pr.base === "object"
        ? (pr.base as Record<string, unknown>).ref
        : undefined) ??
        body.target_branch ??
        ""
    );
    const userObj =
      (pr.user && typeof pr.user === "object"
        ? (pr.user as Record<string, unknown>)
        : undefined) ??
      (body.author && typeof body.author === "object"
        ? (body.author as Record<string, unknown>)
        : undefined);

    const state = merged
      ? "MERGED"
      : prRawState === "CLOSED" || action === "closed" || action === "close"
        ? "CLOSED"
        : isDraft
          ? "DRAFT"
          : "OPEN";

    events.push({
      provider: "GITEE",
      repoFullName,
      kind: "PR",
      ref: num,
      title: title.slice(0, 240),
      url:
        sanitizeHttpUrl(pr.html_url ?? body.url) ||
        inferGiteeEventUrl(repoFullName, "PR", num),
      state,
      author: String(
        userObj?.login ?? userObj?.user_name ?? userObj?.name ?? senderLogin
      ).slice(0, 100),
      occurredAt:
        parseDateSafe(pr.merged_at) ??
        parseDateSafe(pr.updated_at) ??
        parseDateSafe(pr.created_at) ??
        new Date(),
      metadata: {
        ...(typeof rawNum === "number" ? { number: rawNum } : {}),
        ...(headRef ? { headRef } : {}),
        ...(baseRef ? { baseRef } : {}),
        ...(action ? { action } : {}),
        draft: isDraft,
        merged,
      },
    });
    return events;
  }

  return events;
}

/**
 * Parses ALL GitHub webhook events (push commits, pull_request, create/delete branch & tag, release)
 * into full NormalizedGitEvent records — with zero regex filtering, zero commit count caps,
 * and zero task status transitions.
 */
export function parseGitWebhookEvents(
  headers: Headers,
  body: Record<string, unknown>
): NormalizedGitEvent[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }

  if (detectWebhookProvider(headers, body) === "GITEE") {
    return parseGiteeWebhookEvents(headers, body);
  }

  const ghEvent = (headers.get("x-github-event") ?? "").toLowerCase();
  if (ghEvent === "ping") {
    return [];
  }

  const repoFullName = extractRepoFullName(body);
  const senderLogin = extractSenderLogin(body);
  const events: NormalizedGitEvent[] = [];

  // 1. Push events -> capture EVERY commit in full (no 50-item cap)
  const isPush = ghEvent === "push" || (!ghEvent && Array.isArray(body.commits));
  if (isPush) {
    const rawRef = typeof body.ref === "string" ? body.ref : "";
    const branchRef = rawRef.replace(/^refs\/heads\//, "");
    const rawCommits = Array.isArray(body.commits) ? body.commits : [];

    for (const item of rawCommits) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const raw = item as Record<string, unknown>;
      const fullShaRaw = String(raw.id ?? raw.sha ?? "").trim();
      const shortSha = fullShaRaw ? fullShaRaw.toLowerCase().slice(0, 7) : "commit";
      const message = String(raw.message ?? "").trim();
      const firstLine = message.split("\n")[0] || shortSha;
      const authorObj =
        raw.author && typeof raw.author === "object"
          ? (raw.author as Record<string, unknown>)
          : undefined;
      const author = String(authorObj?.username ?? authorObj?.name ?? senderLogin).slice(0, 100);
      const kind = classifyCommitKind(message);
      const url =
        sanitizeHttpUrl(raw.url) ||
        inferGitHubEventUrl(repoFullName, kind, shortSha, fullShaRaw || undefined);

      events.push({
        provider: "GITHUB",
        repoFullName,
        kind,
        ref: shortSha,
        title: firstLine.slice(0, 240),
        url,
        state: "PUSHED",
        author,
        occurredAt: parseDateSafe(raw.timestamp) ?? new Date(),
        metadata: {
          ...(fullShaRaw ? { fullSha: fullShaRaw } : {}),
          ...(branchRef ? { branch: branchRef } : {}),
        },
      });
    }

    // If a push event had no commits but created/deleted a branch ref, record that branch action too
    if (rawCommits.length === 0 && rawRef.startsWith("refs/heads/") && branchRef) {
      if (body.deleted === true) {
        events.push({
          provider: "GITHUB",
          repoFullName,
          kind: "BRANCH",
          ref: branchRef.slice(0, 160),
          title: `删除分支 ${branchRef}`.slice(0, 240),
          url: inferGitHubEventUrl(repoFullName, "BRANCH", branchRef),
          state: "DELETED",
          author: senderLogin,
          occurredAt: new Date(),
          metadata: { action: "deleted" },
        });
      } else if (body.created === true) {
        events.push({
          provider: "GITHUB",
          repoFullName,
          kind: "BRANCH",
          ref: branchRef.slice(0, 160),
          title: `创建分支 ${branchRef}`.slice(0, 240),
          url: inferGitHubEventUrl(repoFullName, "BRANCH", branchRef),
          state: "ACTIVE",
          author: senderLogin,
          occurredAt: new Date(),
          metadata: { action: "created" },
        });
      }
    }

    return events;
  }

  // 2. Pull Request events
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
    const headRef = String(
      pr.head && typeof pr.head === "object" ? (pr.head as Record<string, unknown>).ref ?? "" : ""
    );
    const baseRef = String(
      pr.base && typeof pr.base === "object" ? (pr.base as Record<string, unknown>).ref ?? "" : ""
    );
    const userObj =
      pr.user && typeof pr.user === "object" ? (pr.user as Record<string, unknown>) : undefined;

    const state = merged
      ? "MERGED"
      : prRawState === "CLOSED" || action === "closed"
        ? "CLOSED"
        : isDraft
          ? "DRAFT"
          : "OPEN";

    events.push({
      provider: "GITHUB",
      repoFullName,
      kind: "PR",
      ref: num,
      title: title.slice(0, 240),
      url: sanitizeHttpUrl(pr.html_url),
      state,
      author: String(userObj?.login ?? userObj?.name ?? senderLogin).slice(0, 100),
      occurredAt:
        parseDateSafe(pr.merged_at) ??
        parseDateSafe(pr.updated_at) ??
        parseDateSafe(pr.created_at) ??
        new Date(),
      metadata: {
        ...(typeof pr.number === "number" ? { number: pr.number } : {}),
        ...(headRef ? { headRef } : {}),
        ...(baseRef ? { baseRef } : {}),
        ...(action ? { action } : {}),
        draft: isDraft,
        merged,
      },
    });
    return events;
  }

  // 3. Branch / Tag create & delete events
  if (ghEvent === "create" || ghEvent === "delete") {
    const refType = String(body.ref_type ?? "").toLowerCase();
    const refName = String(body.ref ?? "").trim();
    if (refName && (refType === "branch" || refType === "tag")) {
      const kind: GitEventKind = refType === "branch" ? "BRANCH" : "TAG";
      const isDelete = ghEvent === "delete";
      const state = isDelete ? "DELETED" : kind === "BRANCH" ? "ACTIVE" : "CREATED";
      const actionText = isDelete ? "删除" : "创建";
      const typeLabel = kind === "BRANCH" ? "分支" : "标签";

      events.push({
        provider: "GITHUB",
        repoFullName,
        kind,
        ref: refName.slice(0, 160),
        title: `${actionText}${typeLabel} ${refName}`.slice(0, 240),
        url: isDelete ? "" : inferGitHubEventUrl(repoFullName, kind, refName),
        state,
        author: senderLogin,
        occurredAt: new Date(),
        metadata: { action: ghEvent, refType },
      });
    }
    return events;
  }

  // 4. Release events
  if (ghEvent === "release" && body.release && typeof body.release === "object") {
    const rel = body.release as Record<string, unknown>;
    const action = String(body.action ?? "").toLowerCase();
    const tagName = String(rel.tag_name ?? "").trim();
    const ref = (tagName || `release-${String(rel.id ?? "item")}`).slice(0, 160);
    const title = String(rel.name || tagName || ref).trim().slice(0, 240);
    const isDraft = Boolean(rel.draft);
    const isPre = Boolean(rel.prerelease);
    const state =
      action === "deleted"
        ? "DELETED"
        : isDraft
          ? "DRAFT"
          : isPre
            ? "PRERELEASE"
            : "PUBLISHED";
    const relAuthor =
      rel.author && typeof rel.author === "object"
        ? (rel.author as Record<string, unknown>)
        : undefined;

    events.push({
      provider: "GITHUB",
      repoFullName,
      kind: "RELEASE",
      ref,
      title,
      url: sanitizeHttpUrl(rel.html_url) || inferGitHubEventUrl(repoFullName, "RELEASE", ref),
      state,
      author: String(relAuthor?.login ?? senderLogin).slice(0, 100),
      occurredAt:
        parseDateSafe(rel.published_at) ?? parseDateSafe(rel.created_at) ?? new Date(),
      metadata: {
        ...(typeof rel.id === "number" ? { releaseId: rel.id } : {}),
        ...(tagName ? { tagName } : {}),
        ...(action ? { action } : {}),
        draft: isDraft,
        prerelease: isPre,
      },
    });
  }

  return events;
}

function normalizeProviderValue(raw: string | null | undefined): GitProvider {
  if (raw === "GIT") return "GIT";
  if (raw === "GITEE") return "GITEE";
  return "GITHUB";
}

function formatBoundRepo(r: {
  id: string;
  projectId: string;
  provider?: string;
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
    provider: r.provider === "GITEE" ? "GITEE" : "GITHUB",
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

function formatGitEventItem(ev: {
  id: string;
  projectId: string;
  provider: string;
  repoFullName: string;
  kind: string;
  ref: string;
  title: string;
  url: string;
  state: string;
  author: string;
  occurredAt: Date;
  createdAt: Date;
  updatedAt: Date;
  metadataJson: string | null;
  taskLinks: {
    createdAt: Date;
    actorType: string;
    task: {
      id: string;
      key: string;
      title: string;
      status: { name: string; color: string; category?: string };
    };
  }[];
}): GitEventItem {
  const tasks = ev.taskLinks.map((tl) => ({
    id: tl.task.id,
    key: tl.task.key,
    title: tl.task.title,
    status: tl.task.status,
    linkedAt: tl.createdAt.toISOString(),
    actorType: (tl.actorType === "AGENT" ? "AGENT" : "HUMAN") as "HUMAN" | "AGENT",
  }));

  return {
    id: ev.id,
    projectId: ev.projectId,
    provider: normalizeProviderValue(ev.provider),
    repoFullName: ev.repoFullName,
    kind: (GIT_EVENT_KIND_SET.has(ev.kind) ? ev.kind : "OTHER") as GitEventKind,
    ref: ev.ref,
    title: ev.title,
    url: ev.url,
    state: ev.state,
    author: ev.author,
    occurredAt: ev.occurredAt.toISOString(),
    createdAt: ev.createdAt.toISOString(),
    updatedAt: ev.updatedAt.toISOString(),
    metadata: parseMetadataJson(ev.metadataJson),
    isUnlinked: tasks.length === 0,
    tasks,
  };
}

export function formatTaskGitLinkItem(tl: {
  id: string;
  createdAt: Date;
  actorType: string;
  linkedByUser?: { id: string; name: string } | null;
  gitEvent: {
    id: string;
    provider: string;
    repoFullName: string;
    kind: string;
    ref: string;
    title: string;
    url: string;
    state: string;
    author: string;
    occurredAt: Date;
    metadataJson: string | null;
  };
}): TaskGitLinkItem {
  return {
    id: tl.id,
    gitEventId: tl.gitEvent.id,
    provider: normalizeProviderValue(tl.gitEvent.provider),
    repoFullName: tl.gitEvent.repoFullName,
    kind: (GIT_EVENT_KIND_SET.has(tl.gitEvent.kind) ? tl.gitEvent.kind : "OTHER") as GitEventKind,
    ref: tl.gitEvent.ref,
    title: tl.gitEvent.title,
    url: tl.gitEvent.url,
    state: tl.gitEvent.state,
    author: tl.gitEvent.author,
    occurredAt: tl.gitEvent.occurredAt.toISOString(),
    createdAt: tl.createdAt.toISOString(),
    actorType: (tl.actorType === "AGENT" ? "AGENT" : "HUMAN") as "HUMAN" | "AGENT",
    linkedBy: tl.linkedByUser ? { id: tl.linkedByUser.id, name: tl.linkedByUser.name } : null,
    metadata: parseMetadataJson(tl.gitEvent.metadataJson),
  };
}

async function ensureProjectGitConfigForWrite(projectId: string) {
  const existing = await prisma.gitWebhookConfig.findUnique({ where: { projectId } });
  if (existing) return existing;

  return prisma.gitWebhookConfig.upsert({
    where: { projectId },
    update: {},
    create: {
      projectId,
      enabled: true,
      webhookSecret: `orb_wh_${crypto.randomBytes(16).toString("hex")}`,
    },
  });
}

async function resolveProjectForGit(actor: ActorContext, projectIdOrKey: string) {
  const project = await prisma.project.findFirst({
    where: {
      OR: [{ id: projectIdOrKey }, { key: projectIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true, key: true, name: true },
  });
  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");
  assertProjectAccess(actor, project.id);
  return project;
}

/**
 * Pure read-only view of a project's GitHub integration state, bound repos, webhook config,
 * and ALL Git events (never truncated) with explicit unlinked summary counts.
 */
export async function getProjectGitIntegration(
  actor: ActorContext,
  projectId: string,
  origin: string,
  options?: { limit?: number }
): Promise<GitIntegrationPayload> {
  assertScope(actor, "read", "查看代码仓与 Git 动作动态");
  assertProjectAccess(actor, projectId);

  const safeGiteeStatus = async () => {
    try {
      return await getGiteeConnectionStatus();
    } catch {
      return { oauthConfigured: false, connection: null };
    }
  };

  const [project, github, gitee] = await Promise.all([
    prisma.project.findFirst({
      where: {
        id: projectId,
        ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
      },
      include: {
        gitConfig: true,
        githubRepos: { orderBy: { createdAt: "asc" } },
      },
    }),
    getGitHubConnectionStatus(),
    safeGiteeStatus(),
  ]);

  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");

  const config = project.gitConfig;
  const take = Math.min(Math.max(options?.limit ?? 500, 1), 2000);
  const [totalEvents, unlinkedEvents, rawEvents] = await Promise.all([
    prisma.gitEvent.count({ where: { projectId: project.id } }),
    prisma.gitEvent.count({ where: { projectId: project.id, taskLinks: { none: {} } } }),
    prisma.gitEvent.findMany({
      where: { projectId: project.id },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take,
      include: {
        taskLinks: {
          orderBy: { createdAt: "asc" },
          include: {
            task: {
              select: {
                id: true,
                key: true,
                title: true,
                status: { select: { name: true, color: true, category: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  const events = rawEvents.map(formatGitEventItem);
  const linkedEvents = Math.max(0, totalEvents - unlinkedEvents);
  const canSeeSecret = actor.role === "ADMIN" && actor.actorType === "HUMAN";

  return {
    projectKey: project.key,
    webhookUrl: `${origin}/api/webhooks/git/${project.key}`,
    isPublicWebhookOrigin: isPublicWebhookOrigin(origin),
    github,
    gitee,
    boundRepos: project.githubRepos.map(formatBoundRepo),
    config: config
      ? {
          enabled: config.enabled,
          configured: true,
          webhookSecret: canSeeSecret ? config.webhookSecret : "••••••••••••••••••••••••",
          secretVisible: canSeeSecret,
        }
      : {
          enabled: false,
          configured: false,
          webhookSecret: canSeeSecret ? "" : "••••••••••••••••••••••••",
          secretVisible: canSeeSecret,
        },
    summary: {
      totalEvents,
      linkedEvents,
      unlinkedEvents,
    },
    events,
    truncated: totalEvents > events.length,
  };
}

/**
 * Queries Git events in a project with optional filters
 * (attribution = all | unlinked | linked, provider, kind, repoFullName, task, search, limit).
 */
export async function listProjectGitEvents(
  actor: ActorContext,
  projectIdOrKey: string,
  filters?: {
    attribution?: "all" | "unlinked" | "linked";
    provider?: GitProvider;
    kind?: string;
    repoFullName?: string;
    taskIdOrKey?: string;
    search?: string;
    limit?: number;
  }
): Promise<{
  projectKey: string;
  summary: { totalEvents: number; linkedEvents: number; unlinkedEvents: number };
  events: GitEventItem[];
  truncated?: boolean;
}> {
  assertScope(actor, "read", "查看项目 Git 动作列表");
  const project = await resolveProjectForGit(actor, projectIdOrKey);

  const normalizedKind = filters?.kind ? normalizeGitKind(filters.kind) : undefined;
  const providerFilter =
    filters?.provider === "GITHUB" || filters?.provider === "GITEE" || filters?.provider === "GIT"
      ? filters.provider
      : undefined;
  const repoFilter = filters?.repoFullName?.trim();
  const taskFilter = filters?.taskIdOrKey?.trim();
  const searchFilter = filters?.search?.trim();
  const take =
    typeof filters?.limit === "number" && Number.isFinite(filters.limit)
      ? Math.min(Math.max(Math.floor(filters.limit), 1), 2000)
      : undefined;

  const [allCount, unlinkedCount, rawEvents] = await Promise.all([
    prisma.gitEvent.count({ where: { projectId: project.id } }),
    prisma.gitEvent.count({ where: { projectId: project.id, taskLinks: { none: {} } } }),
    prisma.gitEvent.findMany({
      where: {
        projectId: project.id,
        ...(providerFilter ? { provider: providerFilter } : {}),
        ...(normalizedKind ? { kind: normalizedKind } : {}),
        ...(repoFilter ? { repoFullName: { equals: repoFilter, mode: "insensitive" } } : {}),
        ...(filters?.attribution === "unlinked" ? { taskLinks: { none: {} } } : {}),
        ...(filters?.attribution === "linked" ? { taskLinks: { some: {} } } : {}),
        ...(taskFilter
          ? {
              taskLinks: {
                some: {
                  task: {
                    OR: [{ id: taskFilter }, { key: taskFilter.toUpperCase() }],
                  },
                },
              },
            }
          : {}),
        ...(searchFilter
          ? {
              OR: [
                { ref: { contains: searchFilter, mode: "insensitive" } },
                { title: { contains: searchFilter, mode: "insensitive" } },
                { author: { contains: searchFilter, mode: "insensitive" } },
                { repoFullName: { contains: searchFilter, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      ...(take ? { take: take + 1 } : {}),
      include: {
        taskLinks: {
          orderBy: { createdAt: "asc" },
          include: {
            task: {
              select: {
                id: true,
                key: true,
                title: true,
                status: { select: { name: true, color: true, category: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  const isTruncated = Boolean(take && rawEvents.length > take);
  const slicedRawEvents = take ? rawEvents.slice(0, take) : rawEvents;
  const events = slicedRawEvents.map(formatGitEventItem);
  return {
    projectKey: project.key,
    summary: {
      totalEvents: allCount,
      linkedEvents: allCount - unlinkedCount,
      unlinkedEvents: unlinkedCount,
    },
    events,
    ...(take ? { truncated: isTruncated } : {}),
  };
}

/**
 * Policy 1A:
 * - Admin (Web UI or MCP) can toggle Webhook ingestion `enabled`.
 * - Rotating or reading plaintext `webhookSecret` remains strictly Web-UI HUMAN ADMIN only.
 * - Rotating the secret automatically syncs it to bound GitHub repository webhooks.
 */
export async function updateProjectGitConfig(
  actor: ActorContext,
  projectId: string,
  input: {
    enabled?: boolean;
    rotateSecret?: boolean;
  },
  origin?: string
) {
  assertScope(actor, "admin", "修改 GitHub Webhook 接收配置");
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

  const updated = await prisma.gitWebhookConfig.update({
    where: { id: existing.id },
    data: {
      enabled: input.enabled ?? existing.enabled,
      webhookSecret: input.rotateSecret
        ? `orb_wh_${crypto.randomBytes(16).toString("hex")}`
        : existing.webhookSecret,
    },
  });

  // When rotating secret, automatically push the new secret to bound GitHub & Gitee repository webhooks
  const webhookSyncResults: { repoFullName: string; synced: boolean; error?: string }[] = [];
  if (input.rotateSecret && origin && isPublicWebhookOrigin(origin)) {
    const boundRepos = await prisma.projectGitHubRepo.findMany({
      where: { projectId: project.id, remoteWebhookId: { not: null } },
    });
    if (boundRepos.length > 0) {
      let ghToken: string | null = null;
      let giteeToken: string | null = null;
      if (boundRepos.some((r) => r.provider !== "GITEE")) {
        try {
          ghToken = (await getActiveGitHubTokenOrThrow()).token;
        } catch {
          ghToken = null;
        }
      }
      if (boundRepos.some((r) => r.provider === "GITEE")) {
        try {
          giteeToken = (await getActiveGiteeTokenOrThrow()).token;
        } catch {
          giteeToken = null;
        }
      }

      const webhookUrl = `${origin}/api/webhooks/git/${project.key}`;
      for (const repo of boundRepos) {
        const isGitee = repo.provider === "GITEE";
        const token = isGitee ? giteeToken : ghToken;
        if (!token) {
          webhookSyncResults.push({
            repoFullName: repo.repoFullName,
            synced: false,
            error: `尚未连接 ${isGitee ? "Gitee" : "GitHub"} 授权令牌`,
          });
          continue;
        }
        try {
          const { hookId } = isGitee
            ? await upsertGiteeRepoWebhook(
                token,
                repo.repoFullName,
                webhookUrl,
                updated.webhookSecret,
                repo.remoteWebhookId
              )
            : await upsertGitHubRepoWebhook(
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

  return {
    id: updated.id,
    projectId: updated.projectId,
    enabled: updated.enabled,
    configured: true,
    webhookSecret: isHumanAdmin ? updated.webhookSecret : "••••••••••••••••••••••••",
    secretVisible: isHumanAdmin,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    webhookSyncResults,
  };
}

/**
 * Binds a GitHub or Gitee repository to an Orbit project and automatically installs the platform Webhook
 * when Orbit is hosted on a publicly reachable origin.
 */
export async function bindProjectGitHubRepo(
  actor: ActorContext,
  projectId: string,
  repoFullName: string,
  origin: string,
  provider: HostingProvider = "GITHUB"
): Promise<{ repo: ProjectGitHubRepoItem; webhookInstalled: boolean }> {
  const isGitee = provider === "GITEE";
  const platformLabel = isGitee ? "Gitee" : "GitHub";
  if (isGitee) {
    assertHumanAdminForGitee(actor, "绑定 Gitee 仓库");
  } else {
    assertHumanAdminForGitHub(actor, "绑定 GitHub 仓库");
  }
  assertProjectAccess(actor, projectId);

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...(actor.allowedProjectIds ? { id: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true, key: true, name: true },
  });
  if (!project) throw new AppError("项目不存在或无权访问。", 404, "PROJECT_NOT_FOUND");

  const { token } = isGitee
    ? await getActiveGiteeTokenOrThrow()
    : await getActiveGitHubTokenOrThrow();
  const meta = isGitee
    ? await fetchGiteeRepoMetadata(token, repoFullName)
    : await fetchGitHubRepoMetadata(token, repoFullName);
  const config = await ensureProjectGitConfigForWrite(project.id);

  const existingBinding = await prisma.projectGitHubRepo.findUnique({
    where: {
      projectId_provider_repoFullName: {
        projectId: project.id,
        provider,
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
      const { hookId } = isGitee
        ? await upsertGiteeRepoWebhook(
            token,
            meta.fullName,
            webhookUrl,
            config.webhookSecret,
            existingBinding?.remoteWebhookId
          )
        : await upsertGitHubRepoWebhook(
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
          : `自动安装 Webhook 失败，请确认当前 ${platformLabel} 账号具备仓库管理员权限。`
      ).slice(0, 300);
    }
  } else {
    webhookStatus = "LOCAL_ONLY";
    webhookError = `当前实例位于本地或内网地址，${platformLabel} 无法回调 Webhook；可直接点击「立即同步」全量拉取仓库 Git 动态。`;
  }

  const saved = await prisma.projectGitHubRepo.upsert({
    where: {
      projectId_provider_repoFullName: {
        projectId: project.id,
        provider,
        repoFullName: meta.fullName,
      },
    },
    update: {
      provider,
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
      provider,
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

  const summary = `${actor.name} 将 ${platformLabel} 仓库 ${meta.fullName} 绑定至项目 ${project.key}${
    webhookInstalled ? "（已自动安装 Webhook）" : ""
  }`;
  await prisma.activityLog.create({
    data: {
      projectId: project.id,
      actorUserId: actor.userId,
      actorType: "HUMAN",
      action: isGitee ? "GITEE_REPO_BOUND" : "GITHUB_REPO_BOUND",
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
 * Unbinds a GitHub or Gitee repository from an Orbit project and best-effort removes the managed webhook.
 */
export async function unbindProjectGitHubRepo(
  actor: ActorContext,
  projectId: string,
  repoId: string
): Promise<{ unbound: boolean; remoteWebhookRemoved: boolean; warning?: string }> {
  assertHumanAdminForGitHub(actor, "解绑代码仓库");
  assertProjectAccess(actor, projectId);

  const binding = await prisma.projectGitHubRepo.findFirst({
    where: { id: repoId, projectId },
    include: { project: { select: { id: true, key: true } } },
  });
  if (!binding) {
    throw new AppError("未找到该项目下的仓库绑定记录。", 404, "REPO_BINDING_NOT_FOUND");
  }

  const isGitee = binding.provider === "GITEE";
  const platformLabel = isGitee ? "Gitee" : "GitHub";
  let remoteWebhookRemoved = false;
  let warning: string | undefined;

  if (binding.remoteWebhookId) {
    try {
      if (isGitee) {
        const { token } = await getActiveGiteeTokenOrThrow();
        await deleteGiteeRepoWebhook(token, binding.repoFullName, binding.remoteWebhookId);
      } else {
        const { token } = await getActiveGitHubTokenOrThrow();
        await deleteGitHubRepoWebhook(token, binding.repoFullName, binding.remoteWebhookId);
      }
      remoteWebhookRemoved = true;
    } catch (err) {
      warning =
        err instanceof Error
          ? `本地已解绑，但清理远端 ${platformLabel} Webhook 未成功：${err.message}`
          : `本地已解绑，但未能自动清理远端 ${platformLabel} Webhook。`;
    }
  }

  await prisma.projectGitHubRepo.delete({ where: { id: binding.id } });

  const summary = `${actor.name} 解绑了项目 ${binding.project.key} 的 ${platformLabel} 仓库 ${binding.repoFullName}`;
  await prisma.activityLog.create({
    data: {
      projectId: binding.projectId,
      actorUserId: actor.userId,
      actorType: "HUMAN",
      action: isGitee ? "GITEE_REPO_UNBOUND" : "GITHUB_REPO_UNBOUND",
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
 * Retries or repairs GitHub/Gitee Webhook installation on a bound repository.
 */
export async function repairProjectGitHubRepoWebhook(
  actor: ActorContext,
  projectId: string,
  repoId: string,
  origin: string
): Promise<{ repo: ProjectGitHubRepoItem }> {
  assertHumanAdminForGitHub(actor, "安装或修复仓库 Webhook");
  assertProjectAccess(actor, projectId);

  if (!isPublicWebhookOrigin(origin)) {
    throw new AppError(
      "当前实例运行在本地或内网地址，外部代码平台无法回调 Webhook。请部署至公网 HTTPS 域名后再安装，或直接使用「立即同步」。",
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

  const isGitee = binding.provider === "GITEE";
  const platformLabel = isGitee ? "Gitee" : "GitHub";
  const { token } = isGitee
    ? await getActiveGiteeTokenOrThrow()
    : await getActiveGitHubTokenOrThrow();
  const config = await ensureProjectGitConfigForWrite(projectId);
  const webhookUrl = `${origin}/api/webhooks/git/${binding.project.key}`;

  try {
    const { hookId } = isGitee
      ? await upsertGiteeRepoWebhook(
          token,
          binding.repoFullName,
          webhookUrl,
          config.webhookSecret,
          binding.remoteWebhookId
        )
      : await upsertGitHubRepoWebhook(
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
    const message = err instanceof Error ? err.message : `安装 ${platformLabel} Webhook 失败`;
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

interface IngestEventsParams {
  projectId: string;
  projectKey: string;
  events: NormalizedGitEvent[];
  mode: "webhook" | "sync";
  actorForRealtime: ActorContext;
  activitySourceLabel: string;
  actorUserIdForLog: string | null;
  actorTypeForLog: "HUMAN" | "AGENT";
  repoFullNameForSummary?: string;
}

/**
 * Ingests ALL normalized Git events into project-level `GitEvent` records.
 * - Never matches task keys via regex.
 * - Never mutates any Task status.
 * - Deduplicates commit-like kinds (COMMIT/MERGE/REVERT) on the same (repoFullName, ref)
 *   so MCP-created links and GitHub Webhook/Sync deliveries merge cleanly into one GitEvent.
 */
async function ingestNormalizedGitEventsToProject(params: IngestEventsParams) {
  const {
    projectId,
    projectKey,
    events,
    mode,
    actorForRealtime,
    activitySourceLabel,
    actorUserIdForLog,
    actorTypeForLog,
    repoFullNameForSummary,
  } = params;

  if (events.length === 0) {
    const unlinkedEventsCount = await prisma.gitEvent.count({
      where: { projectId, taskLinks: { none: {} } },
    });
    return {
      totalEventsProcessed: 0,
      newEventsCount: 0,
      updatedEventsCount: 0,
      unlinkedEventsCount,
    };
  }

  // Deduplicate within the incoming batch itself (last event wins for latest state)
  const dedupedBatch = new Map<string, NormalizedGitEvent>();
  for (const ev of events) {
    const batchKey = COMMIT_LIKE_KINDS.has(ev.kind)
      ? `${ev.provider}|${ev.repoFullName}|COMMIT_LIKE|${ev.ref}`
      : `${ev.provider}|${ev.repoFullName}|${ev.kind}|${ev.ref}`;
    dedupedBatch.set(batchKey, ev);
  }
  const uniqueEvents = Array.from(dedupedBatch.values());

  const existingRows = await prisma.gitEvent.findMany({
    where: { projectId },
    select: {
      id: true,
      provider: true,
      repoFullName: true,
      kind: true,
      ref: true,
      title: true,
      url: true,
      state: true,
      author: true,
      occurredAt: true,
      metadataJson: true,
    },
  });

  const existingByExact = new Map<string, (typeof existingRows)[number]>();
  const existingCommitByRef = new Map<string, (typeof existingRows)[number]>();
  for (const row of existingRows) {
    existingByExact.set(`${row.provider}|${row.repoFullName}|${row.kind}|${row.ref}`, row);
    if (COMMIT_LIKE_KINDS.has(row.kind as GitEventKind)) {
      existingCommitByRef.set(`${row.provider}|${row.repoFullName}|${row.ref}`, row);
      if (row.repoFullName) {
        // Also match local GIT records for the same repoFullName + ref
        const fallbackKey = `ANY|${row.repoFullName}|${row.ref}`;
        if (!existingCommitByRef.has(fallbackKey)) {
          existingCommitByRef.set(fallbackKey, row);
        }
      }
    }
  }

  const now = new Date();
  const toCreate: {
    projectId: string;
    provider: string;
    repoFullName: string;
    kind: string;
    ref: string;
    title: string;
    url: string;
    state: string;
    author: string;
    occurredAt: Date;
    metadataJson: string | null;
  }[] = [];

  const toUpdate: {
    id: string;
    data: {
      provider?: string;
      kind?: string;
      title?: string;
      url?: string;
      state?: string;
      author?: string;
      occurredAt?: Date;
      metadataJson?: string | null;
    };
  }[] = [];

  for (const ev of uniqueEvents) {
    const exactKey = `${ev.provider}|${ev.repoFullName}|${ev.kind}|${ev.ref}`;
    let existing = existingByExact.get(exactKey);
    if (!existing && COMMIT_LIKE_KINDS.has(ev.kind)) {
      existing =
        existingCommitByRef.get(`${ev.provider}|${ev.repoFullName}|${ev.ref}`) ??
        (ev.repoFullName ? existingCommitByRef.get(`ANY|${ev.repoFullName}|${ev.ref}`) : undefined);
    }

    const nextMetaStr = ev.metadata ? JSON.stringify(ev.metadata) : null;

    if (!existing) {
      toCreate.push({
        projectId,
        provider: ev.provider,
        repoFullName: ev.repoFullName,
        kind: ev.kind,
        ref: ev.ref,
        title: ev.title,
        url: ev.url,
        state: ev.state,
        author: ev.author,
        occurredAt: ev.occurredAt ?? now,
        metadataJson: nextMetaStr,
      });
    } else {
      const patch: (typeof toUpdate)[number]["data"] = {};
      if (ev.title && ev.title !== existing.title) patch.title = ev.title;
      if (ev.url && ev.url !== existing.url) patch.url = ev.url;
      if (ev.state && ev.state !== existing.state) patch.state = ev.state;
      if (ev.author && ev.author !== existing.author) patch.author = ev.author;
      if (ev.occurredAt && Math.abs(ev.occurredAt.getTime() - existing.occurredAt.getTime()) > 1000) {
        patch.occurredAt = ev.occurredAt;
      }
      if (nextMetaStr && nextMetaStr !== existing.metadataJson) {
        patch.metadataJson = nextMetaStr;
      }
      // Upgrade provider from GIT -> GITHUB / GITEE if webhook/sync confirms the remote event
      if (
        existing.provider === "GIT" &&
        (ev.provider === "GITHUB" || ev.provider === "GITEE") &&
        !existingByExact.has(`${ev.provider}|${ev.repoFullName}|${existing.kind}|${ev.ref}`)
      ) {
        patch.provider = ev.provider;
      }
      if (Object.keys(patch).length > 0) {
        toUpdate.push({ id: existing.id, data: patch });
      }
    }
  }

  let newEventsCount = 0;
  if (toCreate.length > 0) {
    const CHUNK = 200;
    for (let i = 0; i < toCreate.length; i += CHUNK) {
      const slice = toCreate.slice(i, i + CHUNK);
      const res = await prisma.gitEvent.createMany({
        data: slice,
        skipDuplicates: true,
      });
      newEventsCount += res.count;
    }
  }

  if (toUpdate.length > 0) {
    const CHUNK = 25;
    for (let i = 0; i < toUpdate.length; i += CHUNK) {
      const slice = toUpdate.slice(i, i + CHUNK);
      await Promise.all(
        slice.map((item) =>
          prisma.gitEvent.update({
            where: { id: item.id },
            data: item.data,
          })
        )
      );
    }
  }

  const updatedEventsCount = toUpdate.length;
  const unlinkedEventsCount = await prisma.gitEvent.count({
    where: { projectId, taskLinks: { none: {} } },
  });

  if (newEventsCount > 0 || updatedEventsCount > 0) {
    const repoLabel = repoFullNameForSummary || uniqueEvents[0]?.repoFullName || "GitHub";
    const summary =
      mode === "webhook"
        ? `${projectKey} 收到 ${repoLabel} Webhook 推送：新增 ${newEventsCount} 条、更新 ${updatedEventsCount} 条 Git 动作（当前未归属 ${unlinkedEventsCount} 条）`
        : `${projectKey} 同步 ${repoLabel} 完成：新增 ${newEventsCount} 条、更新 ${updatedEventsCount} 条 Git 动作（当前未归属 ${unlinkedEventsCount} 条）`;

    await prisma.activityLog.create({
      data: {
        projectId,
        taskId: null,
        actorUserId: actorUserIdForLog,
        actorType: actorTypeForLog,
        mcpTokenName: activitySourceLabel,
        action: mode === "sync" ? "GITHUB_SYNC" : "GIT_WEBHOOK",
        summary,
      },
    });

    emitRealtime(actorForRealtime, {
      projectId,
      summary,
      realtimeType: "PROJECT_UPDATED",
    });
  }

  return {
    totalEventsProcessed: uniqueEvents.length,
    newEventsCount,
    updatedEventsCount,
    unlinkedEventsCount,
  };
}

/**
 * Actively pulls full Git activities (commits, PRs, branches, tags, releases) from a bound GitHub repo.
 * Captures every event regardless of whether it is linked to any task, and never auto-transitions task statuses.
 */
export async function syncProjectGitHubRepo(
  actor: ActorContext,
  projectId: string,
  repoId: string
): Promise<GitHubRepoSyncResult> {
  assertScope(actor, "write", "同步代码仓库动态");
  assertProjectAccess(actor, projectId);

  const binding = await prisma.projectGitHubRepo.findFirst({
    where: { id: repoId, projectId },
    include: {
      project: {
        select: { id: true, key: true },
      },
    },
  });
  if (!binding) {
    throw new AppError("未找到该项目下的仓库绑定记录。", 404, "REPO_BINDING_NOT_FOUND");
  }

  const isGitee = binding.provider === "GITEE";
  const provider: HostingProvider = isGitee ? "GITEE" : "GITHUB";
  const inferUrl = isGitee ? inferGiteeEventUrl : inferGitHubEventUrl;
  const { token } = isGitee
    ? await getActiveGiteeTokenOrThrow()
    : await getActiveGitHubTokenOrThrow();
  const { commits, pulls, branches, tags, releases } = isGitee
    ? await fetchGiteeRepoRecentActivity(token, binding.repoFullName, binding.defaultBranch)
    : await fetchGitHubRepoRecentActivity(token, binding.repoFullName, binding.defaultBranch);

  const commitDateBySha = new Map<string, Date>();
  const events: NormalizedGitEvent[] = [];

  for (const c of commits) {
    const occurredAt = parseDateSafe(c.occurredAt);
    if (occurredAt) {
      commitDateBySha.set(c.sha, occurredAt);
    }
    const firstLine = c.message.split("\n")[0] || c.sha.slice(0, 7);
    const kind = classifyCommitKind(c.message, c.parentCount);
    const shortSha = c.sha.toLowerCase().slice(0, 7);

    events.push({
      provider,
      repoFullName: binding.repoFullName,
      kind,
      ref: shortSha,
      title: firstLine.slice(0, 240),
      url: c.htmlUrl || inferUrl(binding.repoFullName, kind, shortSha, c.sha),
      state: "PUSHED",
      author: c.author,
      occurredAt,
      metadata: {
        fullSha: c.sha,
        ...(c.branch ? { branch: c.branch } : {}),
        parentCount: c.parentCount,
      },
    });
  }

  for (const p of pulls) {
    const state = p.merged
      ? "MERGED"
      : p.state === "closed"
        ? "CLOSED"
        : p.draft
          ? "DRAFT"
          : "OPEN";
    events.push({
      provider,
      repoFullName: binding.repoFullName,
      kind: "PR",
      ref: `PR #${p.number}`,
      title: p.title.slice(0, 240),
      url: p.htmlUrl || inferUrl(binding.repoFullName, "PR", `PR #${p.number}`),
      state,
      author: p.author,
      occurredAt: parseDateSafe(p.occurredAt),
      metadata: {
        number: p.number,
        headRef: p.headRef,
        baseRef: p.baseRef,
        draft: p.draft,
        merged: p.merged,
      },
    });
  }

  for (const b of branches) {
    events.push({
      provider,
      repoFullName: binding.repoFullName,
      kind: "BRANCH",
      ref: b.name.slice(0, 160),
      title: `分支 ${b.name}`.slice(0, 240),
      url: b.htmlUrl,
      state: "ACTIVE",
      author: "",
      occurredAt: (b.sha ? commitDateBySha.get(b.sha) : null) ?? null,
      metadata: {
        ...(b.sha ? { tipSha: b.sha } : {}),
        protected: b.isProtected,
      },
    });
  }

  for (const t of tags) {
    events.push({
      provider,
      repoFullName: binding.repoFullName,
      kind: "TAG",
      ref: t.name.slice(0, 160),
      title: `标签 ${t.name}`.slice(0, 240),
      url: t.htmlUrl,
      state: "CREATED",
      author: "",
      occurredAt: (t.sha ? commitDateBySha.get(t.sha) : null) ?? null,
      metadata: t.sha ? { sha: t.sha } : null,
    });
  }

  for (const r of releases) {
    const state = r.draft ? "DRAFT" : r.prerelease ? "PRERELEASE" : "PUBLISHED";
    events.push({
      provider,
      repoFullName: binding.repoFullName,
      kind: "RELEASE",
      ref: r.tagName.slice(0, 160),
      title: r.name.slice(0, 240),
      url: r.htmlUrl || inferUrl(binding.repoFullName, "RELEASE", r.tagName),
      state,
      author: r.author,
      occurredAt: parseDateSafe(r.occurredAt),
      metadata: {
        releaseId: r.id,
        tagName: r.tagName,
        draft: r.draft,
        prerelease: r.prerelease,
      },
    });
  }

  const ingested = await ingestNormalizedGitEventsToProject({
    projectId: binding.project.id,
    projectKey: binding.project.key,
    events,
    mode: "sync",
    actorForRealtime: actor,
    activitySourceLabel: isGitee ? "Gitee Sync" : "GitHub Sync",
    actorUserIdForLog: actor.userId || null,
    actorTypeForLog: actor.actorType,
    repoFullNameForSummary: binding.repoFullName,
  });

  await prisma.projectGitHubRepo.update({
    where: { id: binding.id },
    data: { lastSyncedAt: new Date() },
  });

  return {
    repoFullName: binding.repoFullName,
    scannedCommits: commits.length,
    scannedPrs: pulls.length,
    scannedBranches: branches.length,
    scannedTags: tags.length,
    scannedReleases: releases.length,
    totalEventsProcessed: ingested.totalEventsProcessed,
    newEventsCount: ingested.newEventsCount,
    updatedEventsCount: ingested.updatedEventsCount,
    unlinkedEventsCount: ingested.unlinkedEventsCount,
  };
}

/**
 * Processes an authenticated GitHub or Gitee Webhook delivery by ingesting ALL events into `GitEvent`.
 * Unattributed events are persisted cleanly and surfaced as unlinked; no regex matching or
 * automatic task status transitions are ever performed.
 */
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
      gitConfig: true,
    },
  });

  const config = project?.gitConfig ?? null;

  // Always verify signature BEFORE revealing whether project exists or webhook is enabled,
  // and NEVER write to the database on an unauthenticated request.
  if (!project || !config || !verifyGitWebhookSignature(headers, rawBody, config.webhookSecret)) {
    throw new PermissionError("Webhook 签名校验失败。", 401, "INVALID_WEBHOOK_SIGNATURE");
  }

  const detectedProvider = detectWebhookProvider(headers, body);
  const isGitee = detectedProvider === "GITEE";
  const ghEvent = (headers.get("x-github-event") ?? "").toLowerCase();
  const giteeEvent = (headers.get("x-gitee-event") ?? "").toLowerCase();
  const isGiteePing = (headers.get("x-gitee-ping") ?? "").toLowerCase() === "true" || giteeEvent === "ping";
  const repoFullName = isGitee ? extractGiteeRepoFullName(body) : extractRepoFullName(body);

  // Touch bound repo timestamp on valid incoming webhook (including ping)
  if (repoFullName) {
    await prisma.projectGitHubRepo
      .updateMany({
        where: { projectId: project.id, provider: detectedProvider, repoFullName },
        data: { lastSyncedAt: new Date() },
      })
      .catch(() => {
        // best-effort timestamp refresh
      });
  }

  if (ghEvent === "ping" || isGiteePing) {
    return {
      processed: true,
      provider: detectedProvider,
      event: "ping",
      totalEventsProcessed: 0,
      newEventsCount: 0,
      updatedEventsCount: 0,
    };
  }

  if (!config.enabled) {
    return {
      processed: false,
      reason: "该项目已暂停 Webhook 接收",
      totalEventsProcessed: 0,
      newEventsCount: 0,
      updatedEventsCount: 0,
    };
  }

  const events = parseGitWebhookEvents(headers, body);
  if (events.length === 0) {
    return {
      processed: true,
      provider: detectedProvider,
      totalEventsProcessed: 0,
      newEventsCount: 0,
      updatedEventsCount: 0,
    };
  }

  const label = isGitee ? "Gitee Webhook" : "GitHub Webhook";
  const syntheticActor: ActorContext = {
    userId: "",
    email: "webhook@orbit.dev",
    name: label,
    title: label,
    avatarColor: isGitee ? "#c71d23" : "#0ea5e9",
    role: "ADMIN",
    dailyCapacityHours: 8,
    actorType: "AGENT",
    tokenName: label,
    scopes: ["read", "write"],
    onlyAssignedToSelf: false,
    allowedProjectIds: [project.id],
  };

  const ingested = await ingestNormalizedGitEventsToProject({
    projectId: project.id,
    projectKey: project.key,
    events,
    mode: "webhook",
    actorForRealtime: syntheticActor,
    activitySourceLabel: label,
    actorUserIdForLog: null,
    actorTypeForLog: "AGENT",
    repoFullNameForSummary: repoFullName || undefined,
  });

  return {
    processed: true,
    provider: detectedProvider,
    totalEventsProcessed: ingested.totalEventsProcessed,
    newEventsCount: ingested.newEventsCount,
    updatedEventsCount: ingested.updatedEventsCount,
    unlinkedEventsCount: ingested.unlinkedEventsCount,
  };
}

function normalizeManualGitEvent(
  raw: ManualGitEventInput,
  actor: ActorContext,
  boundRepos: { repoFullName: string; provider?: string }[]
): NormalizedGitEvent {
  const safeUrl = sanitizeHttpUrl(raw.url);
  const parsedFromUrl = safeUrl ? parseHostingEventUrl(safeUrl) : {};

  const kind = normalizeGitKind(raw.kind, parsedFromUrl.kind ?? "COMMIT");
  const rawRef = (raw.ref ?? parsedFromUrl.ref ?? "").trim();
  if (!rawRef) {
    throw new AppError(
      "请提供 Git 动作的引用标识（ref，如 Commit SHA、PR 编号、分支名或标签名）或合法的 GitHub / Gitee 链接。",
      400,
      "INVALID_GIT_REF"
    );
  }
  const normalizedRef = normalizeGitRef(kind, rawRef);
  const fullSha = normalizedRef.fullSha ?? parsedFromUrl.fullSha;

  const singleBoundRepo = boundRepos.length === 1 ? boundRepos[0] : null;
  const repoFullName = (
    raw.repoFullName?.trim() ||
    parsedFromUrl.repoFullName ||
    singleBoundRepo?.repoFullName ||
    ""
  ).slice(0, 150);

  const matchedBoundRepo = repoFullName
    ? boundRepos.find((r) => r.repoFullName.toLowerCase() === repoFullName.toLowerCase())
    : undefined;
  const matchedBoundProvider: HostingProvider =
    matchedBoundRepo?.provider === "GITEE" ? "GITEE" : "GITHUB";

  const provider: GitProvider =
    raw.provider === "GIT" || raw.provider === "GITHUB" || raw.provider === "GITEE"
      ? raw.provider
      : parsedFromUrl.provider
        ? parsedFromUrl.provider
        : safeUrl.includes("gitee.com")
          ? "GITEE"
          : safeUrl.includes("github.com")
            ? "GITHUB"
            : repoFullName
              ? matchedBoundRepo
                ? matchedBoundProvider
                : "GITHUB"
              : "GIT";

  const finalUrl =
    safeUrl ||
    (provider === "GITEE"
      ? inferGiteeEventUrl(repoFullName, kind, normalizedRef.ref, fullSha)
      : provider === "GITHUB"
        ? inferGitHubEventUrl(repoFullName, kind, normalizedRef.ref, fullSha)
        : "");

  const title = (raw.title?.trim() || `${kind} ${normalizedRef.ref}`).slice(0, 240);
  const state = (raw.state?.trim().toUpperCase() || defaultStateForKind(kind)).slice(0, 40);
  const author = (raw.author?.trim() || actor.name).slice(0, 100);
  const occurredAt = parseDateSafe(raw.occurredAt) ?? new Date();

  const mergedMetadata: Record<string, unknown> = {
    ...(raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)
      ? raw.metadata
      : {}),
    ...(fullSha ? { fullSha } : {}),
  };

  return {
    provider,
    repoFullName,
    kind,
    ref: normalizedRef.ref,
    title,
    url: finalUrl,
    state,
    author,
    occurredAt,
    metadata: Object.keys(mergedMetadata).length > 0 ? mergedMetadata : null,
  };
}

async function upsertSingleGitEventTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  projectId: string,
  ev: NormalizedGitEvent
) {
  // 1. Check exact key first
  const exact = await tx.gitEvent.findUnique({
    where: {
      projectId_provider_repoFullName_kind_ref: {
        projectId,
        provider: ev.provider,
        repoFullName: ev.repoFullName,
        kind: ev.kind,
        ref: ev.ref,
      },
    },
  });
  if (exact) {
    return tx.gitEvent.update({
      where: { id: exact.id },
      data: {
        title: ev.title || exact.title,
        url: ev.url || exact.url,
        state: ev.state || exact.state,
        author: ev.author || exact.author,
        ...(ev.metadata ? { metadataJson: JSON.stringify(ev.metadata) } : {}),
      },
    });
  }

  // 2. For commit-like refs (COMMIT / MERGE / REVERT), reuse any existing commit event with same repo + ref
  if (COMMIT_LIKE_KINDS.has(ev.kind)) {
    const existingCommit = await tx.gitEvent.findFirst({
      where: {
        projectId,
        repoFullName: ev.repoFullName,
        ref: ev.ref,
        kind: { in: ["COMMIT", "MERGE", "REVERT"] },
      },
      orderBy: { createdAt: "asc" },
    });
    if (existingCommit) {
      return tx.gitEvent.update({
        where: { id: existingCommit.id },
        data: {
          title: existingCommit.title || ev.title,
          url: existingCommit.url || ev.url,
          author: existingCommit.author || ev.author,
        },
      });
    }
  }

  // 3. Create new GitEvent
  return tx.gitEvent.create({
    data: {
      projectId,
      provider: ev.provider,
      repoFullName: ev.repoFullName,
      kind: ev.kind,
      ref: ev.ref,
      title: ev.title,
      url: ev.url,
      state: ev.state,
      author: ev.author,
      occurredAt: ev.occurredAt ?? new Date(),
      metadataJson: ev.metadata ? JSON.stringify(ev.metadata) : null,
    },
  });
}

/**
 * Explicitly links one or more Git events (existing `gitEventIds` and/or newly provided `events`)
 * to a Task. Supports unlimited multiple commits/PRs/branches/tags/releases per task,
 * works identically via Web UI REST API and MCP tools, and NEVER alters task status.
 */
export async function linkGitEventsToTask(
  actor: ActorContext,
  taskIdOrKey: string,
  input: {
    gitEventIds?: string[];
    events?: ManualGitEventInput[];
  }
): Promise<{
  task: { id: string; key: string; title: string };
  linkedEvents: TaskGitLinkItem[];
  newlyLinkedCount: number;
  totalTaskGitLinks: number;
}> {
  assertScope(actor, "write", "关联 Git 动作");

  const requestedIds = Array.from(
    new Set((input.gitEventIds ?? []).map((id) => id.trim()).filter(Boolean))
  );
  const manualEvents = input.events ?? [];

  if (requestedIds.length === 0 && manualEvents.length === 0) {
    throw new AppError(
      "请至少提供 1 条待关联的 Git 动作（gitEventIds 或 events）。",
      400,
      "EMPTY_GIT_LINK_INPUT"
    );
  }
  if (requestedIds.length + manualEvents.length > 100) {
    throw new AppError("单次最多关联 100 条 Git 动作。", 400, "TOO_MANY_GIT_LINKS");
  }

  const task = await prisma.task.findFirst({
    where: {
      OR: [{ id: taskIdOrKey }, { key: taskIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { projectId: { in: actor.allowedProjectIds } } : {}),
    },
    include: {
      project: {
        select: {
          id: true,
          key: true,
          githubRepos: {
            select: { repoFullName: true, provider: true },
            orderBy: { createdAt: "asc" },
          },
        },
      },
    },
  });

  if (!task) {
    throw new AppError(`任务不存在或无权访问（${taskIdOrKey}）。`, 404, "TASK_NOT_FOUND");
  }
  assertTaskWriteAccess(actor, task, "关联 Git 动作");

  const normalizedManual = manualEvents.map((ev) =>
    normalizeManualGitEvent(ev, actor, task.project.githubRepos)
  );

  const result = await prisma.$transaction(async (tx) => {
    const resolvedEventIds: string[] = [];

    if (requestedIds.length > 0) {
      const existingEvents = await tx.gitEvent.findMany({
        where: { id: { in: requestedIds }, projectId: task.projectId },
        select: { id: true },
      });
      if (existingEvents.length !== requestedIds.length) {
        throw new AppError(
          "部分指定的 Git 动作不存在或不属于当前任务所在项目。",
          404,
          "GIT_EVENT_NOT_FOUND"
        );
      }
      for (const e of existingEvents) resolvedEventIds.push(e.id);
    }

    for (const ev of normalizedManual) {
      const saved = await upsertSingleGitEventTx(tx, task.projectId, ev);
      resolvedEventIds.push(saved.id);
    }

    const uniqueEventIds = Array.from(new Set(resolvedEventIds));

    const alreadyLinked = await tx.taskGitLink.findMany({
      where: { taskId: task.id, gitEventId: { in: uniqueEventIds } },
      select: { gitEventId: true },
    });
    const alreadySet = new Set(alreadyLinked.map((l) => l.gitEventId));

    const toInsert = uniqueEventIds.filter((eid) => !alreadySet.has(eid));
    if (toInsert.length > 0) {
      await tx.taskGitLink.createMany({
        data: toInsert.map((gitEventId) => ({
          taskId: task.id,
          gitEventId,
          linkedByUserId: actor.userId || null,
          actorType: actor.actorType,
        })),
        skipDuplicates: true,
      });
    }

    const linkedRows = await tx.taskGitLink.findMany({
      where: { taskId: task.id, gitEventId: { in: uniqueEventIds } },
      orderBy: { createdAt: "desc" },
      include: {
        linkedByUser: { select: { id: true, name: true } },
        gitEvent: true,
      },
    });

    const totalTaskGitLinks = await tx.taskGitLink.count({ where: { taskId: task.id } });

    if (toInsert.length > 0) {
      const refPreview = linkedRows
        .filter((r) => toInsert.includes(r.gitEventId))
        .slice(0, 3)
        .map((r) => `${r.gitEvent.kind} ${r.gitEvent.ref}`)
        .join("、");
      const moreSuffix = toInsert.length > 3 ? ` 等 ${toInsert.length} 条` : "";
      const summary = `为 ${task.key} 关联了 Git 动作：${refPreview}${moreSuffix}`;

      await writeActivityLog(tx, actor, {
        projectId: task.projectId,
        taskId: task.id,
        action: "TASK_GIT_LINKED",
        summary,
      });
    }

    return {
      linkedEvents: linkedRows.map(formatTaskGitLinkItem),
      newlyLinkedCount: toInsert.length,
      totalTaskGitLinks,
    };
  });

  if (result.newlyLinkedCount > 0) {
    const summary = `为 ${task.key} 关联了 ${result.newlyLinkedCount} 条 Git 动作`;
    emitRealtime(actor, {
      projectId: task.projectId,
      taskId: task.id,
      summary,
      realtimeType: "TASK_UPDATED",
    });
  }

  return {
    task: { id: task.id, key: task.key, title: task.title },
    ...result,
  };
}

/**
 * Removes the explicit attribution between a Task and a GitEvent.
 * The GitEvent itself is preserved in the project and automatically returns to "unlinked"
 * if no other tasks remain attached to it.
 */
export async function unlinkGitEventFromTask(
  actor: ActorContext,
  taskIdOrKey: string,
  target: {
    gitEventId?: string;
    linkId?: string;
    ref?: string;
    kind?: string;
    repoFullName?: string;
  }
): Promise<{
  unlinked: boolean;
  taskId: string;
  taskKey: string;
  gitEventId: string;
  remainingTaskCountForEvent: number;
}> {
  assertScope(actor, "write", "解除 Git 动作关联");

  const task = await prisma.task.findFirst({
    where: {
      OR: [{ id: taskIdOrKey }, { key: taskIdOrKey.toUpperCase() }],
      ...(actor.allowedProjectIds ? { projectId: { in: actor.allowedProjectIds } } : {}),
    },
    select: { id: true, key: true, projectId: true, assigneeId: true, creatorId: true },
  });
  if (!task) {
    throw new AppError(`任务不存在或无权访问（${taskIdOrKey}）。`, 404, "TASK_NOT_FOUND");
  }
  assertTaskWriteAccess(actor, task, "解除 Git 动作关联");

  const gitEventId = target.gitEventId?.trim();
  const linkId = target.linkId?.trim();
  const rawRef = target.ref?.trim();

  if (!gitEventId && !linkId && !rawRef) {
    throw new AppError(
      "解除关联需提供 gitEventId、linkId 或 ref 中的至少一项。",
      400,
      "INVALID_UNLINK_TARGET"
    );
  }

  const outcome = await prisma.$transaction(async (tx) => {
    let link = null;

    if (linkId) {
      link = await tx.taskGitLink.findFirst({
        where: { id: linkId, taskId: task.id },
        include: { gitEvent: true },
      });
    } else if (gitEventId) {
      link = await tx.taskGitLink.findUnique({
        where: { taskId_gitEventId: { taskId: task.id, gitEventId } },
        include: { gitEvent: true },
      });
    } else if (rawRef) {
      const normalizedKind = target.kind ? normalizeGitKind(target.kind) : undefined;
      const candidateRefs = new Set<string>([rawRef]);
      if (/^[0-9a-f]{7,40}$/i.test(rawRef)) {
        candidateRefs.add(rawRef.toLowerCase().slice(0, 7));
      }
      const prMatch = /^(?:pr\s*#?|#)?(\d+)$/i.exec(rawRef);
      if (prMatch) {
        candidateRefs.add(`PR #${prMatch[1]}`);
      }

      const matches = await tx.taskGitLink.findMany({
        where: {
          taskId: task.id,
          gitEvent: {
            ref: { in: Array.from(candidateRefs) },
            ...(normalizedKind ? { kind: normalizedKind } : {}),
            ...(target.repoFullName?.trim()
              ? { repoFullName: { equals: target.repoFullName.trim(), mode: "insensitive" } }
              : {}),
          },
        },
        include: { gitEvent: true },
      });

      if (matches.length > 1) {
        throw new AppError(
          `任务 ${task.key} 下存在多条匹配引用「${rawRef}」的 Git 动作，请指定 gitEventId 或补充 repoFullName / kind。`,
          409,
          "AMBIGUOUS_GIT_LINK"
        );
      }
      link = matches[0] ?? null;
    }

    if (!link) {
      throw new AppError("未找到对应的任务 Git 动作关联记录。", 404, "GIT_LINK_NOT_FOUND");
    }

    await tx.taskGitLink.delete({ where: { id: link.id } });
    const remaining = await tx.taskGitLink.count({ where: { gitEventId: link.gitEventId } });

    const summary = `解除了 ${task.key} 与 ${link.gitEvent.kind} ${link.gitEvent.ref} 的关联`;
    await writeActivityLog(tx, actor, {
      projectId: task.projectId,
      taskId: task.id,
      action: "TASK_GIT_UNLINKED",
      summary,
    });

    return {
      gitEventId: link.gitEventId,
      remainingTaskCountForEvent: remaining,
      summary,
    };
  });

  emitRealtime(actor, {
    projectId: task.projectId,
    taskId: task.id,
    summary: outcome.summary,
    realtimeType: "TASK_UPDATED",
  });

  return {
    unlinked: true,
    taskId: task.id,
    taskKey: task.key,
    gitEventId: outcome.gitEventId,
    remainingTaskCountForEvent: outcome.remainingTaskCountForEvent,
  };
}

/**
 * Records a Git action directly in a project (and optionally attributes it to 0, 1, or multiple tasks).
 * Powers the frontend "手动录入 Git 动作" dialog so Web UI capabilities strictly cover MCP capabilities.
 */
export async function recordProjectGitEvent(
  actor: ActorContext,
  projectIdOrKey: string,
  input: ManualGitEventInput & { taskIds?: string[] }
): Promise<{ event: GitEventItem }> {
  assertScope(actor, "write", "录入 Git 动作");
  const project = await resolveProjectForGit(actor, projectIdOrKey);

  const boundRepos = await prisma.projectGitHubRepo.findMany({
    where: { projectId: project.id },
    select: { repoFullName: true, provider: true },
    orderBy: { createdAt: "asc" },
  });
  const normalized = normalizeManualGitEvent(input, actor, boundRepos);

  const requestedTaskIds = Array.from(
    new Set((input.taskIds ?? []).map((id) => id.trim()).filter(Boolean))
  );

  const savedEvent = await prisma.$transaction(async (tx) => {
    const tasks =
      requestedTaskIds.length > 0
        ? await tx.task.findMany({
            where: { id: { in: requestedTaskIds }, projectId: project.id },
            select: { id: true, key: true, projectId: true, assigneeId: true, creatorId: true },
          })
        : [];

    if (tasks.length !== requestedTaskIds.length) {
      throw new AppError("部分目标任务不存在或不属于当前项目。", 404, "TASK_NOT_FOUND");
    }
    for (const t of tasks) {
      assertTaskWriteAccess(actor, t, "关联 Git 动作");
    }

    const ev = await upsertSingleGitEventTx(tx, project.id, normalized);

    if (tasks.length > 0) {
      await tx.taskGitLink.createMany({
        data: tasks.map((t) => ({
          taskId: t.id,
          gitEventId: ev.id,
          linkedByUserId: actor.userId || null,
          actorType: actor.actorType,
        })),
        skipDuplicates: true,
      });
    }

    const taskSuffix =
      tasks.length > 0 ? ` 并归属至 ${tasks.map((t) => t.key).join("、")}` : "（暂未归属任务）";
    await writeActivityLog(tx, actor, {
      projectId: project.id,
      taskId: tasks.length === 1 ? tasks[0].id : null,
      action: tasks.length > 0 ? "TASK_GIT_LINKED" : "GIT_EVENT_RECORDED",
      summary: `录入了 ${ev.kind} ${ev.ref}「${ev.title}」${taskSuffix}`,
    });

    return tx.gitEvent.findUniqueOrThrow({
      where: { id: ev.id },
      include: {
        taskLinks: {
          orderBy: { createdAt: "asc" },
          include: {
            task: {
              select: {
                id: true,
                key: true,
                title: true,
                status: { select: { name: true, color: true, category: true } },
              },
            },
          },
        },
      },
    });
  });

  emitRealtime(actor, {
    projectId: project.id,
    summary: `更新了项目 ${project.key} 的 Git 动作 ${savedEvent.ref}`,
    realtimeType: "PROJECT_UPDATED",
  });

  return { event: formatGitEventItem(savedEvent) };
}
