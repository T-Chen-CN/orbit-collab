import { z } from "zod";
import { requireActor } from "@/lib/auth/session";
import { handleApiError, ok } from "@/lib/http";
import * as taskService from "@/lib/services/task.service";

const schema = z.object({
  hours: z.number().positive().max(200),
  note: z.string().optional(),
  loggedDate: z.string().nullable().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = schema.parse(await request.json());
    const timeLog = await taskService.logTaskTime(actor, id, body);
    return ok({ timeLog }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
