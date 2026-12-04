import crypto from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/server/prisma";
import { assertServerOnly } from "@/server/guard";
import { safeJsonParse } from "@/shared/utils";
import { getMaxScopesForRole, isSelfAssignedOnly, normalizeTokenScopes } from "./permissions";
import { ActorContext, AppError, PermissionError, UserRole } from "./types";

assertServerOnly("@/server/auth/session");

export const SESSION_COOKIE_NAME = "orbit_session";
const LAST_USED_THROTTLE_MS = 60_000;

const FORBIDDEN_PROD_JWT_SECRETS = new Set([
  "replace_with_at_least_32_characters_random_hex_secret",
  "orbit-local-dev-only-secret-do-not-use-in-prod",
  "orbit-local-dev-secret-9f2c8d4a7e1b6c3059a8e4d2b7f1c6a03e8d5b2a9c4f1e7d",
]);

function getJwtSecretKey(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (
      !secret ||
      secret.length < 32 ||
      FORBIDDEN_PROD_JWT_SECRETS.has(secret) ||
      /^(replace_with|changeme)/i.test(secret)
    ) {
      throw new Error(
        "FATAL: Production deployment requires a strong, non-placeholder JWT_SECRET (>= 32 chars) in environment variables."
      );
    }
    return new TextEncoder().encode(secret);
  }
  return new TextEncoder().encode(secret || "orbit-local-dev-only-secret-do-not-use-in-prod");
}

export function hashMcpToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRawMcpToken(): { rawToken: string; prefix: string; hash: string } {
  const random = crypto.randomBytes(24).toString("hex");
  const rawToken = `orb_pat_${random}`;
  const prefix = rawToken.slice(0, 16);
  const hash = hashMcpToken(rawToken);
  return { rawToken, prefix, hash };
}

export async function createSessionToken(
  userId: string,
  tokenVersion: number,
  sessionId?: string
): Promise<string> {
  const jti = sessionId ?? crypto.randomUUID();
  return new SignJWT({ sub: userId, tv: tokenVersion, jti })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("14d")
    .sign(getJwtSecretKey());
}

export async function verifySessionToken(token: string): Promise<{
  userId: string;
  tokenVersion: number;
  sessionId?: string;
  expiresAtMs: number | null;
} | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey(), {
      algorithms: ["HS256"],
    });
    if (typeof payload.sub !== "string") return null;
    if (typeof payload.tv !== "number" || !Number.isInteger(payload.tv)) return null;
    return {
      userId: payload.sub,
      tokenVersion: payload.tv,
      sessionId: typeof payload.jti === "string" ? payload.jti : undefined,
      expiresAtMs: typeof payload.exp === "number" ? payload.exp * 1000 : null,
    };
  } catch {
    return null;
  }
}

export async function setSessionCookie(
  userId: string,
  tokenVersion: number,
  sessionId?: string
): Promise<string> {
  const jti = sessionId ?? crypto.randomUUID();
  const token = await createSessionToken(userId, tokenVersion, jti);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    // Secure by default in production unless explicitly disabled via ORBIT_HTTPS="false"
    secure: process.env.NODE_ENV === "production" && process.env.ORBIT_HTTPS !== "false",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
  return jti;
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

/**
 * Validates Origin / Sec-Fetch-Site and Content-Type on cookie-authenticated state-changing requests
 * to block both cross-site and sibling-subdomain ("same-site") CSRF attacks.
 */
export function assertSameOriginCsrf(
  request?: Request,
  options?: { allowEmptyBodyWithoutContentType?: boolean }
): void {
  if (!request) return;
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    throw new PermissionError("跨站请求已被 CSRF 安全策略拦截。", 403, "CSRF_REJECTED");
  }

  const allowedOrigins = new Set<string>();
  const configuredPublic = process.env.ORBIT_PUBLIC_URL?.trim();
  if (configuredPublic) {
    try {
      allowedOrigins.add(new URL(configuredPublic).origin);
    } catch {
      // ignore invalid env
    }
  }
  if (process.env.ORBIT_TRUST_PROXY === "true") {
    const rawProto = request.headers.get("x-forwarded-proto");
    const rawHost = request.headers.get("x-forwarded-host");
    const proto = rawProto?.split(",").pop()?.trim().toLowerCase();
    const host = rawHost?.split(",").pop()?.trim();
    if ((proto === "http" || proto === "https") && host && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(host)) {
      allowedOrigins.add(`${proto}://${host}`);
    }
  }
  try {
    allowedOrigins.add(new URL(request.url).origin);
  } catch {
    // ignore malformed URL
  }

  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    let normalizedOrigin: string | null = null;
    try {
      normalizedOrigin = new URL(originHeader).origin;
    } catch {
      normalizedOrigin = null;
    }
    if (!normalizedOrigin || !allowedOrigins.has(normalizedOrigin)) {
      throw new PermissionError("请求来源 Origin 与当前站点不匹配，已拦截。", 403, "CSRF_REJECTED");
    }
  } else {
    const referer = request.headers.get("referer")?.trim();
    if (referer) {
      let refOrigin: string | null = null;
      try {
        refOrigin = new URL(referer).origin;
      } catch {
        refOrigin = null;
      }
      if (!refOrigin || !allowedOrigins.has(refOrigin)) {
        throw new PermissionError("请求来源 Referer 与当前站点不匹配，已拦截。", 403, "CSRF_REJECTED");
      }
    }
  }

  // Reject simple cross-origin form/text POSTs (e.g. text/plain, x-www-form-urlencoded)
  const contentType = (request.headers.get("content-type") ?? "").trim().toLowerCase();
  if (contentType) {
    if (!contentType.startsWith("application/json")) {
      throw new AppError(
        "状态变更请求必须使用 application/json 格式。",
        415,
        "UNSUPPORTED_MEDIA_TYPE"
      );
    }
  } else if (!options?.allowEmptyBodyWithoutContentType && method !== "DELETE") {
    const cl = Number(request.headers.get("content-length") ?? "0");
    if (cl > 0) {
      throw new AppError(
        "状态变更请求必须声明 Content-Type: application/json。",
        415,
        "UNSUPPORTED_MEDIA_TYPE"
      );
    }
  }
}

