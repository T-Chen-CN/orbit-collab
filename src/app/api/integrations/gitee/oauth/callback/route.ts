import { NextResponse } from "next/server";
import { getHumanActor } from "@/server/auth/session";
import { completeGiteeOAuthCallback } from "@/server/services/gitee.service";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = getPublicOrigin(request);
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim() || "";
  const state = url.searchParams.get("state")?.trim() || "";
  const error = url.searchParams.get("error")?.trim() || "";

  if (error || !code || !state) {
    return NextResponse.redirect(`${origin}/?gitee_oauth=cancelled`, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const actor = await getHumanActor();
    if (!actor || actor.role !== "ADMIN") {
      return NextResponse.redirect(`${origin}/?gitee_oauth=unauthorized`, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    await completeGiteeOAuthCallback(actor, code, state);
    return NextResponse.redirect(`${origin}/?gitee_oauth=connected`, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.redirect(`${origin}/?gitee_oauth=failed`, {
      headers: { "Cache-Control": "no-store" },
    });
  }
}
