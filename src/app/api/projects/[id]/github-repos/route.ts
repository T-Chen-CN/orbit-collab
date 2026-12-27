import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { bindProjectGitHubRepo } from "@/server/services/git-webhook.service";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bindSchema = z.object({
  repoFullName: z.string().min(3).max(240),
  provider: z.enum(["GITHUB", "GITEE"]).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const { repoFullName, provider } = bindSchema.parse(await readBoundedJson(request));
    const result = await bindProjectGitHubRepo(
      actor,
      id,
      repoFullName,
      getPublicOrigin(request),
      provider ?? "GITHUB"
    );
    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