function buildHumanActor(
  user: {
    id: string;
    email: string;
    name: string;
    title: string;
    avatarColor: string;
    role: string;
    dailyCapacityHours: number;
  },
  sessionMeta?: { sessionId?: string; expiresAtMs?: number | null }
): ActorContext {
  const role = (user.role as UserRole) || "VIEWER";
  const base: ActorContext = {
    userId: user.id,
    email: user.email,
    name: user.name,
    title: user.title,
    avatarColor: user.avatarColor,
    role,
    dailyCapacityHours: user.dailyCapacityHours,
    actorType: "HUMAN",
    sessionId: sessionMeta?.sessionId,
    expiresAtMs: sessionMeta?.expiresAtMs ?? null,
    scopes: getMaxScopesForRole(role),
    onlyAssignedToSelf: false,
    allowedProjectIds: null,
  };
  base.onlyAssignedToSelf = isSelfAssignedOnly(base);
  return base;
}

export async function getHumanActor(): Promise<ActorContext | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const session = await verifySessionToken(token);
  if (!session) return null;
  const user = await prisma.user.findUnique({ where: { id: session.userId } });
  if (!user || user.disabledAt) return null;
  if (user.tokenVersion !== session.tokenVersion) return null;
  return buildHumanActor(user, {
    sessionId: session.sessionId,
    expiresAtMs: session.expiresAtMs,
  });
}

export async function resolveActorFromBearerToken(rawToken: string): Promise<ActorContext> {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    throw new PermissionError("缺少有效的 MCP Bearer Token。", 401, "MISSING_TOKEN");
  }

  const hash = hashMcpToken(trimmed);
  const record = await prisma.mcpToken.findUnique({
    where: { tokenHash: hash },
    include: { user: true },
  });

  if (!record) {
    throw new PermissionError("无效的 MCP Token，请检查密钥是否正确。", 401, "INVALID_TOKEN");
  }
  if (record.user.disabledAt) {
    throw new PermissionError("该账号已被停用，关联令牌已失效。", 401, "ACCOUNT_DISABLED");
  }
  if (record.revokedAt) {
    throw new PermissionError("该 MCP Token 已被吊销，请重新签发。", 401, "REVOKED_TOKEN");
  }
  if (record.expiresAt && record.expiresAt.getTime() < Date.now()) {
    throw new PermissionError("该 MCP Token 已过期，请重新签发。", 401, "EXPIRED_TOKEN");
  }

  // Throttled lastUsedAt update; awaited under Vitest to avoid TRUNCATE races in integration tests
  const now = Date.now();
  if (!record.lastUsedAt || now - record.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS) {
    const updateOp = prisma.mcpToken
      .update({
        where: { id: record.id },
        data: { lastUsedAt: new Date(now) },
      })
      .catch(() => {
        // best-effort audit timestamp
      });
    if (process.env.VITEST) {
      await updateOp;
    } else {
      void updateOp;
    }
  }

  const role = (record.user.role as UserRole) || "VIEWER";
  const rawScopes = safeJsonParse<string[]>(record.scopesJson, ["read"]);
  const scopes = normalizeTokenScopes(role, rawScopes);
  const parsedProjectIds = record.allowedProjectIdsJson
    ? safeJsonParse<string[] | null>(record.allowedProjectIdsJson, null)
    : null;

  const actor: ActorContext = {
    userId: record.user.id,
    email: record.user.email,
    name: record.user.name,
    title: record.user.title,
    avatarColor: record.user.avatarColor,
    role,
    dailyCapacityHours: record.user.dailyCapacityHours,
    actorType: "AGENT",
    expiresAtMs: record.expiresAt ? record.expiresAt.getTime() : null,
    tokenId: record.id,
    tokenName: record.name,
    scopes,
    onlyAssignedToSelf: false,
    allowedProjectIds:
      Array.isArray(parsedProjectIds) && parsedProjectIds.length > 0 ? parsedProjectIds : null,
  };
  actor.onlyAssignedToSelf = isSelfAssignedOnly(actor);
  return actor;
}

/**
 * Resolve ActorContext from either Authorization: Bearer <token> (for MCP / API scripts)
 * or HTTP-only Cookie Session (for Web UI, with built-in CSRF protection on writes).
 */
export async function requireActor(request?: Request): Promise<ActorContext> {
  const authHeader = request?.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const rawToken = authHeader.slice(7).trim();
    return resolveActorFromBearerToken(rawToken);
  }
  assertSameOriginCsrf(request);
  const human = await getHumanActor();
  if (!human) {
    throw new PermissionError("请先登录账号后再继续操作。", 401, "UNAUTHENTICATED");
  }
  return human;
}
