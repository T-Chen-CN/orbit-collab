import { z } from "zod";
import { requireActor, setSessionCookie } from "@/lib/auth/session";
import { handleApiError, ok } from "@/lib/http";
import * as userService from "@/lib/services/user.service";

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
    const body = resetSchema.parse(await request.json());
    const result = await userService.adminResetUserPassword(actor, id, body.newPassword);
    if (result.isSelf) {
      await setSessionCookie(actor.userId, result.tokenVersion);
    }
    return ok({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
