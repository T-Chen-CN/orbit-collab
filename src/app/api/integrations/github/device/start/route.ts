import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { enforceKeyRateLimit, getClientIp } from "@/server/security/rate-limit";
import { startGitHubDeviceFlow } from "@/server/services/github-oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const ip = getClientIp(request);
    enforceKeyRateLimit("github-device-start", `${actor.userId}:${ip}`, 10, 60_000);
    const flow = await startGitHubDeviceFlow(actor);
    return ok(flow);
  } catch (err) {
    return handleApiError(err);
  }
}
