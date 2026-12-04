import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as projectService from "@/server/services/project.service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const workspace = await projectService.getProjectWorkspace(actor, id);
    return ok(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}
