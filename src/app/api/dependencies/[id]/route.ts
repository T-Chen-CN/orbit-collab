import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as taskService from "@/server/services/task.service";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const result = await taskService.removeTaskDependency(actor, id);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
