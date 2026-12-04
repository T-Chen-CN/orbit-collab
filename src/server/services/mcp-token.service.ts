import { assertScope, normalizeTokenScopes } from "@/server/auth/permissions";
import { generateRawMcpToken } from "@/server/auth/session";
import { ActorContext, AppError, PermissionError, UserRole } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { safeJsonParse } from "@/shared/utils";
import { recordActivity } from "./activity.service";

function serializeMcpToken(
  t: {
    id: string;
    userId: string;
    name: string;
    source: string;
    tokenPrefix: string;
    scopesJson: string;
    onlyAssignedToSelf: boolean;
    allowedProjectIdsJson: string | null;
    lastUsedAt: Date | null;
    expiresAt: Date | null;
    revokedAt: Date | null;
    createdAt: Date;
  },
  ownerRole: UserRole,
  ownerDisabled = false
) {
  const rawScopes = safeJsonParse<string[]>(t.scopesJson, ["read"]);
  const effectiveScopes = normalizeTokenScopes(ownerRole, rawScopes);
  const parsedProjects = safeJsonParse<string[] | null>(t.allowedProjectIdsJson, null);
  return {
    id: t.id,
    userId: t.userId,
    name: t.name,
    source: t.source as "PAT" | "OAUTH" | "DEVICE",
    tokenPrefix: t.tokenPrefix,
    scopes: effectiveScopes,
    onlyAssignedToSelf: ownerRole !== "ADMIN",
    allowedProjectIds:
      Array.isArray(parsedProjects) && parsedProjects.length > 0 ? parsedProjects : null,
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
    expiresAt: t.expiresAt?.toISOString() ?? null,
    revokedAt: t.revokedAt?.toISOString() ?? null,
    isActive:
      !ownerDisabled && !t.revokedAt && (!t.expiresAt || t.expiresAt.getTime() > Date.now()),
    createdAt: t.createdAt.toISOString(),
  };
}

export async function listMyMcpTokens(actor: ActorContext) {
  if (actor.actorType === "AGENT") {
    throw new PermissionError("MCP Token 管理仅支持人工在网页端操作。", 403);
  }

  const tokens = await prisma.mcpToken.findMany({
    where: { userId: actor.userId },
    orderBy: { createdAt: "desc" },
  });

  return tokens.map((t) => serializeMcpToken(t, actor.role));
}

export async function listTeamMcpTokens(actor: ActorContext) {
  if (actor.actorType === "AGENT") {
    throw new PermissionError("团队令牌审计仅支持管理员在网页端操作。", 403);
  }
  assertScope(actor, "admin", "审计全团队 MCP 令牌");

  const tokens = await prisma.mcpToken.findMany({
    orderBy: [{ revokedAt: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          avatarColor: true,
          disabledAt: true,
        },
      },
    },
  });

  return tokens.map((t) => ({
    ...serializeMcpToken(t, (t.user.role as UserRole) || "VIEWER", Boolean(t.user.disabledAt)),
    owner: {
      id: t.user.id,
      name: t.user.name,
      email: t.user.email,
      role: t.user.role,
      avatarColor: t.user.avatarColor,
      isDisabled: Boolean(t.user.disabledAt),
    },
  }));
}

export async function createMcpToken(
  actor: ActorContext,
  input: {
    name: string;
    scopes: string[];
    onlyAssignedToSelf?: boolean;
    allowedProjectIds?: string[] | null;
    expiresInDays?: number | null;
  }
) {
  if (actor.actorType === "AGENT") {
    throw new PermissionError("禁止由 Agent 自行签发新的 MCP Token。", 403);
  }

  const name = input.name.trim();
  if (!name) throw new AppError("Token 名称不能为空。", 400);

  const activeCount = await prisma.mcpToken.count({
    where: { userId: actor.userId, revokedAt: null },
  });
  if (activeCount >= 50) {
    throw new AppError("每个账号最多同时持有 50 个活跃 MCP Token，请先吊销不再使用的旧令牌。", 400, "TOKEN_LIMIT_REACHED");
  }

  // Strictly clamp scopes to the user's role ceiling
  const scopes = normalizeTokenScopes(actor.role, input.scopes);
  const allowedIds =
    input.allowedProjectIds && input.allowedProjectIds.length > 0
      ? Array.from(new Set(input.allowedProjectIds)).slice(0, 100)
      : null;

  const expiresAt =
    input.expiresInDays && input.expiresInDays > 0
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

  const effectiveOnlyAssignedToSelf = actor.role !== "ADMIN";
  const { rawToken, prefix, hash } = generateRawMcpToken();

  const record = await prisma.mcpToken.create({
    data: {
      userId: actor.userId,
      name,
      tokenPrefix: prefix,
      tokenHash: hash,
      scopesJson: JSON.stringify(scopes),
      onlyAssignedToSelf: effectiveOnlyAssignedToSelf,
      allowedProjectIdsJson: allowedIds ? JSON.stringify(allowedIds) : null,
      expiresAt,
    },
  });

  await recordActivity(prisma, actor, {
    targetUserId: actor.userId,
    includeAdmins: true,
    action: "MCP_TOKEN_CREATED",
    summary: `签发个人 MCP Token「${record.name}」（权限：${scopes.join("/")}${
      record.onlyAssignedToSelf ? " · 仅限本人任务" : ""
    }）`,
    realtimeType: "MCP_TOKEN_UPDATED",
  });

  return {
    id: record.id,
    name: record.name,
    rawToken, // Shown ONCE only!
    tokenPrefix: record.tokenPrefix,
    scopes,
    onlyAssignedToSelf: record.onlyAssignedToSelf,
    allowedProjectIds: allowedIds,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

export async function revokeMcpToken(actor: ActorContext, tokenId: string) {
  if (actor.actorType === "AGENT") {
    throw new PermissionError("禁止由 Agent 吊销 MCP Token。", 403);
  }

  const existing = await prisma.mcpToken.findUnique({ where: { id: tokenId } });
  if (!existing) throw new AppError("Token 不存在。", 404);
  if (existing.userId !== actor.userId && actor.role !== "ADMIN") {
    throw new PermissionError("无权吊销其他成员的 MCP Token。", 403);
  }

  await prisma.mcpToken.update({
    where: { id: tokenId },
    data: { revokedAt: new Date() },
  });

  await recordActivity(prisma, actor, {
    targetUserId: existing.userId,
    includeAdmins: true,
    revokedTokenId: existing.id,
    action: "MCP_TOKEN_REVOKED",
    summary: `吊销了 MCP Token「${existing.name}」`,
    realtimeType: "MCP_TOKEN_UPDATED",
  });

  return { revoked: true };
}

export async function listRecentAgentActivities(actor: ActorContext) {
  const where =
    actor.role === "ADMIN"
      ? { actorType: "AGENT" }
      : { actorType: "AGENT", actorUserId: actor.userId };

  const logs = await prisma.activityLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      actorUser: { select: { id: true, name: true, avatarColor: true, role: true } },
      project: { select: { id: true, key: true, name: true } },
      task: { select: { id: true, key: true, title: true } },
    },
  });

  return logs.map((l) => ({
    id: l.id,
    action: l.action,
    summary: l.summary,
    mcpTokenName: l.mcpTokenName,
    actorUser: l.actorUser,
    project: l.project,
    task: l.task,
    createdAt: l.createdAt.toISOString(),
  }));
}
