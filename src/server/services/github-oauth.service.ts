import crypto from "crypto";
import { assertServerOnly } from "@/server/guard";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";
import type {
  GitHubConnectionSummary,
  GitHubDeviceFlowPollPayload,
  GitHubDeviceFlowStartPayload,
  GitHubRemoteRepoItem,
} from "@/shared/types/orbit";

assertServerOnly("@/server/services/github-oauth.service");

/**
 * Orbit 官方默认 GitHub OAuth App Client ID（仅用于公开的 RFC 8628 Device Flow，不包含任何 Client Secret）。
 * 管理员亦可随时通过环境变量 `ORBIT_GITHUB_OAUTH_CLIENT_ID` 覆盖为自建 GitHub OAuth App。
 */
export const DEFAULT_GITHUB_OAUTH_CLIENT_ID = "Ov23lirxA7NnAC0pS4e4";

export const GITHUB_OAUTH_SCOPES = "repo admin:repo_hook";

const GITHUB_WEB_BASE = "https://github.com";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "Orbit-Collab",
};
const FETCH_TIMEOUT_MS = 15_000;
const MAX_PENDING_DEVICE_FLOWS = 200;

interface PendingGitHubDeviceFlow {
  flowId: string;
  userId: string;
  clientId: string;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  intervalSec: number;
  expiresAtMs: number;
  nextAllowedPollMs: number;
}

const globalForGitHubDevice = globalThis as unknown as {
  orbitGitHubDeviceFlows: Map<string, PendingGitHubDeviceFlow> | undefined;
};

function getDeviceFlowStore(): Map<string, PendingGitHubDeviceFlow> {
  if (!globalForGitHubDevice.orbitGitHubDeviceFlows) {
    globalForGitHubDevice.orbitGitHubDeviceFlows = new Map();
  }
  return globalForGitHubDevice.orbitGitHubDeviceFlows;
}

export function clearGitHubDeviceFlowsForTests(): void {
  globalForGitHubDevice.orbitGitHubDeviceFlows?.clear();
}

