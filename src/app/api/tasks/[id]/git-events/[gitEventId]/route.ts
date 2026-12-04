import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { unlinkGitEventFromTask } from "@/server/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; gitEventId: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id, gitEventId } = await context.params;
    const result = await unlinkGitEventFromTask(actor, id, { gitEventId });
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
