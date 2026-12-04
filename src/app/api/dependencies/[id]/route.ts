import { requireActor } from "@/lib/auth/session";
import { handleApiError, ok } from "@/lib/http";
import * as taskService from "@/lib/services/task.service";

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
