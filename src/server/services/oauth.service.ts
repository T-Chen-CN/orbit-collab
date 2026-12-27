import crypto from "crypto";
import { normalizeTokenScopes } from "@/server/auth/permissions";
import { hashMcpToken } from "@/server/auth/session";
import { ActorContext, AppError, PermissionError, UserRole } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { safeJsonParse } from "@/shared/utils";
import { emitRealtime, writeActivityLog } from "./activity.service";

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const REFRESH_TOKEN_SLIDING_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days sliding window
const REFRESH_TOKEN_MAX_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000; // 90 days absolute ceiling
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const STALE_CLIENT_PRUNE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_OAUTH_CLIENTS = 2000;
const S256_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

const DEFAULT_DESKTOP_SCHEMES = [
  "cursor",
  "vscode",
  "vscode-insiders",
  "antigravity",
  "claude",
  "windsurf",
  "zed",
  "trae",
  "jetbrains",
];

export class OAuthProtocolError extends AppError {
  oauthError: string;

  constructor(oauthError: string, description: string, status = 400) {
    super(description, status, oauthError.toUpperCase());
    this.oauthError = oauthError;
  }
}

function getAllowedDesktopSchemes(): Set<string> {
  const extra = (process.env.ORBIT_OAUTH_EXTRA_SCHEMES ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase().replace(/:$/, ""))
    .filter((s) => /^[a-z][a-z0-9+.-]*$/.test(s));
  return new Set([...DEFAULT_DESKTOP_SCHEMES, ...extra]);
}

function getAllowedExternalRedirectHosts(): string[] {
  return (process.env.ORBIT_OAUTH_ALLOWED_REDIRECT_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
}

function hostMatchesAllowlist(hostname: string, allowlist: string[]): boolean {
  const h = hostname.toLowerCase();
  for (const rawRule of allowlist) {
    const rule = rawRule.startsWith("*.") ? rawRule.slice(1) : rawRule;
    if (rule.startsWith(".")) {
      const suffix = rule.slice(1);
      if (h === suffix || h.endsWith(rule)) return true;
    } else if (h === rule) {
      return true;
    }
  }
  return false;
}

export function isExternalHttpsRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    return parsed.protocol === "https:" && Boolean(parsed.hostname) && !isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function getPublicOrigin(request: Request): string {
  const configured = process.env.ORBIT_PUBLIC_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin.replace(/\/+$/, "");
    } catch {
      return configured.replace(/\/+$/, "");
    }
  }

  // Only honor forwarded headers when behind an explicitly trusted reverse proxy.
  // Use the rightmost entry appended by the trusted edge proxy rather than client-spoofable leftmost values.
  if (process.env.ORBIT_TRUST_PROXY === "true") {
    const forwardedProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")
      .pop()
      ?.trim()
      .toLowerCase();
    const forwardedHost = request.headers
      .get("x-forwarded-host")
      ?.split(",")
      .pop()
      ?.trim();
    const allowedHosts = (process.env.ORBIT_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    if (
      (forwardedProto === "http" || forwardedProto === "https") &&
      forwardedHost &&
      /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(forwardedHost) &&
      (allowedHosts.length === 0 || allowedHosts.includes(forwardedHost.toLowerCase()))
    ) {
      return `${forwardedProto}://${forwardedHost}`;
    }
  }

  return new URL(request.url).origin.replace(/\/+$/, "");
}

export function computePkceS256Challenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

export function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  if (!verifier || !expectedChallenge) return false;
  // RFC 7636 verifier length bounds: 43..128 characters
  if (verifier.length < 43 || verifier.length > 128) return false;
  const computed = computePkceS256Challenge(verifier);
  const a = Buffer.from(computed);
  const b = Buffer.from(expectedChallenge);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Policy 3A:
 * - Rejects fragment components (including bare trailing `#`) per OAuth 2.1 §2.3.1.
 * - Allows loopback HTTP (`localhost`, `127.0.0.1`, `[::1]`) & allowlisted desktop IDE schemes.
 * - Allows external `https://` callbacks by default for web AI clients (Claude.ai, ChatGPT, Dify, etc.);
 *   if `ORBIT_OAUTH_ALLOWED_REDIRECT_HOSTS` is configured, restricts external HTTPS hosts to that allowlist.
 */
