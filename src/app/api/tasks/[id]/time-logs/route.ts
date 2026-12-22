import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const schema = z.object({
  hours: z.number().min(0.1, "耗时至少需要 0.1 小时").max(200),
  note: z.string().max(500).optional(),
  loggedDate: z.string().nullable().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = schema.parse(await readBoundedJson(request));
    const timeLog = await taskService.logTaskTime(actor, id, body);
    return ok({ timeLog }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
