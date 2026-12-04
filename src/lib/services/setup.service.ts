import crypto from "crypto";
import bcrypt from "bcryptjs";
import { AppError, PermissionError } from "@/lib/auth/types";
import { prisma } from "@/lib/prisma";

// Deterministic 64-bit PostgreSQL advisory lock key dedicated to first-run admin setup
const SETUP_ADVISORY_LOCK_KEY = 7465737401n;

const FORBIDDEN_WEAK_PASSWORDS = new Set([
  "orbit123",
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "password123",
  "admin123",
  "admin123456",
  "qwerty123",
  "replace_with_strong_admin_password",
]);

const FORBIDDEN_SETUP_TOKENS = new Set([
  "replace_with_random_setup_token",
  "changeme",
  "orbit-setup",
  "setup",
  "test",
  "12345678",
  "1234567890123456",
]);

function getConfiguredSetupToken(): string {
  return process.env.ORBIT_SETUP_TOKEN?.trim() || "";
}

export function isInsecureSetupToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return false;
  if (FORBIDDEN_SETUP_TOKENS.has(trimmed.toLowerCase())) return true;
  if (process.env.NODE_ENV === "production" && trimmed.length < 16) return true;
  return false;
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value).digest();
}

export function verifySetupToken(provided?: string | null): boolean {
  const configured = getConfiguredSetupToken();
  if (!configured) return true;
  const candidate = (provided ?? "").trim();
  if (!candidate) return false;
  return crypto.timingSafeEqual(sha256Digest(candidate), sha256Digest(configured));
}

export async function getSetupStatus(): Promise<{
  needsSetup: boolean;
  setupTokenRequired: boolean;
}> {
  const userCount = await prisma.user.count();
  const needsSetup = userCount === 0;
  return {
    needsSetup,
    setupTokenRequired: needsSetup && Boolean(getConfiguredSetupToken()),
  };
}

export interface InitializeAdminInput {
  email: string;
  name: string;
  title?: string;
  password: string;
  setupToken?: string;
  dailyCapacityHours?: number;
}

/**
 * Atomically initializes the first and only bootstrap ADMIN account on an empty database.
 * - Uses a PostgreSQL transaction-scoped advisory lock so concurrent first-run requests
 *   can never race to create two admin accounts.
 * - Permanently rejects all subsequent calls once >= 1 user exists (403 SETUP_ALREADY_COMPLETED).
 * - When ORBIT_SETUP_TOKEN is configured, verifies it in constant time to block public hijackers.
 */
export async function initializeFirstAdmin(input: InitializeAdminInput) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const title = (input.title?.trim() || "系统管理员").slice(0, 60);
  const password = input.password ?? "";
  const capacity = input.dailyCapacityHours ?? 8;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError("请输入有效的管理员邮箱地址。", 400, "INVALID_EMAIL");
  }
  if (!name || name.length > 60) {
    throw new AppError("管理员姓名不能为空且不超过 60 个字符。", 400, "INVALID_NAME");
  }
  if (password.length < 8 || password.length > 128) {
    throw new AppError("管理员密码长度需在 8 ~ 128 个字符之间。", 400, "WEAK_PASSWORD");
  }
  if (FORBIDDEN_WEAK_PASSWORDS.has(password.toLowerCase())) {
    throw new AppError("请勿使用常见弱密码或示例占位密码。", 400, "WEAK_PASSWORD");
  }
  if (!Number.isFinite(capacity) || capacity < 0.5 || capacity > 24) {
    throw new AppError("每日标准工时产能需在 0.5 ~ 24 小时之间。", 400, "INVALID_CAPACITY");
  }

  // Fast-path lock check before hashing or revealing token validation details
  const existingCount = await prisma.user.count();
  if (existingCount > 0) {
    throw new AppError(
      "系统已完成初始化，初始化入口已永久锁定，请直接登录。",
      403,
      "SETUP_ALREADY_COMPLETED"
    );
  }

  const configuredToken = getConfiguredSetupToken();
  if (configuredToken && isInsecureSetupToken(configuredToken)) {
    throw new AppError(
      "服务端 ORBIT_SETUP_TOKEN 配置不安全（疑似示例占位符或长度不足 16 位），请更换高强度随机口令后重启服务。",
      500,
      "INSECURE_SETUP_TOKEN"
    );
  }

  if (!verifySetupToken(input.setupToken)) {
    throw new PermissionError(
      "初始化口令不正确，请核对部署配置中的 ORBIT_SETUP_TOKEN。",
      403,
      "INVALID_SETUP_TOKEN"
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const created = await prisma.$transaction(async (tx) => {
    // Serialize concurrent first-run setup calls at the PostgreSQL level
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_ADVISORY_LOCK_KEY})`;

    const countInsideLock = await tx.user.count();
    if (countInsideLock > 0) {
      throw new AppError(
        "系统已完成初始化，初始化入口已永久锁定，请直接登录。",
        403,
        "SETUP_ALREADY_COMPLETED"
      );
    }

    const admin = await tx.user.create({
      data: {
        email,
        name,
        title,
        avatarColor: "#6366f1",
        passwordHash,
        role: "ADMIN",
        dailyCapacityHours: capacity,
      },
      select: {
        id: true,
        email: true,
        name: true,
        title: true,
        avatarColor: true,
        role: true,
        dailyCapacityHours: true,
        tokenVersion: true,
      },
    });

    await tx.activityLog.create({
      data: {
        actorUserId: admin.id,
        actorType: "HUMAN",
        action: "SYSTEM_INITIALIZED",
        summary: `通过首次交互引导完成了工作台初始化并创建初始管理员「${admin.name}」`,
      },
    });

    return admin;
  });

  return created;
}
