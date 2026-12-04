import { NextResponse } from "next/server";
import { assertScope } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { PermissionError } from "@/server/auth/types";
import { handleApiError } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { checkLatestRelease, getAppVersionInfo } from "@/server/version";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    if (actor.actorType !== "HUMAN") {
      throw new PermissionError("系统版本与更新检查仅限管理员在网页端查看。", 403);
    }
    assertScope(actor, "admin", "查看系统版本与更新");

    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get("refresh") === "true";
    if (forceRefresh) {
      enforceRateLimit(request, "system-version-refresh", 10, 60_000);
    }

    const current = getAppVersionInfo();
    const release = await checkLatestRelease({ forceRefresh });

    return NextResponse.json(
      { current, release },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
