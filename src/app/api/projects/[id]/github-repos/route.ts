import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { bindProjectGitHubRepo } from "@/server/services/git-webhook.service";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bindSchema = z.object({
  repoFullName: z.string().min(3).max(160),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const { repoFullName } = bindSchema.parse(await request.json());
    const result = await bindProjectGitHubRepo(actor, id, repoFullName, getPublicOrigin(request));
    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
