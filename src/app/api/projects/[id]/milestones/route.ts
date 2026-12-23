import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const schema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = schema.parse(await readBoundedJson(request));
    const milestone = await projectService.createMilestone(actor, id, body);
    return ok({ milestone }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
