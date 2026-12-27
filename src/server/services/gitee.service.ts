import crypto from "crypto";
import { assertServerOnly } from "@/server/guard";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";
import type {
  GiteeConnectionSummary,
  GitHubRemoteRepoItem,
} from "@/shared/types/orbit";
import type {
  GitHubRecentCommitDto,
  GitHubRecentPrDto,
  GitHubRepoBranchDto,
  GitHubRepoReleaseDto,
  GitHubRepoTagDto,
} from "./github-oauth.service";

assertServerOnly("@/server/services/gitee.service");

const GITEE_WEB_BASE = "https://gitee.com";
const GITEE_API_BASE = "https://gitee.com/api/v5";
const GITEE_OAUTH_SCOPES = "user_info projects pull_requests hook";
const FETCH_TIMEOUT_MS = 15_000;
const MAX_PENDING_OAUTH_STATES = 100;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

interface PendingGiteeOAuthState {
  state: string;
  userId: string;
  redirectUri: string;
  expiresAtMs: number;
}

const globalForGiteeOAuth = globalThis as unknown as {
  orbitGiteeOAuthStates: Map<string, PendingGiteeOAuthState> | undefined;
  orbitGiteeInFlightRefresh: Promise<string | null> | undefined;
};

function getOAuthStateStore(): Map<string, PendingGiteeOAuthState> {
  if (!globalForGiteeOAuth.orbitGiteeOAuthStates) {
    globalForGiteeOAuth.orbitGiteeOAuthStates = new Map();
  }
  return globalForGiteeOAuth.orbitGiteeOAuthStates;
}

function pruneOAuthStates(now: number): void {
  const store = getOAuthStateStore();
  for (const [k, v] of store.entries()) {
    if (v.expiresAtMs <= now) store.delete(k);
  }
  while (store.size >= MAX_PENDING_OAUTH_STATES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function getGiteeOAuthCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.ORBIT_GITEE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.ORBIT_GITEE_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) return null;
  if (["disabled", "none", "false"].includes(clientId.toLowerCase())) return null;
  return { clientId, clientSecret };
}

export function isGiteeOAuthConfigured(): boolean {
  return Boolean(getGiteeOAuthCredentials());
}

export function assertHumanAdminForGitee(actor: ActorContext, actionLabel: string): void {
  if (actor.role !== "ADMIN" || actor.actorType !== "HUMAN") {
    throw new PermissionError(
      `${actionLabel}仅支持管理员在网页端人工操作。`,
      403,
      "HUMAN_ONLY_OPERATION"
    );
  }
}

export function sanitizeGiteeHttpUrl(raw: unknown): string {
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

function cleanGiteeRepoWebUrl(rawHtmlUrl: unknown, fullName: string): string {
  const safe = sanitizeGiteeHttpUrl(rawHtmlUrl);
  if (safe) {
    return safe.replace(/\.git$/i, "");
  }
  return `${GITEE_WEB_BASE}/${fullName}`;
}

/**
 * Validates and normalizes a Gitee repository identifier (`owner/repo` or full `https://gitee.com/owner/repo(.git)` URL).
 * Gitee allows underscores, dots, and hyphens in both namespace and repository path slugs.
 */
export function parseGiteeRepoFullName(rawInput: string): {
  owner: string;
  repo: string;
  fullName: string;
} {
  let candidate = rawInput.trim();
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const u = new URL(candidate);
      if (u.hostname.toLowerCase().endsWith("gitee.com")) {
        const segs = u.pathname.split("/").filter(Boolean);
        if (segs.length >= 2) {
          candidate = `${segs[0]}/${segs[1]}`;
        }
      }
    } catch {
      // fall through to regex validation
    }
  } else if (candidate.startsWith("git@gitee.com:")) {
    candidate = candidate.slice("git@gitee.com:".length);
  }
  candidate = candidate.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");

  const match = /^([a-zA-Z0-9][a-zA-Z0-9._-]{0,99})\/([a-zA-Z0-9._-]{1,100})$/.exec(candidate);
  if (!match) {
    throw new AppError(
      "Gitee 仓库名称格式无效，应为 owner/repo（例如 acme-cn/orbit-engine）或完整 Gitee 仓库链接。",
      400,
      "INVALID_GITEE_REPO"
    );
  }
  const owner = match[1];
  const repo = match[2];
  if (
    owner === "." ||
    owner === ".." ||
    owner.includes("..") ||
    repo === "." ||
    repo === ".." ||
    repo.includes("..")
  ) {
    throw new AppError("Gitee 仓库名称包含非法路径片段。", 400, "INVALID_GITEE_REPO");
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

interface GiteeApiRepo {
  id: number;
  name?: string;
  path?: string;
  full_name?: string;
  human_name?: string;
  namespace?: { path?: string; name?: string };
  owner?: { login?: string };
  html_url?: string;
  description?: string | null;
  private?: boolean;
  public?: boolean;
  internal?: boolean;
  default_branch?: string;
  updated_at?: string;
  permission?: {
    admin?: boolean;
    push?: boolean;
    pull?: boolean;
  };
}

function extractCanonicalGiteeSlug(r: GiteeApiRepo): { owner: string; repo: string; fullName: string } | null {
  if (r.namespace?.path && r.path) {
    try {
      return parseGiteeRepoFullName(`${r.namespace.path}/${r.path}`);
    } catch {
      // try fallback
    }
  }
  if (r.html_url) {
    try {
      return parseGiteeRepoFullName(r.html_url);
    } catch {
      // try fallback
    }
  }
  if (r.full_name) {
    try {
      return parseGiteeRepoFullName(r.full_name);
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchGiteeJson<T>(
  url: string,
  init: RequestInit
): Promise<{ status: number; ok: boolean; data: T; headers: Headers }> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "网络请求异常";
    throw new AppError(`无法连接 Gitee 服务（${msg}），请检查服务器出网状态。`, 502, "GITEE_UNREACHABLE");
  }

  let data: unknown = {};
  const text = await response.text();
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 200) };
    }
  }

  return {
    status: response.status,
    ok: response.ok,
    data: data as T,
    headers: response.headers,
  };
}

