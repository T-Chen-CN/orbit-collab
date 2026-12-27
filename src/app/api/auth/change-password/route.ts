import { z } from "zod";
import { requireActor, setSessionCookie } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import * as userService from "@/server/services/user.service";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "请输入当前密码"),
  newPassword: z.string().min(8, "新密码至少需要 8 位字符").max(128),
});

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "auth-change-password", 10, 5 * 60_000);
    const actor = await requireActor(request);
    const body = changePasswordSchema.parse(await readBoundedJson(request));
    const result = await userService.changeMyPassword(actor, body);
    // Refresh current browser cookie preserving sessionId while invalidating all other sessions
    await setSessionCookie(actor.userId, result.tokenVersion, actor.sessionId);
    return ok({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
