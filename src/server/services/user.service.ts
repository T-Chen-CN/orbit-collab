import { assertValidPassword, hashPassword, verifyPassword } from "@/server/auth/password";
import { assertScope, hasScope } from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { emitRealtime, recordActivity, writeActivityLog } from "./activity.service";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const AVATAR_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
const MAX_AVATAR_BYTES = 256 * 1024;
const ADMIN_ROLE_LOCK_KEY = 7465737402n;

function normalizeAvatarUrl(input: string | null | undefined): string | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = AVATAR_DATA_URL_RE.exec(trimmed);
  if (!match) {
    throw new AppError(
      "头像图片格式仅支持 PNG、JPG 或 WebP（不支持 SVG 或外部链接）。",
      400,
      "INVALID_AVATAR"
    );
  }

  const mimeSubtype = match[1];
  const base64Body = match[2];
  const buf = Buffer.from(base64Body, "base64");
  if (buf.byteLength === 0 || buf.byteLength > MAX_AVATAR_BYTES) {
    throw new AppError("头像图片体积不能超过 256KB，请重新选择或压缩后再上传。", 400, "AVATAR_TOO_LARGE");
  }

  // Magic-byte verification so MIME header cannot be spoofed
  const isPng =
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  const isJpeg = buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp =
    buf.byteLength >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP";

  if (
    (mimeSubtype === "png" && !isPng) ||
    (mimeSubtype === "jpeg" && !isJpeg) ||
    (mimeSubtype === "webp" && !isWebp)
  ) {
    throw new AppError("头像文件内容与图片格式不匹配。", 400, "INVALID_AVATAR");
  }

  return trimmed;
}

function normalizeHexColor(input: string | undefined, fallback: string): string {
  if (!input) return fallback;
  const trimmed = input.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new AppError("颜色格式无效，请使用 6 位十六进制颜色值（如 #6366f1）。", 400, "INVALID_COLOR");
  }
  return trimmed.toLowerCase();
}

export async function listTeamUsers(
  actor: ActorContext,
  options?: { includeDisabled?: boolean }
) {
  assertScope(actor, "read", "查看团队成员");

  const isAdmin = hasScope(actor, "admin");
  const includeDisabled = Boolean(options?.includeDisabled) && isAdmin;
  const users = await prisma.user.findMany({
    where: includeDisabled ? undefined : { disabledAt: null },
    orderBy: [{ disabledAt: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      email: true,
      name: true,
      title: true,
      avatarColor: true,
      avatarUrl: true,
      role: true,
      dailyCapacityHours: true,
      disabledAt: true,
      createdAt: true,
      _count: {
        select: {
          assignedTasks: true,
          createdTasks: true,
          timeLogs: true,
          activities: true,
        },
      },
    },
  });

  return users.map((u) => {
    const hasHistory =
      u._count.assignedTasks > 0 ||
      u._count.createdTasks > 0 ||
      u._count.timeLogs > 0 ||
      u._count.activities > 0;
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      title: u.title,
      avatarColor: u.avatarColor,
      avatarUrl: u.avatarUrl ?? null,
      role: u.role,
      dailyCapacityHours: u.dailyCapacityHours,
      disabledAt: u.disabledAt?.toISOString() ?? null,
      isDisabled: Boolean(u.disabledAt),
      canDelete: isAdmin && !hasHistory && u.id !== actor.userId,
      createdAt: u.createdAt.toISOString(),
    };
  });
}

