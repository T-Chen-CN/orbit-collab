import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { enforceKeyRateLimit, getClientIp } from "@/server/security/rate-limit";
import { syncProjectGitHubRepo } from "@/server/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; repoId: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id, repoId } = await context.params;
    const ip = getClientIp(request);
    enforceKeyRateLimit("github-repo-sync", `${id}:${ip}`, 15, 60_000);
    const result = await syncProjectGitHubRepo(actor, id, repoId);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