function pruneDeviceFlows(now: number): void {
  const store = getDeviceFlowStore();
  for (const [id, flow] of store.entries()) {
    if (flow.expiresAtMs <= now) {
      store.delete(id);
    }
  }
  while (store.size >= MAX_PENDING_DEVICE_FLOWS) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function getGitHubOAuthClientId(): string {
  const configured = process.env.ORBIT_GITHUB_OAUTH_CLIENT_ID?.trim();
  if (configured) {
    const lower = configured.toLowerCase();
    if (lower === "disabled" || lower === "none" || lower === "false") {
      return "";
    }
    return configured;
  }
  return DEFAULT_GITHUB_OAUTH_CLIENT_ID;
}

export function isGitHubOAuthConfigured(): boolean {
  return Boolean(getGitHubOAuthClientId());
}

export function assertHumanAdminForGitHub(actor: ActorContext, actionLabel: string): void {
  if (actor.role !== "ADMIN" || actor.actorType !== "HUMAN") {
    throw new PermissionError(
      `${actionLabel}仅支持管理员在网页端人工操作。`,
      403,
      "HUMAN_ONLY_OPERATION"
    );
  }
}

export function sanitizeGitHubHttpUrl(raw: unknown): string {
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
 * Strictly validates `owner/repo` format to prevent path traversal or URL injection.
 */
export function parseGitHubRepoFullName(fullName: string): {
  owner: string;
  repo: string;
  fullName: string;
} {
  const trimmed = fullName.trim();
  const match = /^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))\/([a-zA-Z0-9._-]{1,100})$/.exec(trimmed);
  if (!match) {
    throw new AppError(
      "GitHub 仓库名称格式无效，应为 owner/repo（例如 acme/web-app）。",
      400,
      "INVALID_GITHUB_REPO"
    );
  }
  const owner = match[1];
  const repo = match[2];
  if (repo === "." || repo === ".." || repo.includes("..")) {
    throw new AppError("GitHub 仓库名称包含非法路径片段。", 400, "INVALID_GITHUB_REPO");
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

/**
 * Returns true if `origin` appears to be a publicly routable HTTP(S) origin that GitHub can deliver webhooks to.
 */
export function isPublicWebhookOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "::" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".lan")
    ) {
      return false;
    }

    // Reject IPv4 private / loopback / link-local ranges
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (
        a === 127 ||
        a === 10 ||
        a === 0 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)
      ) {
        return false;
      }
    }

    // Reject IPv6 ULA / link-local
    if (host.includes(":") && (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80"))) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout<T>(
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
    throw new AppError(`无法连接 GitHub 服务（${msg}），请检查服务器出网状态。`, 502, "GITHUB_UNREACHABLE");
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

function mapGitHubApiError(status: number, body: { message?: string } | undefined, fallback: string): AppError {
  const detail = typeof body?.message === "string" && body.message.trim() ? body.message.trim() : "";
  if (status === 401) {
    return new AppError(
      "GitHub 授权令牌已失效或已被撤销，请重新点击「连接 GitHub」授权。",
      409,
      "GITHUB_TOKEN_INVALID"
    );
  }
  if (status === 403) {
    if (detail.toLowerCase().includes("rate limit")) {
      return new AppError("GitHub API 请求达到速率上限，请稍后再试。", 429, "GITHUB_RATE_LIMITED");
    }
    return new AppError(
      detail ? `GitHub 拒绝访问（${detail}），请确认账号具有该仓库权限。` : `${fallback}：权限不足。`,
      403,
      "GITHUB_FORBIDDEN"
    );
  }
  if (status === 404) {
    return new AppError(
      `${fallback}：仓库不存在或当前 GitHub 账号无访问权限。`,
      404,
      "GITHUB_NOT_FOUND"
    );
  }
  return new AppError(detail ? `${fallback}：${detail}` : fallback, status >= 400 && status < 500 ? status : 502, "GITHUB_API_ERROR");
}

function formatConnectionSummary(conn: {
  id: string;
  githubUserId: number;
  login: string;
  name: string;
  avatarUrl: string;
  profileUrl: string;
  scopes: string;
  connectedAt: Date;
  connectedBy?: { id: string; name: string } | null;
}): GitHubConnectionSummary {
  return {
    id: conn.id,
    githubUserId: conn.githubUserId,
    login: conn.login,
    name: conn.name,
    avatarUrl: conn.avatarUrl,
    profileUrl: conn.profileUrl,
    scopes: conn.scopes
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    connectedAt: conn.connectedAt.toISOString(),
    connectedBy: conn.connectedBy ? { id: conn.connectedBy.id, name: conn.connectedBy.name } : null,
  };
}

export async function getGitHubConnectionStatus(): Promise<{
  oauthConfigured: boolean;
  connection: GitHubConnectionSummary | null;
}> {
  const record = await prisma.gitHubConnection.findUnique({
    where: { singletonKey: "default" },
    include: {
      connectedBy: {
        select: { id: true, name: true },
      },
    },
  });

  return {
    oauthConfigured: isGitHubOAuthConfigured(),
    connection: record ? formatConnectionSummary(record) : null,
  };
}

export async function getActiveGitHubTokenOrThrow(): Promise<{
  token: string;
  connection: GitHubConnectionSummary;
}> {
  const record = await prisma.gitHubConnection.findUnique({
    where: { singletonKey: "default" },
    include: {
      connectedBy: {
        select: { id: true, name: true },
      },
    },
  });

  if (!record) {
    throw new AppError("当前工作区尚未连接 GitHub 账号，请先完成一键授权。", 400, "GITHUB_NOT_CONNECTED");
  }

  const token = decryptSecret(record.accessTokenEncrypted, "github-oauth-token");
  return {
    token,
    connection: formatConnectionSummary(record),
  };
}

export async function startGitHubDeviceFlow(
  actor: ActorContext
): Promise<GitHubDeviceFlowStartPayload> {
  assertHumanAdminForGitHub(actor, "发起 GitHub 一键授权");

  const clientId = getGitHubOAuthClientId();
  if (!clientId) {
    throw new AppError(
      "尚未配置 GitHub OAuth App Client ID（ORBIT_GITHUB_OAUTH_CLIENT_ID），配置后即可一键授权。",
      503,
      "GITHUB_OAUTH_NOT_CONFIGURED"
    );
  }

  const { ok, status, data } = await fetchJsonWithTimeout<{
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  }>(`${GITHUB_WEB_BASE}/login/device/code`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "Orbit-Collab",
    },
    body: JSON.stringify({
      client_id: clientId,
      scope: GITHUB_OAUTH_SCOPES,
    }),
  });

  if (!ok || data.error || !data.device_code || !data.user_code || !data.verification_uri) {
    const detail = data.error_description || data.error || `HTTP ${status}`;
    throw new AppError(
      `发起 GitHub 设备授权失败（${detail}），请确认 OAuth App 已开启 Enable Device Flow。`,
      502,
      "GITHUB_DEVICE_START_FAILED"
    );
  }

  const now = Date.now();
  pruneDeviceFlows(now);

  const expiresIn = Math.max(60, Math.min(Number(data.expires_in) || 900, 1800));
  const interval = Math.max(5, Math.min(Number(data.interval) || 5, 30));
  const flowId = crypto.randomUUID();
  const verificationUri =
    sanitizeGitHubHttpUrl(data.verification_uri) || `${GITHUB_WEB_BASE}/login/device`;

  getDeviceFlowStore().set(flowId, {
    flowId,
    userId: actor.userId,
    clientId,
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri,
    intervalSec: interval,
    expiresAtMs: now + expiresIn * 1000,
    nextAllowedPollMs: now + 1000,
  });

  return {
    flowId,
    userCode: data.user_code,
    verificationUri,
    expiresIn,
    interval,
  };
}

