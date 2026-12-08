import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyDummyPassword, verifyPassword } from "@/server/auth/password";
import { setSessionCookie } from "@/server/auth/session";
import { AppError } from "@/server/auth/types";
import { handleApiError, readBoundedText } from "@/server/http";
import { prisma } from "@/server/prisma";
import { enforceKeyRateLimit, enforceRateLimit, getClientIp } from "@/server/security/rate-limit";

const loginSchema = z.object({
  email: z.string().email("请输入有效的邮箱地址").max(254),
  password: z.string().min(1, "请输入密码").max(128, "密码长度不能超过 128 位字符"),
});

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "auth-login-ip", 25, 60_000);
    const raw = await readBoundedText(request, 16 * 1024);
    const body = JSON.parse(raw);
    const { email, password } = loginSchema.parse(body);
    const normalizedEmail = email.trim().toLowerCase();
    const clientIp = getClientIp(request);

    // Composite (IP, email) throttling prevents both brute-force and remote single-email lockout DoS
    enforceKeyRateLimit("auth-login-ip-email", `${clientIp}:${normalizedEmail}`, 12, 5 * 60_000);
    // Secondary broad account shield against distributed credential stuffing
    enforceKeyRateLimit("auth-login-email-global", normalizedEmail, 40, 15 * 60_000);

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      await verifyDummyPassword(password);
      throw new AppError("账号或密码不正确。", 401, "INVALID_CREDENTIALS");
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new AppError("账号或密码不正确。", 401, "INVALID_CREDENTIALS");
    }

    if (user.disabledAt) {
      throw new AppError("该账号已被管理员停用，无法登录。", 403, "ACCOUNT_DISABLED");
    }

    await setSessionCookie(user.id, user.tokenVersion);

    return NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          title: user.title,
          avatarColor: user.avatarColor,
          avatarUrl: user.avatarUrl ?? null,
          role: user.role,
          dailyCapacityHours: user.dailyCapacityHours,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
