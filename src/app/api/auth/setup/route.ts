import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/server/auth/session";
import { AppError } from "@/server/auth/types";
import { handleApiError, readBoundedJson } from "@/server/http";
import { enforceKeyRateLimit, enforceRateLimit } from "@/server/security/rate-limit";
import { getSetupStatus, initializeFirstAdmin } from "@/server/services/setup.service";

export const dynamic = "force-dynamic";

const setupSchema = z.object({
  email: z.string().email("请输入有效的邮箱地址"),
  name: z.string().trim().min(1, "请输入管理员姓名").max(60, "姓名不能超过 60 个字符"),
  title: z.string().trim().max(60, "职位不能超过 60 个字符").optional(),
  password: z
    .string()
    .min(8, "密码至少需要 8 位字符")
    .max(128, "密码长度不能超过 128 位字符"),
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

    enforceRateLimit(request, "auth-setup-ip", 10, 15 * 60_000);
    enforceKeyRateLimit("auth-setup-global", "setup", 30, 15 * 60_000);

    const body = await readBoundedJson(request, 32 * 1024);
    const parsed = setupSchema.parse(body);

    const admin = await initializeFirstAdmin({
      email: parsed.email,
      name: parsed.name,
      title: parsed.title,
      password: parsed.password,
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
