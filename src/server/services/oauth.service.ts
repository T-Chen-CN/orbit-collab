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
const DEVICE_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const DEVICE_MIN_POLL_INTERVAL_MS = 2000; // RFC 8628 slow_down guard (advertised interval is 3s)
const STALE_CLIENT_PRUNE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_OAUTH_CLIENTS = 2000;
const S256_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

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
 * Generates an 8-character human-readable code (40 bits of entropy): ORBT-XXXX-XXXX
 */
function generateHumanUserCode(): string {
  const bytes = crypto.randomBytes(8);
  let part1 = "";
  let part2 = "";
  for (let i = 0; i < 4; i++) {
    part1 += USER_CODE_ALPHABET[bytes[i] % USER_CODE_ALPHABET.length];
    part2 += USER_CODE_ALPHABET[bytes[i + 4] % USER_CODE_ALPHABET.length];
  }
  return `ORBT-${part1}-${part2}`;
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

  const allowedGrants = new Set([
    "authorization_code",
    "refresh_token",
    "urn:ietf:params:oauth:grant-type:device_code",
  ]);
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

  const totalClients = await prisma.oAuthClient.count();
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
  const redirectUriValid =
    Boolean(redirectUri) &&
    isValidRedirectUri(redirectUri) &&
    client.redirectUris.includes(redirectUri);

  return {
    client: { clientId: client.clientId, clientName: client.clientName },
    redirectUriValid,
    isExternalHttps: redirectUriValid && isExternalHttpsRedirectUri(redirectUri),
    reason: redirectUriValid
      ? null
      : "redirect_uri 不在已注册客户端的白名单内，已拦截潜在开放重定向/XSS 风险。",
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
  if (client.redirectUris.length === 0 || !client.redirectUris.includes(input.redirectUri)) {
    throw new OAuthProtocolError(
      "invalid_request",
      "redirect_uri 与已注册 MCP 客户端的白名单不匹配，已拦截重定向。"
    );
  }

  const clientName = client.clientName;
  const effectiveScopes = normalizeTokenScopes(actor.role, input.scopes);
  const effectiveOnlyAssignedToSelf = actor.role !== "ADMIN";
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
  const effectiveOnlyAssignedToSelf = userRole !== "ADMIN";

  const tokens = generateOAuthTokens();
  const now = Date.now();
  const expiresAt = new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000);
  const refreshExpiresAt = new Date(now + REFRESH_TOKEN_SLIDING_TTL_MS);
  const tokenName = `${record.clientName} (OAuth)`;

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
        onlyAssignedToSelf: userRole !== "ADMIN",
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

/**
 * RFC 8628 Device Authorization Flow: lets ANY chat/CLI/remote Agent request a login link
 * to hand to the user, then poll for the token.
 */
export async function createDeviceAuthorization(
  origin: string,
  input: { clientName?: string; scope?: string }
) {
  const clientName = (typeof input.clientName === "string" && input.clientName.trim() ? input.clientName.trim() : "AI Agent").slice(0, 80);
  const requestedScopes = parseScopeString(typeof input.scope === "string" ? input.scope : undefined);

  const rawDeviceCode = `orb_dev_${crypto.randomBytes(24).toString("hex")}`;
  const deviceCodeHash = hashMcpToken(rawDeviceCode);

  let userCode = generateHumanUserCode();
  for (let i = 0; i < 5; i++) {
    const dup = await prisma.oAuthDeviceCode.findUnique({ where: { userCode } });
    if (!dup) break;
    userCode = generateHumanUserCode();
  }

  // Prune expired device codes older than 24h
  await prisma.oAuthDeviceCode.deleteMany({
    where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });

  await prisma.oAuthDeviceCode.create({
    data: {
      deviceCodeHash,
      userCode,
      clientName,
      status: "PENDING",
      scopesJson: JSON.stringify(requestedScopes),
      expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_MS),
    },
  });

  const verificationUri = `${origin}/oauth/device`;
  const verificationUriComplete = `${origin}/oauth/device?code=${encodeURIComponent(userCode)}`;

  return {
    device_code: rawDeviceCode,
    user_code: userCode,
    verification_uri: verificationUri,
    verification_uri_complete: verificationUriComplete,
    expires_in: Math.floor(DEVICE_CODE_TTL_MS / 1000),
    interval: 3,
  };
}

export async function lookupDeviceCode(userCode: string) {
  const normalized = userCode.trim().toUpperCase();
  const record = await prisma.oAuthDeviceCode.findUnique({ where: { userCode: normalized } });
  if (!record) {
    throw new AppError("未找到该授权码，请检查是否输入正确。", 404, "DEVICE_CODE_NOT_FOUND");
  }
  const expired = record.expiresAt.getTime() < Date.now();
  return {
    userCode: record.userCode,
    clientName: record.clientName,
    status: expired && record.status === "PENDING" ? "EXPIRED" : record.status,
    requestedScopes: safeJsonParse<string[]>(record.scopesJson, ["read", "write"]),
    expiresAt: record.expiresAt.toISOString(),
  };
}