export async function createTeamUser(
  actor: ActorContext,
  input: {
    email: string;
    name: string;
    title?: string;
    role: string;
    password: string;
    dailyCapacityHours?: number;
    avatarColor?: string;
  }
) {
  assertScope(actor, "admin", "添加团队成员");

  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError("请输入有效的成员邮箱地址。", 400);
  }
  if (!name || name.length > 60) {
    throw new AppError("成员姓名不能为空且不超过 60 个字符。", 400);
  }
  if (!["ADMIN", "MEMBER", "VIEWER"].includes(input.role)) {
    throw new AppError("无效的角色类型。", 400);
  }
  assertValidPassword(input.password, { fieldLabel: "初始密码" });

  const capacity = input.dailyCapacityHours ?? 8;
  if (!Number.isFinite(capacity) || capacity < 0.5 || capacity > 24) {
    throw new AppError("每日标准工时产能需在 0.5 ~ 24 小时之间。", 400);
  }
  const avatarColor = normalizeHexColor(input.avatarColor, "#6366f1");

  const dup = await prisma.user.findUnique({ where: { email } });
  if (dup) throw new AppError("该邮箱已被使用。", 409, "CONFLICT");

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      email,
      name,
      title: input.title?.trim().slice(0, 60) || "研发工程师",
      role: input.role,
      passwordHash,
      dailyCapacityHours: capacity,
      avatarColor,
    },
    select: {
      id: true,
      email: true,
      name: true,
      title: true,
      avatarColor: true,
      avatarUrl: true,
      role: true,
      dailyCapacityHours: true,
      disabledAt: true,
    },
  });

  await recordActivity(prisma, actor, {
    action: "MEMBER_CREATED",
    summary: `添加成员「${user.name}（${user.role}）」`,
    realtimeType: "TEAM_UPDATED",
  });

  return {
    ...user,
    disabledAt: user.disabledAt?.toISOString() ?? null,
    isDisabled: Boolean(user.disabledAt),
    canDelete: true,
  };
}

