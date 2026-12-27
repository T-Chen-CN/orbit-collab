import { z } from "zod";
import { requireActor, setSessionCookie } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as userService from "@/server/services/user.service";

const resetSchema = z.object({
  newPassword: z.string().min(8, "新密码至少需要 8 位字符").max(128),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = resetSchema.parse(await readBoundedJson(request));
    const result = await userService.adminResetUserPassword(actor, id, body.newPassword);
    if (result.isSelf) {
      await setSessionCookie(actor.userId, result.tokenVersion, actor.sessionId);
    }
    return ok({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