export function isValidRedirectUri(uri: string): boolean {
  if (!uri || uri.length > 2048 || uri.includes("#")) return false;
  try {
    const parsed = new URL(uri);
    if (parsed.hash) return false;

    if (parsed.protocol === "https:") {
      if (!parsed.hostname) return false;
      if (isLoopbackHost(parsed.hostname)) return true;
      const allowlist = getAllowedExternalRedirectHosts();
      if (allowlist.length > 0) {
        return hostMatchesAllowlist(parsed.hostname, allowlist);
      }
      return true;
    }
    if (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) {
      return true;
    }

    const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
    return getAllowedDesktopSchemes().has(scheme);
  } catch {
    return false;
  }
}

function normalizeLoopbackPath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

/**
 * Matches a requested redirect_uri against registered redirect_uris:
 * - Exact string match always passes.
 * - Per RFC 8252 §7.3 & OAuth 2.1 §9.7.1, loopback URIs (localhost / 127.0.0.1 / [::1])
 *   match regardless of ephemeral port when protocol and path match.
 * - External HTTPS URIs and custom desktop schemes remain strictly exact-matched.
 */
export function matchesRegisteredRedirectUri(
  registeredUris: string[],
  requestedUri: string
): boolean {
  if (!requestedUri || !isValidRedirectUri(requestedUri)) return false;
  if (registeredUris.includes(requestedUri)) return true;

  let reqUrl: URL;
  try {
    reqUrl = new URL(requestedUri);
  } catch {
    return false;
  }

  if (
    (reqUrl.protocol !== "http:" && reqUrl.protocol !== "https:") ||
    !isLoopbackHost(reqUrl.hostname)
  ) {
    return false;
  }

  const reqPath = normalizeLoopbackPath(reqUrl.pathname);
  for (const reg of registeredUris) {
    try {
      const regUrl = new URL(reg);
      if (
        regUrl.protocol === reqUrl.protocol &&
        isLoopbackHost(regUrl.hostname) &&
        normalizeLoopbackPath(regUrl.pathname) === reqPath
      ) {
        return true;
      }
    } catch {
      // ignore malformed entries
    }
  }
  return false;
}

function generateOAuthTokens() {
  const accessToken = `orb_oat_${crypto.randomBytes(24).toString("hex")}`;
  const refreshToken = `orb_ort_${crypto.randomBytes(24).toString("hex")}`;
  return {
    accessToken,
    accessPrefix: accessToken.slice(0, 16),
    accessHash: hashMcpToken(accessToken),
    refreshToken,
    refreshHash: hashMcpToken(refreshToken),
  };
}

/**
 * RFC 8707 Resource Indicator validation for MCP OAuth 2.1 clients.
 * Accepts either the public origin or the canonical `/api/mcp` resource URI.
 */
export function validateResourceIndicator(resource: string, origin: string): void {
  const trimmed = resource.trim();
  if (!trimmed) return;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OAuthProtocolError("invalid_target", "无效的 OAuth resource 参数。");
  }
  const normalizedExpectedOrigin = new URL(origin).origin;
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (
    parsed.origin !== normalizedExpectedOrigin ||
    (normalizedPath !== "" && normalizedPath !== "/api/mcp")
  ) {
    throw new OAuthProtocolError(
      "invalid_target",
      `OAuth resource 与当前 Orbit MCP 端点不匹配：${trimmed}`
    );
  }
}

