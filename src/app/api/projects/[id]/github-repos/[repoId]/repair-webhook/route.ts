import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { repairProjectGitHubRepoWebhook } from "@/server/services/git-webhook.service";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; repoId: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id, repoId } = await context.params;
    const result = await repairProjectGitHubRepoWebhook(
      actor,
      id,
      repoId,
      getPublicOrigin(request)
    );
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