export async function pollGitHubDeviceFlow(
  actor: ActorContext,
  flowId: string
): Promise<GitHubDeviceFlowPollPayload> {
  assertHumanAdminForGitHub(actor, "轮询 GitHub 授权状态");

  const store = getDeviceFlowStore();
  const flow = store.get(flowId);
  if (!flow || flow.userId !== actor.userId) {
    return { status: "expired" };
  }

  const now = Date.now();
  if (now >= flow.expiresAtMs) {
    store.delete(flowId);
    return { status: "expired" };
  }

  if (now < flow.nextAllowedPollMs) {
    return { status: "pending", interval: flow.intervalSec };
  }
  flow.nextAllowedPollMs = now + flow.intervalSec * 1000;

  const { ok, status, data } = await fetchJsonWithTimeout<{
    access_token?: string;
    token_type?: string;
    scope?: string;
    error?: string;
    error_description?: string;
    interval?: number;
  }>(`${GITHUB_WEB_BASE}/login/oauth/access_token`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "Orbit-Collab",
    },
    body: JSON.stringify({
      client_id: flow.clientId,
      device_code: flow.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });

  if (!ok) {
    throw new AppError(`查询 GitHub 授权状态失败（HTTP ${status}）。`, 502, "GITHUB_DEVICE_POLL_FAILED");
  }

  if (data.error === "authorization_pending") {
    return { status: "pending", interval: flow.intervalSec };
  }
  if (data.error === "slow_down") {
    const nextInterval = Math.max(flow.intervalSec + 5, Number(data.interval) || flow.intervalSec + 5);
    flow.intervalSec = Math.min(nextInterval, 30);
    flow.nextAllowedPollMs = Date.now() + flow.intervalSec * 1000;
    return { status: "pending", interval: flow.intervalSec };
  }
  if (data.error === "expired_token" || data.error === "incorrect_device_code") {
    store.delete(flowId);
    return { status: "expired" };
  }
  if (data.error === "access_denied") {
    store.delete(flowId);
    return { status: "denied" };
  }
  if (data.error || !data.access_token) {
    store.delete(flowId);
    throw new AppError(
      data.error_description || data.error || "GitHub 授权未返回有效令牌。",
      502,
      "GITHUB_DEVICE_POLL_FAILED"
    );
  }

  const accessToken = data.access_token;
  const userRes = await fetchJsonWithTimeout<{
    id?: number;
    login?: string;
    name?: string | null;
    avatar_url?: string;
    html_url?: string;
    message?: string;
  }>(`${GITHUB_API_BASE}/user`, {
    method: "GET",
    headers: {
      ...GITHUB_API_HEADERS,
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!userRes.ok || !userRes.data?.id || !userRes.data?.login) {
    throw mapGitHubApiError(userRes.status, userRes.data, "读取 GitHub 账号信息失败");
  }

  const scopesHeader = userRes.headers.get("x-oauth-scopes") || data.scope || GITHUB_OAUTH_SCOPES;
  const encrypted = encryptSecret(accessToken, "github-oauth-token");

  const saved = await prisma.gitHubConnection.upsert({
    where: { singletonKey: "default" },
    update: {
      githubUserId: userRes.data.id,
      login: userRes.data.login,
      name: (userRes.data.name || userRes.data.login).slice(0, 120),
      avatarUrl: sanitizeGitHubHttpUrl(userRes.data.avatar_url),
      profileUrl: sanitizeGitHubHttpUrl(userRes.data.html_url),
      scopes: scopesHeader.slice(0, 300),
      accessTokenEncrypted: encrypted,
      connectedByUserId: actor.userId,
      connectedAt: new Date(),
    },
    create: {
      singletonKey: "default",
      githubUserId: userRes.data.id,
      login: userRes.data.login,
      name: (userRes.data.name || userRes.data.login).slice(0, 120),
      avatarUrl: sanitizeGitHubHttpUrl(userRes.data.avatar_url),
      profileUrl: sanitizeGitHubHttpUrl(userRes.data.html_url),
      scopes: scopesHeader.slice(0, 300),
      accessTokenEncrypted: encrypted,
      connectedByUserId: actor.userId,
      connectedAt: new Date(),
    },
    include: {
      connectedBy: {
        select: { id: true, name: true },
      },
    },
  });

  store.delete(flowId);

  await prisma.activityLog.create({
    data: {
      actorUserId: actor.userId,
      actorType: "HUMAN",
      action: "GITHUB_CONNECTED",
      summary: `${actor.name} 已通过一键授权连接 GitHub 账号 @${saved.login}`,
    },
  });

  return {
    status: "connected",
    connection: formatConnectionSummary(saved),
  };
}

export async function disconnectGitHub(actor: ActorContext): Promise<{ disconnected: boolean }> {
  assertHumanAdminForGitHub(actor, "断开 GitHub 授权连接");

  const existing = await prisma.gitHubConnection.findUnique({
    where: { singletonKey: "default" },
    select: { login: true },
  });

  await prisma.gitHubConnection.deleteMany({
    where: { singletonKey: "default" },
  });

  if (existing) {
    await prisma.activityLog.create({
      data: {
        actorUserId: actor.userId,
        actorType: "HUMAN",
        action: "GITHUB_DISCONNECTED",
        summary: `${actor.name} 已断开 GitHub 账号 @${existing.login} 的授权连接`,
      },
    });
  }

  return { disconnected: true };
}

interface GitHubApiRepo {
  id: number;
  name: string;
  full_name: string;
  owner?: { login?: string };
  html_url?: string;
  description?: string | null;
  private?: boolean;
  default_branch?: string;
  updated_at?: string;
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    pull?: boolean;
  };
}

export async function listGitHubRemoteRepos(
  actor: ActorContext,
  options?: { query?: string; page?: number }
): Promise<{ repos: GitHubRemoteRepoItem[]; hasMore: boolean }> {
  assertHumanAdminForGitHub(actor, "查看 GitHub 仓库列表");
  const { token } = await getActiveGitHubTokenOrThrow();

  const page = Math.max(1, Math.min(Number(options?.page) || 1, 20));
  const url = `${GITHUB_API_BASE}/user/repos?sort=updated&direction=desc&per_page=100&page=${page}&affiliation=owner,collaborator,organization_member`;
  const res = await fetchJsonWithTimeout<GitHubApiRepo[] | { message?: string }>(url, {
    method: "GET",
    headers: {
      ...GITHUB_API_HEADERS,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok || !Array.isArray(res.data)) {
    throw mapGitHubApiError(
      res.status,
      Array.isArray(res.data) ? undefined : res.data,
      "拉取 GitHub 仓库列表失败"
    );
  }

  const q = (options?.query ?? "").trim().toLowerCase();
  const mapped: GitHubRemoteRepoItem[] = res.data
    .filter((r) => Boolean(r && r.full_name))
    .map((r) => ({
      id: r.id,
      owner: r.owner?.login || r.full_name.split("/")[0] || "",
      name: r.name,
      fullName: r.full_name,
      htmlUrl: sanitizeGitHubHttpUrl(r.html_url),
      description: (r.description ?? "").slice(0, 200),
      isPrivate: Boolean(r.private),
      defaultBranch: r.default_branch || "main",
      canAdminHooks: Boolean(r.permissions?.admin),
      updatedAt: r.updated_at || "",
    }));

  const filtered = q
    ? mapped.filter(
        (r) => r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)
      )
    : mapped;

  return {
    repos: filtered,
    hasMore: res.data.length === 100,
  };
}

export async function fetchGitHubRepoMetadata(
  token: string,
  repoFullName: string
): Promise<GitHubRemoteRepoItem> {
  const { owner, repo } = parseGitHubRepoFullName(repoFullName);
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const res = await fetchJsonWithTimeout<GitHubApiRepo & { message?: string }>(url, {
    method: "GET",
    headers: {
      ...GITHUB_API_HEADERS,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok || !res.data?.id || !res.data?.full_name) {
    throw mapGitHubApiError(res.status, res.data, "读取 GitHub 仓库详情失败");
  }

  return {
    id: res.data.id,
    owner: res.data.owner?.login || owner,
    name: res.data.name || repo,
    fullName: res.data.full_name,
    htmlUrl: sanitizeGitHubHttpUrl(res.data.html_url),
    description: (res.data.description ?? "").slice(0, 200),
    isPrivate: Boolean(res.data.private),
    defaultBranch: res.data.default_branch || "main",
    canAdminHooks: Boolean(res.data.permissions?.admin),
    updatedAt: res.data.updated_at || "",
  };
}

interface GitHubHookResponse {
  id?: number;
  active?: boolean;
  events?: string[];
  config?: {
    url?: string;
    content_type?: string;
  };
  message?: string;
}

/**
 * Automatically creates or updates the Orbit GitHub Webhook on the given repository.
 */
export async function upsertGitHubRepoWebhook(
  token: string,
  repoFullName: string,
  webhookUrl: string,
  secret: string,
  existingHookId?: number | null
): Promise<{ hookId: number }> {
  const { owner, repo } = parseGitHubRepoFullName(repoFullName);
  const hooksBase = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/hooks`;

  const desiredConfig = {
    url: webhookUrl,
    content_type: "json",
    secret,
    insecure_ssl: "0",
  };
  const desiredEvents = ["push", "pull_request"];

  // 1. If we already tracked a remote hook ID, try updating it in-place first
  if (existingHookId) {
    const patchRes = await fetchJsonWithTimeout<GitHubHookResponse>(
      `${hooksBase}/${existingHookId}`,
      {
        method: "PATCH",
        headers: {
          ...GITHUB_API_HEADERS,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          active: true,
          events: desiredEvents,
          config: desiredConfig,
        }),
      }
    );
    if (patchRes.ok && patchRes.data?.id) {
      return { hookId: patchRes.data.id };
    }
    if (patchRes.status !== 404) {
      throw mapGitHubApiError(patchRes.status, patchRes.data, "更新仓库 Webhook 失败");
    }
  }

  // 2. Check if a webhook pointing to the same Orbit URL already exists on GitHub
  const listRes = await fetchJsonWithTimeout<GitHubHookResponse[] | { message?: string }>(
    `${hooksBase}?per_page=100`,
    {
      method: "GET",
      headers: {
        ...GITHUB_API_HEADERS,
        Authorization: `Bearer ${token}`,
      },
    }
  );
  if (!listRes.ok) {
    throw mapGitHubApiError(
      listRes.status,
      Array.isArray(listRes.data) ? undefined : listRes.data,
      "读取仓库 Webhook 权限失败（需仓库 Admin 权限）"
    );
  }

  if (Array.isArray(listRes.data)) {
    const existing = listRes.data.find((h) => h.config?.url === webhookUrl && typeof h.id === "number");
    if (existing?.id) {
      const patchRes = await fetchJsonWithTimeout<GitHubHookResponse>(`${hooksBase}/${existing.id}`, {
        method: "PATCH",
        headers: {
          ...GITHUB_API_HEADERS,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          active: true,
          events: desiredEvents,
          config: desiredConfig,
        }),
      });
      if (!patchRes.ok || !patchRes.data?.id) {
        throw mapGitHubApiError(patchRes.status, patchRes.data, "更新已有仓库 Webhook 失败");
      }
      return { hookId: patchRes.data.id };
    }
  }

  // 3. Create new webhook
  const createRes = await fetchJsonWithTimeout<GitHubHookResponse>(hooksBase, {
    method: "POST",
    headers: {
      ...GITHUB_API_HEADERS,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "web",
      active: true,
      events: desiredEvents,
      config: desiredConfig,
    }),
  });

  if (!createRes.ok || !createRes.data?.id) {
    throw mapGitHubApiError(createRes.status, createRes.data, "自动创建 GitHub Webhook 失败");
  }

  return { hookId: createRes.data.id };
}

export async function deleteGitHubRepoWebhook(
  token: string,
  repoFullName: string,
  hookId: number
): Promise<void> {
  const { owner, repo } = parseGitHubRepoFullName(repoFullName);
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/hooks/${hookId}`;
  const res = await fetchJsonWithTimeout<{ message?: string }>(url, {
    method: "DELETE",
    headers: {
      ...GITHUB_API_HEADERS,
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok && res.status !== 404) {
    throw mapGitHubApiError(res.status, res.data, "删除远端 GitHub Webhook 失败");
  }
}

export interface GitHubRecentCommitDto {
  sha: string;
  message: string;
  htmlUrl: string;
  author: string;
}

export interface GitHubRecentPrDto {
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  state: string;
  draft: boolean;
  merged: boolean;
  headRef: string;
  author: string;
}

/**
 * Fetches recent commits on the default branch and recent pull requests for manual/local sync.
 */
export async function fetchGitHubRepoRecentActivity(
  token: string,
  repoFullName: string,
  defaultBranch: string
): Promise<{ commits: GitHubRecentCommitDto[]; pulls: GitHubRecentPrDto[] }> {
  const { owner, repo } = parseGitHubRepoFullName(repoFullName);
  const repoBase = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const authHeaders = {
    ...GITHUB_API_HEADERS,
    Authorization: `Bearer ${token}`,
  };

  const [commitsRes, pullsRes] = await Promise.all([
    fetchJsonWithTimeout<
      | {
          sha?: string;
          html_url?: string;
          commit?: { message?: string; author?: { name?: string } };
          author?: { login?: string } | null;
        }[]
      | { message?: string }
    >(`${repoBase}/commits?sha=${encodeURIComponent(defaultBranch || "main")}&per_page=30`, {
      method: "GET",
      headers: authHeaders,
    }),
    fetchJsonWithTimeout<
      | {
          number?: number;
          title?: string;
          body?: string | null;
          html_url?: string;
          state?: string;
          draft?: boolean;
          merged_at?: string | null;
          head?: { ref?: string };
          user?: { login?: string } | null;
        }[]
      | { message?: string }
    >(`${repoBase}/pulls?state=all&sort=updated&direction=desc&per_page=30`, {
      method: "GET",
      headers: authHeaders,
    }),
  ]);

  // Empty repositories return 409 on /commits — treat gracefully as empty commits
  let commits: GitHubRecentCommitDto[] = [];
  if (commitsRes.ok && Array.isArray(commitsRes.data)) {
    commits = commitsRes.data
      .filter((c) => Boolean(c?.sha))
      .map((c) => ({
        sha: String(c.sha),
        message: String(c.commit?.message ?? "").trim(),
        htmlUrl: sanitizeGitHubHttpUrl(c.html_url),
        author: String(c.author?.login ?? c.commit?.author?.name ?? "Developer").slice(0, 100),
      }));
  } else if (commitsRes.status !== 409) {
    throw mapGitHubApiError(
      commitsRes.status,
      Array.isArray(commitsRes.data) ? undefined : commitsRes.data,
      "拉取仓库最近 Commit 失败"
    );
  }

  if (!pullsRes.ok || !Array.isArray(pullsRes.data)) {
    throw mapGitHubApiError(
      pullsRes.status,
      Array.isArray(pullsRes.data) ? undefined : pullsRes.data,
      "拉取仓库最近 Pull Request 失败"
    );
  }

  const pulls: GitHubRecentPrDto[] = pullsRes.data
    .filter((p) => typeof p?.number === "number")
    .map((p) => ({
      number: p.number!,
      title: String(p.title ?? `PR #${p.number}`),
      body: String(p.body ?? ""),
      htmlUrl: sanitizeGitHubHttpUrl(p.html_url),
      state: String(p.state ?? "open").toLowerCase(),
      draft: Boolean(p.draft),
      merged: Boolean(p.merged_at),
      headRef: String(p.head?.ref ?? ""),
      author: String(p.user?.login ?? "Developer").slice(0, 100),
    }));

  return { commits, pulls };
}