export function parseScopeString(scope?: string | null): string[] {
  if (!scope || !scope.trim()) return ["read", "write"];
  return scope
    .trim()
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * RFC 7591 Dynamic Client Registration so MCP clients (Antigravity, Cursor, Claude, VS Code, etc.)
 * can register themselves automatically when pointed at the single MCP URL.
 */
export async function registerOAuthClient(input: {
  client_name?: string;
  redirect_uris?: string[];
  grant_types?: string[];
}) {
  const rawName = typeof input.client_name === "string" ? input.client_name.trim() : "";
  const clientName = (rawName || "MCP AI Agent").slice(0, 80);
  const rawUris = Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
  const redirectUris = Array.from(
    new Set(rawUris.filter((u): u is string => typeof u === "string" && Boolean(u.trim())).map((u) => u.trim()))
  );

  if (redirectUris.length > 10) {
    throw new OAuthProtocolError("invalid_client_metadata", "redirect_uris 数量不能超过 10 个。");
  }

  for (const uri of redirectUris) {
    if (!isValidRedirectUri(uri)) {
      throw new OAuthProtocolError(
        "invalid_redirect_uri",
        `不允许的回调地址：${uri}（仅允许受许可的 https、localhost/127.0.0.1 或白名单桌面 IDE 协议）`
      );
    }
  }

  const allowedGrants = new Set(["authorization_code", "refresh_token"]);
  const rawGrants = Array.isArray(input.grant_types) ? input.grant_types : [];
  const grantTypes =
    rawGrants.length > 0
      ? Array.from(new Set(rawGrants.filter((g): g is string => typeof g === "string" && allowedGrants.has(g))))
      : ["authorization_code", "refresh_token"];

  if (grantTypes.length === 0) {
    throw new OAuthProtocolError("invalid_client_metadata", "不支持所请求的 grant_types。");
  }

  if (grantTypes.includes("authorization_code") && redirectUris.length === 0) {
    throw new OAuthProtocolError(
      "invalid_client_metadata",
      "authorization_code 授权模式必须提供至少一个合法的 redirect_uris。"
    );
  }

  // Prune stale unused dynamic clients older than 30 days & cap total rows to prevent DB exhaustion
  const staleBefore = new Date(Date.now() - STALE_CLIENT_PRUNE_MS);
  await prisma.oAuthClient
    .deleteMany({
      where: {
        createdAt: { lt: staleBefore },
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: staleBefore } }],
      },
    })
    .catch(() => {});

  let totalClients = await prisma.oAuthClient.count();
  if (totalClients >= MAX_OAUTH_CLIENTS) {
    // Evict oldest unapproved ephemeral registrations (lastUsedAt === null) so registration floods cannot DoS new logins
    const ephemeralVictims = await prisma.oAuthClient.findMany({
      where: { lastUsedAt: null },
      orderBy: { createdAt: "asc" },
      take: 250,
      select: { id: true },
    });
    if (ephemeralVictims.length > 0) {
      await prisma.oAuthClient
        .deleteMany({
          where: { id: { in: ephemeralVictims.map((c) => c.id) } },
        })
        .catch(() => {});
      totalClients = await prisma.oAuthClient.count();
    }
  }
  if (totalClients >= MAX_OAUTH_CLIENTS) {
    throw new OAuthProtocolError(
      "server_error",
      "动态注册客户端数量已达上限，请稍后重试或联系管理员清理。",
      503
    );
  }

  const clientId = `orb_cli_${crypto.randomBytes(12).toString("hex")}`;

  await prisma.oAuthClient.create({
    data: {
      clientId,
      clientName,
      redirectUrisJson: JSON.stringify(redirectUris),
      grantTypesJson: JSON.stringify(grantTypes),
    },
  });

  return {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grantTypes,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
}

export async function getOAuthClientInfo(clientId: string) {
  const record = await prisma.oAuthClient.findUnique({ where: { clientId } });
  if (!record) return null;
  return {
    clientId: record.clientId,
    clientName: record.clientName,
    redirectUris: safeJsonParse<string[]>(record.redirectUrisJson, []),
    grantTypes: safeJsonParse<string[]>(record.grantTypesJson, ["authorization_code", "refresh_token"]),
  };
}

/**
 * Validates client registration, grant_types, AND exact redirect_uri whitelist match
 * before rendering the consent UI or allowing Deny redirects.
 */
export async function validateAuthorizationRequest(clientId: string, redirectUri: string) {
  if (!clientId) {
    return {
      client: null,
      redirectUriValid: false,
      isExternalHttps: false,
      reason: "缺少 client_id 参数。",
    };
  }
  const client = await getOAuthClientInfo(clientId);
  if (!client) {
    return {
      client: null,
      redirectUriValid: false,
      isExternalHttps: false,
      reason: "未注册的 MCP 客户端，请先完成 /api/oauth/register 注册。",
    };
  }
  if (!client.grantTypes.includes("authorization_code")) {
    return {
      client: { clientId: client.clientId, clientName: client.clientName },
      redirectUriValid: false,
      isExternalHttps: false,
      reason: "该客户端未注册 authorization_code 授权模式。",
    };
  }
  const trimmedRedirect = redirectUri.trim();
  let reason: string | null = null;
  let redirectUriValid = false;

  if (!trimmedRedirect) {
    reason = "缺少 redirect_uri 参数。";
  } else if (!isValidRedirectUri(trimmedRedirect)) {
    reason = "redirect_uri 协议或域名不在允许范围内，已拦截潜在开放重定向/XSS 风险。";
  } else if (!matchesRegisteredRedirectUri(client.redirectUris, trimmedRedirect)) {
    reason = "redirect_uri 与已注册客户端的回调地址不匹配，请重新发起连接。";
  } else {
    redirectUriValid = true;
  }

  return {
    client: { clientId: client.clientId, clientName: client.clientName },
    redirectUriValid,
    isExternalHttps: redirectUriValid && isExternalHttpsRedirectUri(trimmedRedirect),
    reason,
  };
}

