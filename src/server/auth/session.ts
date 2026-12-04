import crypto from "crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/server/prisma";
import { assertServerOnly } from "@/server/guard";
import { safeJsonParse } from "@/shared/utils";
import { getMaxScopesForRole, normalizeTokenScopes } from "./permissions";
import { ActorContext, PermissionError, UserRole } from "./types";

assertServerOnly("@/server/auth/session");

export const SESSION_COOKIE_NAME = "orbit_session";
const LAST_USED_THROTTLE_MS = 60_000;

function getJwtSecretKey(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === "production") {
    if (!secret || secret.length < 32) {
      throw new Error(
        "FATAL: Production deployment requires a strong JWT_SECRET (>= 32 chars) in environment variables."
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

export async function createSessionToken(userId: string, tokenVersion: number): Promise<string> {
  return new SignJWT({ sub: userId, tv: tokenVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("14d")
    .sign(getJwtSecretKey());
}

export async function verifySessionToken(
  token: string
): Promise<{ userId: string; tokenVersion: number } | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey());
    if (typeof payload.sub !== "string") return null;
    if (typeof payload.tv !== "number" || !Number.isInteger(payload.tv)) return null;
    return { userId: payload.sub, tokenVersion: payload.tv };
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string, tokenVersion: number): Promise<void> {
  const token = await createSessionToken(userId, tokenVersion);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    // Secure by default in production unless explicitly disabled via ORBIT_HTTPS="false"
    secure: process.env.NODE_ENV === "production" && process.env.ORBIT_HTTPS !== "false",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

function buildHumanActor(user: {
  id: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  role: string;
  dailyCapacityHours: number;
}): ActorContext {
  const role = (user.role as UserRole) || "VIEWER";
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    title: user.title,
    avatarColor: user.avatarColor,
    role,
    dailyCapacityHours: user.dailyCapacityHours,
    actorType: "HUMAN",
    scopes: getMaxScopesForRole(role),
    onlyAssignedToSelf: false,
    allowedProjectIds: null,
  };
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
  return buildHumanActor(user);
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

  // Throttled non-blocking lastUsedAt update to avoid write amplification on every read
  const now = Date.now();
  if (!record.lastUsedAt || now - record.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS) {
    void prisma.mcpToken
      .update({
        where: { id: record.id },
        data: { lastUsedAt: new Date(now) },
      })
      .catch(() => {
        // best-effort audit timestamp
      });
  }

  const role = (record.user.role as UserRole) || "VIEWER";
  const rawScopes = safeJsonParse<string[]>(record.scopesJson, ["read"]);
  const scopes = normalizeTokenScopes(role, rawScopes);
  const parsedProjectIds = record.allowedProjectIdsJson
    ? safeJsonParse<string[] | null>(record.allowedProjectIdsJson, null)
    : null;

  return {
    userId: record.user.id,
    email: record.user.email,
    name: record.user.name,
    title: record.user.title,
    avatarColor: record.user.avatarColor,
    role,
    dailyCapacityHours: record.user.dailyCapacityHours,
    actorType: "AGENT",
    tokenId: record.id,
    tokenName: record.name,
    scopes,
    onlyAssignedToSelf: record.onlyAssignedToSelf,
    allowedProjectIds:
      Array.isArray(parsedProjectIds) && parsedProjectIds.length > 0 ? parsedProjectIds : null,
  };
}

/**
 * Resolve ActorContext from either Authorization: Bearer <token> (for MCP / API scripts)
 * or HTTP-only Cookie Session (for Web UI).
 */
export async function requireActor(request?: Request): Promise<ActorContext> {
  const authHeader = request?.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const rawToken = authHeader.slice(7).trim();
    return resolveActorFromBearerToken(rawToken);
  }
  const human = await getHumanActor();
  if (!human) {
    throw new PermissionError("请先登录账号后再继续操作。", 401, "UNAUTHENTICATED");
  }
  return human;
}
