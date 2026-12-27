import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import {
  getProjectGitIntegration,
  updateProjectGitConfig,
} from "@/server/services/git-webhook.service";
import { getPublicOrigin } from "@/server/services/oauth.service";

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  rotateSecret: z.boolean().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const data = await getProjectGitIntegration(actor, id, getPublicOrigin(request));
    return ok(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = patchSchema.parse(await readBoundedJson(request));
    const config = await updateProjectGitConfig(actor, id, body, getPublicOrigin(request));
    return ok({ config });
  } catch (err) {
    return handleApiError(err);
  }
}