export async function updateTeamUser(
  actor: ActorContext,
  userId: string,
  input: {
    name?: string;
    title?: string;
    role?: string;
    dailyCapacityHours?: number;
    disabled?: boolean;
  }
) {
  assertScope(actor, "admin", "修改成员权限或产能");

  if (
    input.dailyCapacityHours !== undefined &&
    (!Number.isFinite(input.dailyCapacityHours) ||
      input.dailyCapacityHours < 0.5 ||
      input.dailyCapacityHours > 24)
  ) {
    throw new AppError("每日标准工时产能需在 0.5 ~ 24 小时之间。", 400);
  }

  let roleChanged = false;
  let isDisabling = false;
  let isEnabling = false;

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { id: userId } });
    if (!existing) throw new AppError("成员不存在。", 404);

    if (existing.id === actor.userId && input.role && input.role !== "ADMIN") {
      throw new AppError("不能降级自己的管理员角色。", 400);
    }
    if (existing.id === actor.userId && input.disabled === true) {
      throw new AppError("不能停用当前登录的管理员账号。", 400);
    }

    const nextRole =
      input.role && ["ADMIN", "MEMBER", "VIEWER"].includes(input.role)
        ? input.role
        : existing.role;
    roleChanged = nextRole !== existing.role;
    isDisabling = input.disabled === true && !existing.disabledAt;
    isEnabling = input.disabled === false && Boolean(existing.disabledAt);

    // Serialize concurrent admin demotions/disables so at least 1 active ADMIN always remains
    const removingActiveAdmin =
      existing.role === "ADMIN" &&
      !existing.disabledAt &&
      (nextRole !== "ADMIN" || isDisabling);

    if (removingActiveAdmin) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_ROLE_LOCK_KEY})`;
      const otherActiveAdmins = await tx.user.count({
        where: {
          role: "ADMIN",
          disabledAt: null,
          id: { not: existing.id },
        },
      });
      if (otherActiveAdmins === 0) {
        throw new AppError(
          "系统至少需要保留 1 名活跃管理员账号，无法停用或降级最后一位管理员。",
          409,
          "LAST_ADMIN_REQUIRED"
        );
      }
    }

    const shouldBumpTokenVersion = roleChanged || isDisabling;

    const nextUser = await tx.user.update({
      where: { id: userId },
      data: {
        name:
          input.name !== undefined
            ? input.name.trim().slice(0, 60) || existing.name
            : existing.name,
        title:
          input.title !== undefined
            ? input.title.trim().slice(0, 60) || existing.title
            : existing.title,
        role: nextRole,
        dailyCapacityHours:
          input.dailyCapacityHours !== undefined
            ? Number(input.dailyCapacityHours)
            : existing.dailyCapacityHours,
        disabledAt:
          input.disabled === true
            ? existing.disabledAt ?? new Date()
            : input.disabled === false
              ? null
              : existing.disabledAt,
        ...(shouldBumpTokenVersion ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: {
        id: true,
        email: true,
        name: true,
        title: true,
        avatarColor: true,
        role: true,
        dailyCapacityHours: true,
        disabledAt: true,
      },
    });

    if (isDisabling) {
      await tx.mcpToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    const summary = isDisabling
      ? `停用成员账号「${nextUser.name}」并吊销其全部会话与 MCP 令牌`
      : isEnabling
        ? `重新启用成员账号「${nextUser.name}」`
        : `更新成员「${nextUser.name}」配置（${nextUser.role} · ${nextUser.dailyCapacityHours}h/天）`;

    await writeActivityLog(tx, actor, {
      action: isDisabling ? "MEMBER_DISABLED" : isEnabling ? "MEMBER_ENABLED" : "MEMBER_UPDATED",
      summary,
    });

    return nextUser;
  });

  if (isDisabling) {
    emitRealtime(actor, {
      disabledUserId: userId,
      summary: `账号「${updated.name}」已停用`,
      realtimeType: "SESSION_REVOKED",
    });
  } else if (roleChanged) {
    // Sever active SSE streams holding stale role claims (e.g. demoted ADMIN)
    emitRealtime(actor, {
      revokedUserId: userId,
      summary: `成员「${updated.name}」的角色已变更，旧会话已失效`,
      realtimeType: "SESSION_REVOKED",
    });
  }

  emitRealtime(actor, {
    summary: `更新了成员「${updated.name}」信息`,
    realtimeType: "TEAM_UPDATED",
  });

  return {
    ...updated,
    disabledAt: updated.disabledAt?.toISOString() ?? null,
    isDisabled: Boolean(updated.disabledAt),
  };
}

export async function updateMyProfile(
  actor: ActorContext,
  input: {
    name?: string;
    title?: string;
    avatarColor?: string;
    avatarUrl?: string | null;
  }
) {
  if (actor.actorType !== "HUMAN") {
    throw new PermissionError("修改个人资料仅支持人工在网页端操作。", 403);
  }

  const user = await prisma.user.findUnique({ where: { id: actor.userId } });
  if (!user || user.disabledAt) {
    throw new PermissionError("账号不存在或已停用。", 401);
  }

  let nextName = user.name;
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed || trimmed.length > 60) {
      throw new AppError("姓名不能为空且不超过 60 个字符。", 400, "INVALID_NAME");
    }
    nextName = trimmed;
  }

  let nextTitle = user.title;
  if (input.title !== undefined) {
    const trimmed = input.title.trim();
    if (!trimmed || trimmed.length > 60) {
      throw new AppError("头衔 / 职位不能为空且不超过 60 个字符。", 400, "INVALID_TITLE");
    }
    nextTitle = trimmed;
  }

  const nextColor =
    input.avatarColor !== undefined
      ? normalizeHexColor(input.avatarColor, user.avatarColor)
      : user.avatarColor;
  const nextAvatarUrl =
    input.avatarUrl !== undefined ? normalizeAvatarUrl(input.avatarUrl) : user.avatarUrl;

  const updated = await prisma.user.update({
    where: { id: actor.userId },
    data: {
      name: nextName,
      title: nextTitle,
      avatarColor: nextColor,
      avatarUrl: nextAvatarUrl,
    },
    select: {
      id: true,
      email: true,
      name: true,
      title: true,
      avatarColor: true,
      avatarUrl: true,
      role: true,
      dailyCapacityHours: true,
    },
  });

  emitRealtime(actor, {
    summary: `更新了个人资料「${updated.name}」`,
    realtimeType: "TEAM_UPDATED",
  });

  return {
    ...updated,
    avatarUrl: updated.avatarUrl ?? null,
    scopes: actor.scopes,
  };
}

export async function changeMyPassword(
  actor: ActorContext,
  input: { currentPassword: string; newPassword: string }
) {
  if (actor.actorType !== "HUMAN") {
    throw new PermissionError("修改密码仅支持人工在网页端操作。", 403);
  }
  if (!input.currentPassword) {
    throw new AppError("请输入当前密码。", 400);
  }
  assertValidPassword(input.newPassword, { fieldLabel: "新密码" });
  if (input.newPassword === input.currentPassword) {
    throw new AppError("新密码不能与当前密码相同。", 400);
  }

  const user = await prisma.user.findUnique({ where: { id: actor.userId } });
  if (!user || user.disabledAt) {
    throw new PermissionError("账号不存在或已停用。", 401);
  }

  const valid = await verifyPassword(input.currentPassword, user.passwordHash);
  if (!valid) {
    throw new AppError("当前密码不正确。", 400, "INVALID_PASSWORD");
  }

  const passwordHash = await hashPassword(input.newPassword);
  const updated = await prisma.user.update({
    where: { id: actor.userId },
    data: {
      passwordHash,
      tokenVersion: { increment: 1 },
    },
    select: { id: true, tokenVersion: true },
  });

  // Sever SSE connections on all OTHER devices/sessions while preserving the current tab's session
  emitRealtime(actor, {
    revokedUserId: actor.userId,
    excludeSessionId: actor.sessionId ?? null,
    summary: "已修改个人登录密码，其他设备的会话已自动断开",
    realtimeType: "SESSION_REVOKED",
  });

  await recordActivity(prisma, actor, {
    targetUserId: actor.userId,
    action: "PASSWORD_CHANGED",
    summary: "修改了个人登录密码，其他设备的既有登录会话已自动失效",
  });

  return { ok: true, tokenVersion: updated.tokenVersion };
}

export async function adminResetUserPassword(
  actor: ActorContext,
  userId: string,
  newPassword: string
) {
  if (actor.actorType !== "HUMAN") {
    throw new PermissionError("重置成员密码仅支持管理员在网页端操作。", 403);
  }
  assertScope(actor, "admin", "重置成员密码");
  assertValidPassword(newPassword, { fieldLabel: "新密码" });

  const existing = await prisma.user.findUnique({ where: { id: userId } });
  if (!existing) throw new AppError("成员不存在。", 404);

  const passwordHash = await hashPassword(newPassword);
  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      tokenVersion: { increment: 1 },
    },
    select: { id: true, name: true, tokenVersion: true },
  });

  emitRealtime(actor, {
    revokedUserId: userId,
    excludeSessionId: userId === actor.userId ? (actor.sessionId ?? null) : null,
    summary: `成员「${updated.name}」的密码已被管理员重置`,
    realtimeType: "SESSION_REVOKED",
  });

  await recordActivity(prisma, actor, {
    targetUserId: userId,
    includeAdmins: true,
    action: "PASSWORD_RESET",
    summary: `管理员重置了成员「${updated.name}」的登录密码并使旧会话失效`,
    realtimeType: "TEAM_UPDATED",
  });

  return { ok: true, isSelf: userId === actor.userId, tokenVersion: updated.tokenVersion };
}

export async function deleteTeamUser(actor: ActorContext, userId: string) {
  if (actor.actorType !== "HUMAN") {
    throw new PermissionError("删除成员账号仅支持管理员在网页端操作。", 403);
  }
  assertScope(actor, "admin", "删除成员账号");

  if (userId === actor.userId) {
    throw new AppError("不能删除当前登录的管理员账号。", 400);
  }

  const deletedUser = await prisma.$transaction(async (tx) => {
    // Lock target user row to prevent TOCTOU race with concurrent task/timelog creation
    await tx.$executeRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;

    const existing = await tx.user.findUnique({
      where: { id: userId },
      include: {
        _count: {
          select: {
            assignedTasks: true,
            createdTasks: true,
            timeLogs: true,
            activities: true,
          },
        },
      },
    });
    if (!existing) throw new AppError("成员不存在。", 404);

    const historyTotal =
      existing._count.assignedTasks +
      existing._count.createdTasks +
      existing._count.timeLogs +
      existing._count.activities;

    if (historyTotal > 0) {
      throw new AppError(
        `成员「${existing.name}」已有历史任务、工时或操作记录，禁止物理删除。请使用「停用账号」以保留历史审计数据并吊销其所有权限。`,
        409,
        "USER_HAS_HISTORY"
      );
    }

    await tx.user.delete({ where: { id: userId } });
    await writeActivityLog(tx, actor, {
      action: "MEMBER_DELETED",
      summary: `物理删除了无历史记录的成员账号「${existing.name}（${existing.email}）」`,
    });
    return existing;
  });

  emitRealtime(actor, {
    disabledUserId: userId,
    summary: `删除了成员「${deletedUser.name}」`,
    realtimeType: "TEAM_UPDATED",
  });

  return { deleted: true };
}