/**
 * Called from `/oauth/authorize` after the human user logs in with username/password
 * and explicitly approves permissions for the requesting MCP client.
 */
export async function approveAuthorizationCode(
  actor: ActorContext,
  input: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    state?: string | null;
    scopes: string[];
    onlyAssignedToSelf?: boolean;
    allowedProjectIds?: string[] | null;
    customName?: string | null;
  }
) {
  if (actor.actorType !== "HUMAN") {
    throw new PermissionError("OAuth 授权必须由人工在网页端确认。", 403);
  }
  if (
    !input.codeChallenge ||
    input.codeChallengeMethod.toUpperCase() !== "S256" ||
    !S256_CHALLENGE_RE.test(input.codeChallenge)
  ) {
    throw new OAuthProtocolError(
      "invalid_request",
      "MCP OAuth 2.1 要求使用合法的 43 位 Base64URL PKCE S256 code_challenge。"
    );
  }
  if (!isValidRedirectUri(input.redirectUri)) {
    throw new OAuthProtocolError("invalid_request", "无效的 redirect_uri。");
  }

  const client = await getOAuthClientInfo(input.clientId);
  if (!client) {
    throw new OAuthProtocolError(
      "unauthorized_client",
      "未注册的 MCP 客户端（client_id 无效），请先通过 /api/oauth/register 注册客户端。"
    );
  }
  if (!client.grantTypes.includes("authorization_code")) {
    throw new OAuthProtocolError("unauthorized_client", "该客户端未注册 authorization_code 授权模式。");
  }
  if (client.redirectUris.length === 0 || !matchesRegisteredRedirectUri(client.redirectUris, input.redirectUri)) {
    throw new OAuthProtocolError(
      "invalid_request",
      "redirect_uri 与已注册 MCP 客户端的白名单不匹配，已拦截重定向。"
    );
  }

  const customTrimmed = typeof input.customName === "string" ? input.customName.trim() : "";
  const clientName = (customTrimmed || client.clientName).slice(0, 80);
  const effectiveScopes = normalizeTokenScopes(actor.role, input.scopes);
  const effectiveOnlyAssignedToSelf =
    actor.role !== "ADMIN" ? true : Boolean(input.onlyAssignedToSelf);
  const allowedIds =
    input.allowedProjectIds && input.allowedProjectIds.length > 0
      ? Array.from(new Set(input.allowedProjectIds)).slice(0, 100)
      : null;

  const rawCode = crypto.randomBytes(32).toString("base64url");
  const codeHash = hashMcpToken(rawCode);

  // Prune stale auth codes older than 24h
  await prisma.oAuthAuthCode.deleteMany({
    where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });

  await prisma.oAuthAuthCode.create({
    data: {
      codeHash,
      clientId: input.clientId,
      clientName,
      userId: actor.userId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      scopesJson: JSON.stringify(effectiveScopes),
      onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
      allowedProjectIdsJson: allowedIds ? JSON.stringify(allowedIds) : null,
      expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
    },
  });

  const redirect = new URL(input.redirectUri);
  redirect.searchParams.set("code", rawCode);
  if (input.state) redirect.searchParams.set("state", input.state);

  return { redirectUrl: redirect.toString() };
}

