import { NextResponse } from "next/server";
import { requireActor } from "@/server/auth/session";
import { handleApiError } from "@/server/http";
import { startGiteeOAuthAuthorizeUrl } from "@/server/services/gitee.service";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const origin = getPublicOrigin(request);
    const authUrl = startGiteeOAuthAuthorizeUrl(actor, origin);
    return NextResponse.redirect(authUrl, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
