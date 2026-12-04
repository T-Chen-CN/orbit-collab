import { assertScope } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import {
  disconnectGitHub,
  getGitHubConnectionStatus,
} from "@/server/services/github-oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertScope(actor, "read", "查看 GitHub 连接状态");
    const status = await getGitHubConnectionStatus();
    return ok(status);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireActor(request);
    const result = await disconnectGitHub(actor);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
