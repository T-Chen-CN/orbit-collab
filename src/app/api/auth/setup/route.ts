import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/lib/auth/session";
import { AppError } from "@/lib/auth/types";
import { handleApiError } from "@/lib/http";
import { enforceKeyRateLimit, enforceRateLimit } from "@/lib/security/rate-limit";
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
  setupToken: z.string().max(256).optional(),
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
    // Reject non-JSON submissions (prevents simple cross-site text/plain form POSTs)
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new AppError("请求头 Content-Type 必须为 application/json。", 415, "UNSUPPORTED_MEDIA_TYPE");
    }

    // Both per-IP and global rate limits guard ORBIT_SETUP_TOKEN against brute-force
    enforceRateLimit(request, "auth-setup-ip", 10, 15 * 60_000);
    enforceKeyRateLimit("auth-setup-global", "setup", 30, 15 * 60_000);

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

    return NextResponse.json(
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
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