export async function decideDeviceAuthorization(
  actor: ActorContext,
  input: {
    userCode: string;
    approve: boolean;
    scopes?: string[];
    onlyAssignedToSelf?: boolean;
    allowedProjectIds?: string[] | null;
  }
) {
  if (actor.actorType !== "HUMAN") {
    throw new PermissionError("设备码确认必须由人工在网页端完成。", 403);
  }
  const normalized = input.userCode.trim().toUpperCase();
  const record = await prisma.oAuthDeviceCode.findUnique({ where: { userCode: normalized } });
  if (!record) throw new AppError("授权码不存在。", 404);
  const now = new Date();
  if (record.expiresAt.getTime() < now.getTime()) {
    throw new AppError("该授权码已过期，请让 Agent 重新发起授权。", 400);
  }
  if (record.status !== "PENDING") {
    throw new AppError("该授权码已处理，不能重复确认。", 400);
  }

  if (!input.approve) {
    const updated = await prisma.oAuthDeviceCode.updateMany({
      where: { id: record.id, status: "PENDING", expiresAt: { gt: now } },
      data: { status: "DENIED", userId: actor.userId },
    });
    if (updated.count === 0) {
      throw new AppError("该授权码已被处理或已过期。", 400);
    }
    return { status: "DENIED" };
  }

  const effectiveScopes = normalizeTokenScopes(
    actor.role,
    input.scopes ?? safeJsonParse<string[]>(record.scopesJson, ["read", "write"])
  );
  const effectiveOnlyAssignedToSelf = actor.role !== "ADMIN";
  const allowedIds =
    input.allowedProjectIds && input.allowedProjectIds.length > 0
      ? Array.from(new Set(input.allowedProjectIds)).slice(0, 100)
      : null;

  const updated = await prisma.oAuthDeviceCode.updateMany({
    where: { id: record.id, status: "PENDING", expiresAt: { gt: now } },
    data: {
      status: "APPROVED",
      userId: actor.userId,
      scopesJson: JSON.stringify(effectiveScopes),
      onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
      allowedProjectIdsJson: allowedIds ? JSON.stringify(allowedIds) : null,
    },
  });

  if (updated.count === 0) {
    throw new AppError("该授权码已被并发处理或已过期。", 400);
  }

  return { status: "APPROVED", scopes: effectiveScopes };
}

export async function pollDeviceToken(deviceCode: string) {
  if (!deviceCode) {
    throw new OAuthProtocolError("invalid_request", "缺少 device_code。");
  }

  const deviceCodeHash = hashMcpToken(deviceCode);
  const record = await prisma.oAuthDeviceCode.findUnique({
    where: { deviceCodeHash },
    include: { user: true },
  });

  if (!record) {
    throw new OAuthProtocolError("invalid_grant", "无效的 device_code。");
  }
  const now = Date.now();
  if (record.expiresAt.getTime() < now) {
    throw new OAuthProtocolError("expired_token", "授权已超时，请重新发起。");
  }
  if (record.status === "PENDING") {
    const tooFast =
      Boolean(record.lastPolledAt) && now - record.lastPolledAt!.getTime() < DEVICE_MIN_POLL_INTERVAL_MS;
    await prisma.oAuthDeviceCode.update({
      where: { id: record.id },
      data: { lastPolledAt: new Date(now) },
    });
    if (tooFast) {
      throw new OAuthProtocolError("slow_down", "轮询过于频繁，请至少间隔 3 秒后再试。");
    }
    throw new OAuthProtocolError("authorization_pending", "等待用户在浏览器完成登录与授权确认...");
  }
  if (record.status === "DENIED") {
    throw new OAuthProtocolError("access_denied", "用户已拒绝本次 Agent 授权请求。");
  }
  if (record.status === "CONSUMED" || !record.user) {
    throw new OAuthProtocolError("invalid_grant", "该设备授权码已被消费。");
  }
  if (record.user.disabledAt) {
    // RFC 8628 §3.5: token endpoint errors return HTTP 400
    throw new OAuthProtocolError("access_denied", "账号已被停用，拒绝签发令牌。", 400);
  }

  const userRole = (record.user.role as UserRole) || "VIEWER";
  const scopes = normalizeTokenScopes(
    userRole,
    safeJsonParse<string[]>(record.scopesJson, ["read"])
  );
  const effectiveOnlyAssignedToSelf = userRole !== "ADMIN";
  const tokens = generateOAuthTokens();
  const expiresAt = new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000);
  const refreshExpiresAt = new Date(now + REFRESH_TOKEN_SLIDING_TTL_MS);

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.oAuthDeviceCode.updateMany({
      where: { id: record.id, status: "APPROVED" },
      data: { status: "CONSUMED" },
    });
    if (claimed.count === 0) {
      throw new OAuthProtocolError("invalid_grant", "该设备授权码已被并发领取。");
    }

    await tx.mcpToken.create({
      data: {
        userId: record.user!.id,
        name: `${record.clientName} (设备授权)`,
        source: "DEVICE",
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

    const actorForLog: ActorContext = {
      userId: record.user!.id,
      email: record.user!.email,
      name: record.user!.name,
      title: record.user!.title,
      avatarColor: record.user!.avatarColor,
      role: userRole,
      dailyCapacityHours: record.user!.dailyCapacityHours,
      actorType: "HUMAN",
      scopes,
      onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
      allowedProjectIds: safeJsonParse<string[] | null>(record.allowedProjectIdsJson, null),
    };

    await writeActivityLog(tx, actorForLog, {
      action: "OAUTH_DEVICE_AUTHORIZED",
      summary: `通过登录链接授权了 Agent「${record.clientName}」（权限：${scopes.join("/")}${
        effectiveOnlyAssignedToSelf ? " · 仅限本人任务" : ""
      }）`,
    });
  });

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
      summary: `通过登录链接授权了 Agent「${record.clientName}」`,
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
