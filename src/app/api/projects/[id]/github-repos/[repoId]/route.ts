import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { unbindProjectGitHubRepo } from "@/server/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; repoId: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id, repoId } = await context.params;
    const result = await unbindProjectGitHubRepo(actor, id, repoId);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
