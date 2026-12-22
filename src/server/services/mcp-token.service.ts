import { assertScope, normalizeTokenScopes } from "@/server/auth/permissions";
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
    onlyAssignedToSelf: ownerRole !== "ADMIN" || Boolean(t.onlyAssignedToSelf),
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
          avatarUrl: true,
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
      avatarUrl: t.user.avatarUrl ?? null,
      isDisabled: Boolean(t.user.disabledAt),
    },
  }));
}

export async function renameMcpToken(actor: ActorContext, tokenId: string, rawName: string) {
  if (actor.actorType === "AGENT") {
    throw new PermissionError("禁止由 Agent 修改 MCP 客户端名称。", 403);
  }

  const name = rawName.trim();
  if (!name) {
    throw new AppError("客户端名称不能为空。", 400);
  }
  if (name.length > 80) {
    throw new AppError("客户端名称不能超过 80 个字符。", 400);
  }

  const existing = await prisma.mcpToken.findUnique({
    where: { id: tokenId },
    include: {
      user: {
        select: { role: true, disabledAt: true },
      },
    },
  });
  if (!existing) throw new AppError("授权记录不存在。", 404);
  if (existing.userId !== actor.userId && actor.role !== "ADMIN") {
    throw new PermissionError("无权修改其他成员的客户端名称。", 403);
  }
  if (existing.revokedAt) {
    throw new AppError("已吊销的授权记录不支持重命名。", 400);
  }

  if (existing.name === name) {
    return serializeMcpToken(
      existing,
      (existing.user.role as UserRole) || "VIEWER",
      Boolean(existing.user.disabledAt)
    );
  }

  const updated = await prisma.mcpToken.update({
    where: { id: tokenId },
    data: { name },
  });

  await recordActivity(prisma, actor, {
    targetUserId: existing.userId,
    includeAdmins: true,
    action: "MCP_TOKEN_RENAMED",
    summary: `将 AI 客户端「${existing.name}」重命名为「${name}」`,
    realtimeType: "MCP_TOKEN_UPDATED",
  });

  return serializeMcpToken(
    updated,
    (existing.user.role as UserRole) || "VIEWER",
    Boolean(existing.user.disabledAt)
  );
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
      actorUser: {
        select: { id: true, name: true, avatarColor: true, avatarUrl: true, role: true },
      },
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
