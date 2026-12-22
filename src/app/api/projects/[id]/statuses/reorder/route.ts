import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const reorderSchema = z.object({
  statusIds: z.array(z.string().min(1)).min(1).max(100),
});

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = reorderSchema.parse(await readBoundedJson(request));
    const statuses = await projectService.reorderWorkflowStatuses(actor, id, body.statusIds);
    return ok({ statuses });
  } catch (err) {
    return handleApiError(err);
  }
}
