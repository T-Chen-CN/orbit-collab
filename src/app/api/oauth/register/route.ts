import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { AppError, RateLimitError } from "@/server/auth/types";
import { readBoundedText } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { OAuthProtocolError, registerOAuthClient } from "@/server/services/oauth.service";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
};

const registerSchema = z.object({
  client_name: z.string().max(120).optional(),
  redirect_uris: z.array(z.string().max(2048)).max(10).optional(),
  grant_types: z.array(z.string().max(120)).max(10).optional(),
});

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "oauth-register", 20, 5 * 60_000);
    const raw = await readBoundedText(request, 64 * 1024);
    const parsedJson = raw.trim() ? JSON.parse(raw) : {};
    const body = registerSchema.parse(parsedJson);
    const client = await registerOAuthClient(body);
    return NextResponse.json(client, { status: 201, headers: CORS });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json(
        { error: "rate_limited", error_description: err.message },
        { status: 429, headers: { ...CORS, "Retry-After": String(err.retryAfterSec) } }
      );
    }
    if (err instanceof OAuthProtocolError) {
      return NextResponse.json(
        { error: err.oauthError, error_description: err.message },
        { status: err.status, headers: CORS }
      );
    }
    if (err instanceof ZodError || err instanceof SyntaxError) {
      return NextResponse.json(
        { error: "invalid_client_metadata", error_description: "客户端注册元数据格式无效。" },
        { status: 400, headers: CORS }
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