async function revokeAuthCodeIssuedTokensAndBroadcast(record: {
  userId: string;
  clientId: string;
  createdAt: Date;
  user: {
    id: string;
    email: string;
    name: string;
    title: string;
    avatarColor: string;
    role: string;
    dailyCapacityHours: number;
  };
}) {
  const targets = await prisma.mcpToken.findMany({
    where: {
      userId: record.userId,
      oauthClientId: record.clientId,
      revokedAt: null,
      createdAt: { gte: record.createdAt },
    },
    select: { id: true },
  });

  if (targets.length === 0) return;

  await prisma.mcpToken.updateMany({
    where: { id: { in: targets.map((t) => t.id) }, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  const actorStub: ActorContext = {
    userId: record.user.id,
    email: record.user.email,
    name: record.user.name,
    title: record.user.title,
    avatarColor: record.user.avatarColor,
    role: (record.user.role as UserRole) || "VIEWER",
    dailyCapacityHours: record.user.dailyCapacityHours,
    actorType: "HUMAN",
    scopes: ["read"],
    onlyAssignedToSelf: record.user.role !== "ADMIN",
    allowedProjectIds: null,
  };

  for (const t of targets) {
    emitRealtime(actorStub, {
      revokedTokenId: t.id,
      summary: "检测到授权码重放，已吊销对应令牌",
      realtimeType: "SESSION_REVOKED",
    });
  }
}

/**
 * OAuth 2.1 Token Exchange: grant_type = authorization_code (with strict PKCE S256,
 * client_id, and redirect_uri binding).
 */
export async function exchangeAuthorizationCode(input: {
  code: string;
  codeVerifier: string;
  clientId?: string;
  redirectUri?: string;
}) {
  if (!input.code || !input.codeVerifier) {
    throw new OAuthProtocolError("invalid_request", "缺少 code 或 code_verifier。");
  }
  if (!input.clientId) {
    throw new OAuthProtocolError("invalid_request", "缺少 client_id。");
  }
  if (!input.redirectUri) {
    throw new OAuthProtocolError("invalid_request", "缺少 redirect_uri。");
  }

  const codeHash = hashMcpToken(input.code);
  const record = await prisma.oAuthAuthCode.findUnique({
    where: { codeHash },
    include: { user: true },
  });

  if (!record) {
    throw new OAuthProtocolError("invalid_grant", "授权码无效。");
  }
  if (record.consumedAt) {
    // OAuth 2.1 §4.1.3 replay defense: revoke recently issued tokens for this client + user
    await revokeAuthCodeIssuedTokensAndBroadcast(record);
    throw new OAuthProtocolError("invalid_grant", "检测到授权码重放，已吊销对应令牌。");
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw new OAuthProtocolError("invalid_grant", "授权码已过期，请重新发起授权。");
  }
  if (record.user.disabledAt) {
    throw new OAuthProtocolError("access_denied", "账号已被停用，拒绝签发令牌。", 403);
  }
  if (record.clientId !== input.clientId) {
    throw new OAuthProtocolError("invalid_grant", "client_id 不匹配。");
  }
  if (record.redirectUri !== input.redirectUri) {
    throw new OAuthProtocolError("invalid_grant", "redirect_uri 不匹配。");
  }
  if (!verifyPkceS256(input.codeVerifier, record.codeChallenge)) {
    throw new OAuthProtocolError("invalid_grant", "PKCE code_verifier 校验失败。");
  }

  const userRole = (record.user.role as UserRole) || "VIEWER";
  const scopes = normalizeTokenScopes(
    userRole,
    safeJsonParse<string[]>(record.scopesJson, ["read"])
  );
  const effectiveOnlyAssignedToSelf =
    userRole !== "ADMIN" || Boolean(record.onlyAssignedToSelf);

  const tokens = generateOAuthTokens();
  const now = Date.now();
  const expiresAt = new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000);
  const refreshExpiresAt = new Date(now + REFRESH_TOKEN_SLIDING_TTL_MS);
  const tokenName = record.clientName;

  let concurrentReplay = false;
  await prisma.$transaction(async (tx) => {
    const marked = await tx.oAuthAuthCode.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: new Date(now) },
    });
    if (marked.count === 0) {
      concurrentReplay = true;
      return;
    }

    await tx.mcpToken.create({
      data: {
        userId: record.userId,
        name: tokenName,
        source: "OAUTH",
        oauthClientId: record.clientId,
        tokenPrefix: tokens.accessPrefix,
        tokenHash: tokens.accessHash,
        refreshTokenHash: tokens.refreshHash,
        refreshExpiresAt,
        scopesJson: JSON.stringify(scopes),
        onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
        allowedProjectIdsJson: record.allowedProjectIdsJson,
        expiresAt,
      },
    });

    await tx.oAuthClient.updateMany({
      where: { clientId: record.clientId },
      data: { lastUsedAt: new Date(now) },
    });

    const actorForLog: ActorContext = {
      userId: record.user.id,
      email: record.user.email,
      name: record.user.name,
      title: record.user.title,
      avatarColor: record.user.avatarColor,
      role: userRole,
      dailyCapacityHours: record.user.dailyCapacityHours,
      actorType: "HUMAN",
      scopes,
      onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
      allowedProjectIds: safeJsonParse<string[] | null>(record.allowedProjectIdsJson, null),
    };

    await writeActivityLog(tx, actorForLog, {
      action: "OAUTH_AUTHORIZED",
      summary: `通过 OAuth 登录授权了 MCP 客户端「${record.clientName}」（权限：${scopes.join("/")}${
        effectiveOnlyAssignedToSelf ? " · 仅限本人任务" : ""
      }）`,
    });
  });

  if (concurrentReplay) {
    await revokeAuthCodeIssuedTokensAndBroadcast(record);
    throw new OAuthProtocolError("invalid_grant", "检测到授权码并发重放，已吊销对应令牌。");
  }

  emitRealtime(
    {
      userId: record.user.id,
      email: record.user.email,
      name: record.user.name,
      title: record.user.title,
      avatarColor: record.user.avatarColor,
      role: userRole,
      dailyCapacityHours: record.user.dailyCapacityHours,
      actorType: "HUMAN",
      scopes,
      onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
      allowedProjectIds: null,
    },
    {
      targetUserId: record.user.id,
      includeAdmins: true,
      summary: `通过 OAuth 登录授权了 MCP 客户端「${record.clientName}」`,
      realtimeType: "MCP_TOKEN_UPDATED",
    }
  );

  return {
    access_token: tokens.accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: tokens.refreshToken,
    scope: scopes.join(" "),
  };
}