function mapGiteeApiError(
  status: number,
  body: { message?: string; error?: string; error_description?: string } | undefined,
  fallback: string
): AppError {
  const detail = (
    body?.error_description ||
    body?.message ||
    body?.error ||
    ""
  )
    .toString()
    .trim();

  if (status === 401) {
    return new AppError(
      "Gitee 私人令牌或授权已失效，请重新点击「连接 Gitee」更新令牌。",
      409,
      "GITEE_TOKEN_INVALID"
    );
  }
  if (status === 403) {
    if (detail.toLowerCase().includes("rate limit") || detail.includes("限流")) {
      return new AppError("Gitee API 请求达到速率上限，请稍后再试。", 429, "GITEE_RATE_LIMITED");
    }
    return new AppError(
      detail
        ? `Gitee 拒绝访问（${detail}），请确认私人令牌勾选了 projects、pull_requests、hook 权限。`
        : `${fallback}：权限不足。`,
      403,
      "GITEE_FORBIDDEN"
    );
  }
  if (status === 404) {
    return new AppError(
      `${fallback}：仓库不存在或当前 Gitee 账号无访问权限。`,
      404,
      "GITEE_NOT_FOUND"
    );
  }
  return new AppError(
    detail ? `${fallback}：${detail}` : fallback,
    status >= 400 && status < 500 ? status : 502,
    "GITEE_API_ERROR"
  );
}

function formatGiteeConnectionSummary(conn: {
  id: string;
  giteeUserId: number;
  login: string;
  name: string;
  avatarUrl: string;
  profileUrl: string;
  scopes: string;
  authMethod: string;
  connectedAt: Date;
  connectedBy?: { id: string; name: string } | null;
}): GiteeConnectionSummary {
  return {
    id: conn.id,
    giteeUserId: conn.giteeUserId,
    login: conn.login,
    name: conn.name,
    avatarUrl: conn.avatarUrl,
    profileUrl: conn.profileUrl,
    scopes: conn.scopes
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    authMethod: conn.authMethod === "OAUTH" ? "OAUTH" : "PAT",
    connectedAt: conn.connectedAt.toISOString(),
    connectedBy: conn.connectedBy ? { id: conn.connectedBy.id, name: conn.connectedBy.name } : null,
  };
}

export async function getGiteeConnectionStatus(): Promise<{
  oauthConfigured: boolean;
  connection: GiteeConnectionSummary | null;
}> {
  const record = await prisma.giteeConnection.findUnique({
    where: { singletonKey: "default" },
    include: {
      connectedBy: { select: { id: true, name: true } },
    },
  });

  return {
    oauthConfigured: isGiteeOAuthConfigured(),
    connection: record ? formatGiteeConnectionSummary(record) : null,
  };
}

