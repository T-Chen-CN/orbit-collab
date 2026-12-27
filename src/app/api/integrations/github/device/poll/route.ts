import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceKeyRateLimit, getClientIp } from "@/server/security/rate-limit";
import { pollGitHubDeviceFlow } from "@/server/services/github-oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pollSchema = z.object({
  flowId: z.string().min(1).max(128),
});

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const ip = getClientIp(request);
    enforceKeyRateLimit("github-device-poll", `${actor.userId}:${ip}`, 60, 60_000);
    const { flowId } = pollSchema.parse(await readBoundedJson(request));
    const result = await pollGitHubDeviceFlow(actor, flowId);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
