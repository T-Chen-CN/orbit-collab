import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as userService from "@/server/services/user.service";

const patchSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  title: z.string().max(60).optional(),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).optional(),
  dailyCapacityHours: z.number().min(0.5, "每日标准工时产能至少 0.5 小时").max(24).optional(),
  disabled: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = patchSchema.parse(await readBoundedJson(request));
    const user = await userService.updateTeamUser(actor, id, body);
    return ok({ user });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const result = await userService.deleteTeamUser(actor, id);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
