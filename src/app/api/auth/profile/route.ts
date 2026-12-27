import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import * as userService from "@/server/services/user.service";

const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "请输入姓名").max(60, "姓名不能超过 60 个字符").optional(),
  title: z.string().trim().min(1, "请输入职位 / 头衔").max(60, "职位不能超过 60 个字符").optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "头像颜色需为 6 位十六进制色值")
    .optional(),
  avatarUrl: z.string().max(400_000, "头像图片过大").nullable().optional(),
});

export async function PATCH(request: Request) {
  try {
    enforceRateLimit(request, "auth-update-profile", 30, 5 * 60_000);
    const actor = await requireActor(request);
    const body = updateProfileSchema.parse(await readBoundedJson(request));
    const user = await userService.updateMyProfile(actor, body);
    return ok({ user });
  } catch (err) {
    return handleApiError(err);
  }
}
