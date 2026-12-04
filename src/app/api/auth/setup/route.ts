import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/lib/auth/session";
import { handleApiError, ok } from "@/lib/http";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { getSetupStatus, initializeFirstAdmin } from "@/lib/services/setup.service";

export const dynamic = "force-dynamic";

const setupSchema = z.object({
  email: z.string().email("请输入有效的邮箱地址"),
  name: z.string().trim().min(1, "请输入管理员姓名").max(60, "姓名不能超过 60 个字符"),
  title: z.string().trim().max(60, "职位不能超过 60 个字符").optional(),
  password: z
    .string()
    .min(8, "密码至少需要 8 位字符")
    .max(128, "密码长度不能超过 128 位字符"),
  setupToken: z.string().optional(),
  dailyCapacityHours: z.coerce.number().min(0.5).max(24).optional(),
});

export async function GET() {
  try {
    const status = await getSetupStatus();
    return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    // Tight rate limit prevents brute-forcing ORBIT_SETUP_TOKEN on public deployments
    enforceRateLimit(request, "auth-setup-ip", 10, 15 * 60_000);

    const body = await request.json();
    const parsed = setupSchema.parse(body);

    const admin = await initializeFirstAdmin({
      email: parsed.email,
      name: parsed.name,
      title: parsed.title,
      password: parsed.password,
      setupToken: parsed.setupToken,
      dailyCapacityHours: parsed.dailyCapacityHours,
    });

    await setSessionCookie(admin.id, admin.tokenVersion);

    return ok(
      {
        user: {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          title: admin.title,
          avatarColor: admin.avatarColor,
          role: admin.role,
          dailyCapacityHours: admin.dailyCapacityHours,
          scopes: ["read", "write", "admin"],
        },
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
