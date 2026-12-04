import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/server/auth/session";
import { AppError } from "@/server/auth/types";
import { handleApiError } from "@/server/http";
import { prisma } from "@/server/prisma";
import { enforceKeyRateLimit, enforceRateLimit } from "@/server/security/rate-limit";

const loginSchema = z.object({
  email: z.string().email("请输入有效的邮箱地址"),
  password: z.string().min(1, "请输入密码").max(128, "密码长度不能超过 128 位字符"),
});

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "auth-login-ip", 25, 60_000);
    const body = await request.json();
    const { email, password } = loginSchema.parse(body);
    const normalizedEmail = email.trim().toLowerCase();

    // Per-account throttling prevents distributed / spoofed-IP credential stuffing
    enforceKeyRateLimit("auth-login-email", normalizedEmail, 12, 5 * 60_000);

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      throw new AppError("账号或密码不正确。", 401, "INVALID_CREDENTIALS");
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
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