/**
 * OAuth 2.1 Atomic Refresh Token Rotation with:
 * - Sequential reuse detection via `OAuthRefreshTokenHistory` (revokes entire token family + SSE disconnect)
 * - Concurrent race detection via atomic conditional `updateMany`
 * - Sliding & absolute expiry caps and `client_id` binding
 */
export async function refreshOAuthToken(refreshToken: string, clientId?: string) {
  if (!refreshToken) {
    throw new OAuthProtocolError("invalid_request", "缺少 refresh_token。");
  }

  const refreshHash = hashMcpToken(refreshToken);
  const existing = await prisma.mcpToken.findUnique({
    where: { refreshTokenHash: refreshHash },
    include: { user: true },
  });

  if (!existing) {
    // Check whether this refresh token was already rotated earlier (sequential replay attack!)
    const replayed = await prisma.oAuthRefreshTokenHistory.findUnique({
      where: { refreshTokenHash: refreshHash },
      include: { mcpToken: { include: { user: true } } },
    });
    if (replayed) {
      const tokenRow = replayed.mcpToken;
      if (!tokenRow.revokedAt) {
        await prisma.$transaction(async (tx) => {
          await tx.mcpToken.update({
            where: { id: tokenRow.id },
            data: { revokedAt: new Date() },
          });
          await tx.activityLog.create({
            data: {
              actorUserId: tokenRow.userId,
              actorType: "AGENT",
              mcpTokenName: tokenRow.name,
              action: "OAUTH_REFRESH_REPLAY_REVOKED",
              summary: `检测到 OAuth 刷新令牌重放，已自动吊销会话「${tokenRow.name}」`,
            },
          });
        });
      }
      emitRealtime(
        {
          userId: tokenRow.user.id,
          email: tokenRow.user.email,
          name: tokenRow.user.name,
          title: tokenRow.user.title,
          avatarColor: tokenRow.user.avatarColor,
          role: (tokenRow.user.role as UserRole) || "VIEWER",
          dailyCapacityHours: tokenRow.user.dailyCapacityHours,
          actorType: "HUMAN",
          scopes: ["read"],
          onlyAssignedToSelf: tokenRow.user.role !== "ADMIN",
          allowedProjectIds: null,
        },
        {
          targetUserId: tokenRow.userId,
          includeAdmins: true,
          revokedTokenId: tokenRow.id,
          summary: `检测到 OAuth 刷新令牌重放，已吊销会话「${tokenRow.name}」`,
          realtimeType: "SESSION_REVOKED",
        }
      );
      throw new OAuthProtocolError(
        "invalid_grant",
        "检测到已轮换的刷新令牌被重放，已自动吊销整个令牌家族，请重新登录授权。"
      );
    }

    throw new OAuthProtocolError(
      "invalid_grant",
      "刷新令牌无效或已被用户吊销，请重新登录授权。"
    );
  }

  if (existing.revokedAt) {
    throw new OAuthProtocolError(
      "invalid_grant",
      "刷新令牌无效或已被用户吊销，请重新登录授权。"
    );
  }
  if (existing.user.disabledAt) {
    throw new OAuthProtocolError("invalid_grant", "账号已被停用，刷新令牌失效。");
  }
  if (existing.oauthClientId) {
    if (!clientId || existing.oauthClientId !== clientId) {
      throw new OAuthProtocolError("invalid_grant", "client_id 与原授权客户端不匹配。");
    }
  }

  const now = Date.now();
  const absoluteDeadline = existing.createdAt.getTime() + REFRESH_TOKEN_MAX_LIFETIME_MS;
  if (
    (existing.refreshExpiresAt && existing.refreshExpiresAt.getTime() < now) ||
    now > absoluteDeadline
  ) {
    throw new OAuthProtocolError(
      "invalid_grant",
      "刷新令牌已超过有效期，请重新发起浏览器登录授权。"
    );
  }

  const userRole = (existing.user.role as UserRole) || "VIEWER";
  const scopes = normalizeTokenScopes(
    userRole,
    safeJsonParse<string[]>(existing.scopesJson, ["read"])
  );
  const effectiveOnlyAssignedToSelf =
    userRole !== "ADMIN" || Boolean(existing.onlyAssignedToSelf);

  const next = generateOAuthTokens();
  const expiresAt = new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000);
  const nextRefreshExpiresAt = new Date(
    Math.min(now + REFRESH_TOKEN_SLIDING_TTL_MS, absoluteDeadline)
  );

  // Atomic conditional rotation + record consumed hash for sequential reuse detection
  const rotatedCount = await prisma.$transaction(async (tx) => {
    const rotated = await tx.mcpToken.updateMany({
      where: {
        id: existing.id,
        refreshTokenHash: refreshHash,
        revokedAt: null,
      },
      data: {
        tokenPrefix: next.accessPrefix,
        tokenHash: next.accessHash,
        refreshTokenHash: next.refreshHash,
        refreshExpiresAt: nextRefreshExpiresAt,
        scopesJson: JSON.stringify(scopes),
        onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
        expiresAt,
        lastUsedAt: new Date(now),
      },
    });

    if (rotated.count === 0) {
      await tx.mcpToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date(now) },
      });
      await tx.activityLog.create({
        data: {
          actorUserId: existing.userId,
          actorType: "AGENT",
          mcpTokenName: existing.name,
          action: "OAUTH_REFRESH_REPLAY_REVOKED",
          summary: `检测到 OAuth 刷新令牌并发冲突，已自动吊销会话「${existing.name}」`,
        },
      });
      return 0;
    }

    await tx.oAuthRefreshTokenHistory.create({
      data: {
        mcpTokenId: existing.id,
        refreshTokenHash: refreshHash,
        consumedAt: new Date(now),
      },
    });

    // Opportunistically prune history older than max lifetime
    await tx.oAuthRefreshTokenHistory.deleteMany({
      where: { consumedAt: { lt: new Date(now - REFRESH_TOKEN_MAX_LIFETIME_MS) } },
    });

    return rotated.count;
  });

  if (rotatedCount === 0) {
    emitRealtime(
      {
        userId: existing.user.id,
        email: existing.user.email,
        name: existing.user.name,
        title: existing.user.title,
        avatarColor: existing.user.avatarColor,
        role: userRole,
        dailyCapacityHours: existing.user.dailyCapacityHours,
        actorType: "HUMAN",
        scopes,
        onlyAssignedToSelf: userRole !== "ADMIN",
        allowedProjectIds: null,
      },
      {
        targetUserId: existing.userId,
        includeAdmins: true,
        revokedTokenId: existing.id,
        summary: `检测到刷新令牌并发冲突，已吊销会话「${existing.name}」`,
        realtimeType: "SESSION_REVOKED",
      }
    );
    throw new OAuthProtocolError(
      "invalid_grant",
      "检测到刷新令牌并发冲突或重放，已自动吊销该会话，请重新登录授权。"
    );
  }

  return {
    access_token: next.accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: next.refreshToken,
    scope: scopes.join(" "),
  };
}