async function fetchAndSaveGiteeUser(params: {
  actorUserId: string;
  actorName: string;
  accessToken: string;
  refreshToken?: string | null;
  expiresInSec?: number | null;
  scopes: string;
  authMethod: "PAT" | "OAUTH";
}): Promise<GiteeConnectionSummary> {
  const userRes = await fetchGiteeJson<{
    id?: number;
    login?: string;
    name?: string | null;
    avatar_url?: string;
    html_url?: string;
    message?: string;
  }>(`${GITEE_API_BASE}/user`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${params.accessToken}`,
      "User-Agent": "Orbit-Collab",
    },
  });

  if (!userRes.ok || !userRes.data?.id || !userRes.data?.login) {
    throw mapGiteeApiError(userRes.status, userRes.data, "校验 Gitee 账号信息失败");
  }

  const accessEncrypted = encryptSecret(params.accessToken, "gitee-access-token");
  const refreshEncrypted = params.refreshToken
    ? encryptSecret(params.refreshToken, "gitee-refresh-token")
    : null;
  const tokenExpiresAt =
    params.expiresInSec && params.expiresInSec > 0
      ? new Date(Date.now() + params.expiresInSec * 1000)
      : null;
  const cleanProfile =
    sanitizeGiteeHttpUrl(userRes.data.html_url) || `${GITEE_WEB_BASE}/${userRes.data.login}`;

  const saved = await prisma.giteeConnection.upsert({
    where: { singletonKey: "default" },
    update: {
      giteeUserId: userRes.data.id,
      login: userRes.data.login,
      name: (userRes.data.name || userRes.data.login).slice(0, 120),
      avatarUrl: sanitizeGiteeHttpUrl(userRes.data.avatar_url),
      profileUrl: cleanProfile,
      scopes: params.scopes.slice(0, 300),
      authMethod: params.authMethod,
      accessTokenEncrypted: accessEncrypted,
      refreshTokenEncrypted: refreshEncrypted,
      tokenExpiresAt,
      connectedByUserId: params.actorUserId,
      connectedAt: new Date(),
    },
    create: {
      singletonKey: "default",
      giteeUserId: userRes.data.id,
      login: userRes.data.login,
      name: (userRes.data.name || userRes.data.login).slice(0, 120),
      avatarUrl: sanitizeGiteeHttpUrl(userRes.data.avatar_url),
      profileUrl: cleanProfile,
      scopes: params.scopes.slice(0, 300),
      authMethod: params.authMethod,
      accessTokenEncrypted: accessEncrypted,
      refreshTokenEncrypted: refreshEncrypted,
      tokenExpiresAt,
      connectedByUserId: params.actorUserId,
      connectedAt: new Date(),
    },
    include: {
      connectedBy: { select: { id: true, name: true } },
    },
  });

  await prisma.activityLog.create({
    data: {
      actorUserId: params.actorUserId,
      actorType: "HUMAN",
      action: "GITEE_CONNECTED",
      summary: `${params.actorName} 已连接 Gitee 账号 @${saved.login}（${
        params.authMethod === "OAUTH" ? "OAuth 授权" : "私人令牌"
      }）`,
    },
  });

  return formatGiteeConnectionSummary(saved);
}

/**
 * Connects a Gitee account immediately using a Personal Access Token (PAT),
 * encrypted at rest with AES-256-GCM (zero `.env` OAuth App setup required).
 */
export async function connectGiteeWithPat(
  actor: ActorContext,
  rawAccessToken: string
): Promise<GiteeConnectionSummary> {
  assertHumanAdminForGitee(actor, "连接 Gitee 账号");
  const trimmed = rawAccessToken.trim();
  if (!trimmed || trimmed.length < 16 || trimmed.length > 256 || /\s/.test(trimmed)) {
    throw new AppError("请输入有效的 Gitee 私人令牌（Personal Access Token）。", 400, "INVALID_GITEE_PAT");
  }

  return fetchAndSaveGiteeUser({
    actorUserId: actor.userId,
    actorName: actor.name,
    accessToken: trimmed,
    scopes: GITEE_OAUTH_SCOPES,
    authMethod: "PAT",
  });
}

export function startGiteeOAuthAuthorizeUrl(actor: ActorContext, publicOrigin: string): string {
  assertHumanAdminForGitee(actor, "发起 Gitee OAuth 授权");
  const creds = getGiteeOAuthCredentials();
  if (!creds) {
    throw new AppError(
      "尚未配置 Gitee OAuth 应用（ORBIT_GITEE_CLIENT_ID / ORBIT_GITEE_CLIENT_SECRET），请直接使用 Gitee 私人令牌连接。",
      503,
      "GITEE_OAUTH_NOT_CONFIGURED"
    );
  }

  const now = Date.now();
  pruneOAuthStates(now);
  const state = crypto.randomBytes(24).toString("base64url");
  const redirectUri = `${publicOrigin.replace(/\/+$/, "")}/api/integrations/gitee/oauth/callback`;

  getOAuthStateStore().set(state, {
    state,
    userId: actor.userId,
    redirectUri,
    expiresAtMs: now + OAUTH_STATE_TTL_MS,
  });

  const authUrl = new URL(`${GITEE_WEB_BASE}/oauth/authorize`);
  authUrl.searchParams.set("client_id", creds.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GITEE_OAUTH_SCOPES);
  authUrl.searchParams.set("state", state);
  return authUrl.toString();
}

export async function completeGiteeOAuthCallback(
  actor: ActorContext,
  code: string,
  state: string
): Promise<GiteeConnectionSummary> {
  assertHumanAdminForGitee(actor, "完成 Gitee OAuth 授权");
  const creds = getGiteeOAuthCredentials();
  if (!creds) {
    throw new AppError("尚未配置 Gitee OAuth 应用凭据。", 503, "GITEE_OAUTH_NOT_CONFIGURED");
  }

  const store = getOAuthStateStore();
  const pending = store.get(state);
  store.delete(state);
  if (!pending || pending.userId !== actor.userId || pending.expiresAtMs <= Date.now()) {
    throw new AppError("Gitee OAuth 授权状态已过期或不匹配，请重新发起授权。", 400, "INVALID_OAUTH_STATE");
  }

  const formBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    redirect_uri: pending.redirectUri,
  });

  const tokenRes = await fetchGiteeJson<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  }>(`${GITEE_WEB_BASE}/oauth/token`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "Orbit-Collab",
    },
    body: formBody.toString(),
  });

  if (!tokenRes.ok || !tokenRes.data?.access_token) {
    throw mapGiteeApiError(tokenRes.status, tokenRes.data, "换取 Gitee OAuth 令牌失败");
  }

  return fetchAndSaveGiteeUser({
    actorUserId: actor.userId,
    actorName: actor.name,
    accessToken: tokenRes.data.access_token,
    refreshToken: tokenRes.data.refresh_token ?? null,
    expiresInSec: tokenRes.data.expires_in ?? null,
    scopes: tokenRes.data.scope || GITEE_OAUTH_SCOPES,
    authMethod: "OAUTH",
  });
}

export async function getActiveGiteeTokenOrThrow(): Promise<{
  token: string;
  connection: GiteeConnectionSummary;
}> {
  const record = await prisma.giteeConnection.findUnique({
    where: { singletonKey: "default" },
    include: {
      connectedBy: { select: { id: true, name: true } },
    },
  });

  if (!record) {
    throw new AppError("当前工作区尚未连接 Gitee 账号，请先连接 Gitee 私人令牌或 OAuth。", 400, "GITEE_NOT_CONNECTED");
  }

  let token = decryptSecret(record.accessTokenEncrypted, "gitee-access-token");

  // Auto-refresh OAuth2 access_token when within 5 minutes of expiry (deduplicated across concurrent callers)
  if (
    record.authMethod === "OAUTH" &&
    record.tokenExpiresAt &&
    record.refreshTokenEncrypted &&
    record.tokenExpiresAt.getTime() - Date.now() < 5 * 60_000
  ) {
    if (!globalForGiteeOAuth.orbitGiteeInFlightRefresh) {
      const encryptedRt = record.refreshTokenEncrypted;
      const recordId = record.id;
      const prevExpiresAt = record.tokenExpiresAt;
      globalForGiteeOAuth.orbitGiteeInFlightRefresh = (async (): Promise<string | null> => {
        try {
          const refreshToken = decryptSecret(encryptedRt, "gitee-refresh-token");
          const creds = getGiteeOAuthCredentials();
          const formParams = new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: refreshToken,
            ...(creds
              ? { client_id: creds.clientId, client_secret: creds.clientSecret }
              : {}),
          });
          const refreshRes = await fetchGiteeJson<{
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
          }>(`${GITEE_WEB_BASE}/oauth/token`, {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/x-www-form-urlencoded",
              "User-Agent": "Orbit-Collab",
            },
            body: formParams.toString(),
          });
          if (refreshRes.ok && refreshRes.data?.access_token) {
            const nextToken = refreshRes.data.access_token;
            await prisma.giteeConnection.update({
              where: { id: recordId },
              data: {
                accessTokenEncrypted: encryptSecret(nextToken, "gitee-access-token"),
                refreshTokenEncrypted: refreshRes.data.refresh_token
                  ? encryptSecret(refreshRes.data.refresh_token, "gitee-refresh-token")
                  : encryptedRt,
                tokenExpiresAt: refreshRes.data.expires_in
                  ? new Date(Date.now() + refreshRes.data.expires_in * 1000)
                  : prevExpiresAt,
              },
            });
            return nextToken;
          }
          return null;
        } catch {
          return null;
        } finally {
          globalForGiteeOAuth.orbitGiteeInFlightRefresh = undefined;
        }
      })();
    }

    const refreshed = await globalForGiteeOAuth.orbitGiteeInFlightRefresh;
    if (refreshed) {
      token = refreshed;
    }
  }

  return {
    token,
    connection: formatGiteeConnectionSummary(record),
  };
}

export async function disconnectGitee(actor: ActorContext): Promise<{ disconnected: boolean }> {
  assertHumanAdminForGitee(actor, "断开 Gitee 账号连接");

  const existing = await prisma.giteeConnection.findUnique({
    where: { singletonKey: "default" },
    select: { login: true },
  });

  await prisma.giteeConnection.deleteMany({
    where: { singletonKey: "default" },
  });

  if (existing) {
    await prisma.activityLog.create({
      data: {
        actorUserId: actor.userId,
        actorType: "HUMAN",
        action: "GITEE_DISCONNECTED",
        summary: `${actor.name} 已断开 Gitee 账号 @${existing.login} 的连接`,
      },
    });
  }

  return { disconnected: true };
}

function giteeAuthHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "Orbit-Collab",
  };
}

export async function listGiteeRemoteRepos(
  actor: ActorContext,
  options?: { query?: string; page?: number }
): Promise<{ repos: GitHubRemoteRepoItem[]; hasMore: boolean }> {
  assertHumanAdminForGitee(actor, "查看 Gitee 仓库列表");
  const { token } = await getActiveGiteeTokenOrThrow();

  const page = Math.max(1, Math.min(Number(options?.page) || 1, 20));
  const q = (options?.query ?? "").trim();
  const qParam = q ? `&q=${encodeURIComponent(q)}` : "";
  const url = `${GITEE_API_BASE}/user/repos?sort=updated&direction=desc&per_page=100&page=${page}&affiliation=owner,collaborator,organization_member${qParam}`;

  const res = await fetchGiteeJson<GiteeApiRepo[] | { message?: string }>(url, {
    method: "GET",
    headers: giteeAuthHeaders(token),
  });

  if (!res.ok || !Array.isArray(res.data)) {
    throw mapGiteeApiError(
      res.status,
      Array.isArray(res.data) ? undefined : res.data,
      "拉取 Gitee 仓库列表失败"
    );
  }

  const mapped: GitHubRemoteRepoItem[] = [];
  for (const r of res.data) {
    if (!r) continue;
    const slug = extractCanonicalGiteeSlug(r);
    if (!slug) continue;
    const humanLabel =
      r.human_name && r.human_name.replace(/\s+/g, "") !== slug.fullName
        ? `${r.human_name}${r.description ? ` · ${r.description}` : ""}`
        : r.description ?? "";
    const isPrivate = Boolean(r.private || r.internal || r.public === false);

    mapped.push({
      id: Number(r.id) || 0,
      owner: slug.owner,
      name: slug.repo,
      fullName: slug.fullName,
      htmlUrl: cleanGiteeRepoWebUrl(r.html_url, slug.fullName),
      description: humanLabel.slice(0, 200),
      isPrivate,
      defaultBranch: r.default_branch || "master",
      canAdminHooks: r.permission ? Boolean(r.permission.admin) : true,
      updatedAt: r.updated_at || "",
    });
  }

  const qLower = q.toLowerCase();
  const filtered = qLower
    ? mapped.filter(
        (r) => r.fullName.toLowerCase().includes(qLower) || r.description.toLowerCase().includes(qLower)
      )
    : mapped;

  return {
    repos: filtered,
    hasMore: res.data.length === 100,
  };
}

export async function fetchGiteeRepoMetadata(
  token: string,
  repoFullName: string
): Promise<GitHubRemoteRepoItem> {
  const { owner, repo } = parseGiteeRepoFullName(repoFullName);
  const url = `${GITEE_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const res = await fetchGiteeJson<GiteeApiRepo & { message?: string }>(url, {
    method: "GET",
    headers: giteeAuthHeaders(token),
  });

  if (!res.ok || !res.data?.id) {
    throw mapGiteeApiError(res.status, res.data, "读取 Gitee 仓库详情失败");
  }

  const slug = extractCanonicalGiteeSlug(res.data) ?? {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
  };
  const isPrivate = Boolean(res.data.private || res.data.internal || res.data.public === false);

  return {
    id: res.data.id,
    owner: slug.owner,
    name: slug.repo,
    fullName: slug.fullName,
    htmlUrl: cleanGiteeRepoWebUrl(res.data.html_url, slug.fullName),
    description: (res.data.description ?? res.data.human_name ?? "").slice(0, 200),
    isPrivate,
    defaultBranch: res.data.default_branch || "master",
    canAdminHooks: res.data.permission ? Boolean(res.data.permission.admin) : true,
    updatedAt: res.data.updated_at || "",
  };
}

interface GiteeHookResponse {
  id?: number;
  url?: string;
  encryption_type?: number;
  push_events?: boolean;
  tag_push_events?: boolean;
  merge_requests_events?: boolean;
  message?: string;
}

/**
 * Automatically creates or updates the Orbit Webhook on a Gitee repository
 * using Gitee HMAC-SHA256 Signing Secret mode (`encryption_type: 1`).
 */
export async function upsertGiteeRepoWebhook(
  token: string,
  repoFullName: string,
  webhookUrl: string,
  secret: string,
  existingHookId?: number | null
): Promise<{ hookId: number }> {
  const { owner, repo } = parseGiteeRepoFullName(repoFullName);
  const hooksBase = `${GITEE_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/hooks`;

  const desiredPayload = {
    url: webhookUrl,
    encryption_type: 1, // 1 = HMAC-SHA256 signing key (X-Gitee-Timestamp + X-Gitee-Token)
    password: secret,
    push_events: true,
    tag_push_events: true,
    merge_requests_events: true,
    issues_events: false,
    note_events: false,
  };

  if (existingHookId) {
    const patchRes = await fetchGiteeJson<GiteeHookResponse>(`${hooksBase}/${existingHookId}`, {
      method: "PATCH",
      headers: {
        ...giteeAuthHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(desiredPayload),
    });
    if (patchRes.ok && patchRes.data?.id) {
      return { hookId: patchRes.data.id };
    }
    if (patchRes.status !== 404) {
      throw mapGiteeApiError(patchRes.status, patchRes.data, "更新 Gitee 仓库 WebHook 失败");
    }
  }

  const listRes = await fetchGiteeJson<GiteeHookResponse[] | { message?: string }>(
    `${hooksBase}?per_page=100`,
    {
      method: "GET",
      headers: giteeAuthHeaders(token),
    }
  );
  if (!listRes.ok) {
    throw mapGiteeApiError(
      listRes.status,
      Array.isArray(listRes.data) ? undefined : listRes.data,
      "读取 Gitee 仓库 WebHook 失败（需仓库管理员权限与 hook 令牌权限）"
    );
  }

  if (Array.isArray(listRes.data)) {
    const existing = listRes.data.find((h) => h.url === webhookUrl && typeof h.id === "number");
    if (existing?.id) {
      const patchRes = await fetchGiteeJson<GiteeHookResponse>(`${hooksBase}/${existing.id}`, {
        method: "PATCH",
        headers: {
          ...giteeAuthHeaders(token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(desiredPayload),
      });
      if (!patchRes.ok || !patchRes.data?.id) {
        throw mapGiteeApiError(patchRes.status, patchRes.data, "更新已有 Gitee WebHook 失败");
      }
      return { hookId: patchRes.data.id };
    }
  }

  const createRes = await fetchGiteeJson<GiteeHookResponse>(hooksBase, {
    method: "POST",
    headers: {
      ...giteeAuthHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(desiredPayload),
  });

  if (!createRes.ok || !createRes.data?.id) {
    throw mapGiteeApiError(createRes.status, createRes.data, "自动创建 Gitee WebHook 失败");
  }

  return { hookId: createRes.data.id };
}

export async function deleteGiteeRepoWebhook(
  token: string,
  repoFullName: string,
  hookId: number
): Promise<void> {
  const { owner, repo } = parseGiteeRepoFullName(repoFullName);
  const url = `${GITEE_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/hooks/${hookId}`;
  const res = await fetchGiteeJson<{ message?: string }>(url, {
    method: "DELETE",
    headers: giteeAuthHeaders(token),
  });
  if (!res.ok && res.status !== 404) {
    throw mapGiteeApiError(res.status, res.data, "删除远端 Gitee WebHook 失败");
  }
}

async function fetchPaginatedGiteeList<T>(
  baseUrl: string,
  headers: Record<string, string>,
  options: { maxPages: number; errorLabel: string; allowEmptyNotFound?: boolean }
): Promise<T[]> {
  const results: T[] = [];
  const sep = baseUrl.includes("?") ? "&" : "?";

  for (let page = 1; page <= options.maxPages; page += 1) {
    const res = await fetchGiteeJson<T[] | { message?: string }>(
      `${baseUrl}${sep}per_page=100&page=${page}`,
      {
        method: "GET",
        headers,
      }
    );

    if (options.allowEmptyNotFound && (res.status === 404 || res.status === 409)) {
      return results;
    }
    if (!res.ok || !Array.isArray(res.data)) {
      throw mapGiteeApiError(
        res.status,
        Array.isArray(res.data) ? undefined : res.data,
        options.errorLabel
      );
    }

    results.push(...res.data);
    if (res.data.length < 100) {
      break;
    }
  }

  return results;
}

/**
 * Fetches full Gitee repository activity (commits across default & active branches, PRs, branches, tags, releases)
 * via Gitee OpenAPI v5.
 */
export async function fetchGiteeRepoRecentActivity(
  token: string,
  repoFullName: string,
  defaultBranch: string
): Promise<{
  commits: GitHubRecentCommitDto[];
  pulls: GitHubRecentPrDto[];
  branches: GitHubRepoBranchDto[];
  tags: GitHubRepoTagDto[];
  releases: GitHubRepoReleaseDto[];
}> {
  const { owner, repo } = parseGiteeRepoFullName(repoFullName);
  const repoBase = `${GITEE_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const repoWebBase = `${GITEE_WEB_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const authHeaders = giteeAuthHeaders(token);
  const primaryBranch = defaultBranch || "master";

  type RawCommit = {
    sha?: string;
    html_url?: string;
    parents?: unknown[];
    commit?: {
      message?: string;
      author?: { name?: string; date?: string };
      committer?: { date?: string };
    };
    author?: { login?: string; name?: string } | null;
  };
  type RawPull = {
    number?: number;
    title?: string;
    body?: string | null;
    html_url?: string;
    state?: string;
    draft?: boolean;
    merged_at?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
    head?: { ref?: string };
    base?: { ref?: string };
    user?: { login?: string; name?: string } | null;
  };
  type RawBranch = {
    name?: string;
    protected?: boolean;
    commit?: { sha?: string };
  };
  type RawTag = {
    name?: string;
    commit?: { sha?: string };
  };
  type RawRelease = {
    id?: number;
    tag_name?: string;
    name?: string | null;
    prerelease?: boolean;
    created_at?: string | null;
    author?: { login?: string; name?: string } | null;
  };

  const [rawDefaultCommits, rawPulls, rawBranches, rawTags, rawReleases] = await Promise.all([
    fetchPaginatedGiteeList<RawCommit>(
      `${repoBase}/commits?sha=${encodeURIComponent(primaryBranch)}`,
      authHeaders,
      { maxPages: 10, errorLabel: "拉取 Gitee 仓库 Commit 记录失败", allowEmptyNotFound: true }
    ),
    fetchPaginatedGiteeList<RawPull>(
      `${repoBase}/pulls?state=all&sort=updated&direction=desc`,
      authHeaders,
      { maxPages: 10, errorLabel: "拉取 Gitee Pull Request 失败", allowEmptyNotFound: true }
    ),
    fetchPaginatedGiteeList<RawBranch>(`${repoBase}/branches`, authHeaders, {
      maxPages: 5,
      errorLabel: "拉取 Gitee 分支列表失败",
      allowEmptyNotFound: true,
    }),
    fetchPaginatedGiteeList<RawTag>(`${repoBase}/tags`, authHeaders, {
      maxPages: 5,
      errorLabel: "拉取 Gitee 标签列表失败",
      allowEmptyNotFound: true,
    }),
    fetchPaginatedGiteeList<RawRelease>(`${repoBase}/releases`, authHeaders, {
      maxPages: 5,
      errorLabel: "拉取 Gitee Release 列表失败",
      allowEmptyNotFound: true,
    }),
  ]);

  const commitsBySha = new Map<string, GitHubRecentCommitDto>();
  const addCommit = (c: RawCommit, branchName?: string) => {
    if (!c?.sha) return;
    const sha = String(c.sha);
    if (commitsBySha.has(sha)) return;
    commitsBySha.set(sha, {
      sha,
      message: String(c.commit?.message ?? "").trim(),
      htmlUrl: sanitizeGiteeHttpUrl(c.html_url) || `${repoWebBase}/commit/${encodeURIComponent(sha)}`,
      author: String(
        c.author?.login ?? c.author?.name ?? c.commit?.author?.name ?? "Developer"
      ).slice(0, 100),
      occurredAt: c.commit?.author?.date ?? c.commit?.committer?.date ?? null,
      parentCount: Array.isArray(c.parents) ? c.parents.length : 1,
      branch: branchName,
    });
  };

  for (const c of rawDefaultCommits) {
    addCommit(c, primaryBranch);
  }

  const branches: GitHubRepoBranchDto[] = rawBranches
    .filter((b) => Boolean(b?.name))
    .map((b) => {
      const name = String(b.name);
      return {
        name,
        sha: String(b.commit?.sha ?? ""),
        isProtected: Boolean(b.protected),
        htmlUrl: `${repoWebBase}/tree/${encodeURIComponent(name)}`,
      };
    });

  const extraBranches = branches
    .filter((b) => b.name !== primaryBranch && b.sha && !commitsBySha.has(b.sha))
    .slice(0, 10);
  if (extraBranches.length > 0) {
    const extraResults = await Promise.all(
      extraBranches.map(async (b) => {
        try {
          const list = await fetchPaginatedGiteeList<RawCommit>(
            `${repoBase}/commits?sha=${encodeURIComponent(b.name)}`,
            authHeaders,
            { maxPages: 1, errorLabel: `拉取分支 ${b.name} 提交失败`, allowEmptyNotFound: true }
          );
          return { branch: b.name, list };
        } catch {
          return { branch: b.name, list: [] as RawCommit[] };
        }
      })
    );
    for (const item of extraResults) {
      for (const c of item.list) {
        addCommit(c, item.branch);
      }
    }
  }

  const pulls: GitHubRecentPrDto[] = rawPulls
    .filter((p) => typeof p?.number === "number")
    .map((p) => {
      const rawState = String(p.state ?? "open").toLowerCase();
      const merged = Boolean(p.merged_at) || rawState === "merged";
      return {
        number: p.number!,
        title: String(p.title ?? `PR #${p.number}`),
        body: String(p.body ?? ""),
        htmlUrl:
          sanitizeGiteeHttpUrl(p.html_url) || `${repoWebBase}/pulls/${encodeURIComponent(String(p.number))}`,
        state: rawState,
        draft: Boolean(p.draft),
        merged,
        headRef: String(p.head?.ref ?? ""),
        baseRef: String(p.base?.ref ?? ""),
        author: String(p.user?.login ?? p.user?.name ?? "Developer").slice(0, 100),
        occurredAt: p.merged_at ?? p.updated_at ?? p.created_at ?? null,
      };
    });

  const tags: GitHubRepoTagDto[] = rawTags
    .filter((t) => Boolean(t?.name))
    .map((t) => {
      const name = String(t.name);
      return {
        name,
        sha: String(t.commit?.sha ?? ""),
        htmlUrl: `${repoWebBase}/releases/tag/${encodeURIComponent(name)}`,
      };
    });

  const releases: GitHubRepoReleaseDto[] = rawReleases
    .filter((r) => Boolean(r?.tag_name || typeof r?.id === "number"))
    .map((r) => {
      const tagName = String(r.tag_name ?? `release-${r.id}`);
      return {
        id: Number(r.id ?? 0),
        tagName,
        name: String(r.name || tagName).trim(),
        htmlUrl: `${repoWebBase}/releases/tag/${encodeURIComponent(tagName)}`,
        draft: false,
        prerelease: Boolean(r.prerelease),
        author: String(r.author?.login ?? r.author?.name ?? "Developer").slice(0, 100),
        occurredAt: r.created_at ?? null,
      };
    });

  return {
    commits: Array.from(commitsBySha.values()),
    pulls,
    branches,
    tags,
    releases,
  };
}
