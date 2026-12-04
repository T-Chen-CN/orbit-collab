import { NextResponse } from "next/server";
import { AppError } from "@/server/auth/types";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { OAuthProtocolError, registerOAuthClient } from "@/server/services/oauth.service";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "oauth-register", 20, 5 * 60_000);
    const body = (await request.json().catch(() => ({}))) as {
      client_name?: string;
      redirect_uris?: string[];
      grant_types?: string[];
    };
    const client = await registerOAuthClient(body);
    return NextResponse.json(client, { status: 201, headers: CORS });
  } catch (err) {
    if (err instanceof OAuthProtocolError) {
      return NextResponse.json(
        { error: err.oauthError, error_description: err.message },
        { status: err.status, headers: CORS }
      );
    }
    if (err instanceof AppError) {
      return NextResponse.json(
        { error: err.code.toLowerCase(), error_description: err.message },
        { status: err.status, headers: CORS }
      );
    }
    return NextResponse.json(
      { error: "server_error", error_description: "动态注册 MCP 客户端失败" },
      { status: 500, headers: CORS }
    );
  }
}
