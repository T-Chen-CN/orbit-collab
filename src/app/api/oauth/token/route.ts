import { NextResponse } from "next/server";
import { AppError, RateLimitError } from "@/server/auth/types";
import { readBoundedText } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import {
  exchangeAuthorizationCode,
  OAuthProtocolError,
  pollDeviceToken,
  refreshOAuthToken,
} from "@/server/services/oauth.service";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

async function parseTokenBody(request: Request): Promise<Record<string, string>> {
  const raw = await readBoundedText(request, 64 * 1024);
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new OAuthProtocolError("invalid_request", "令牌请求 JSON 格式无效。");
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }
  const params = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "oauth-token", 60, 60_000);
    const params = await parseTokenBody(request);
    const grantType = params.grant_type;

    if (grantType === "authorization_code") {
      const result = await exchangeAuthorizationCode({
        code: params.code ?? "",
        codeVerifier: params.code_verifier ?? "",
        clientId: params.client_id || undefined,
        redirectUri: params.redirect_uri || undefined,
      });
      return NextResponse.json(result, { headers: CORS });
    }

    if (grantType === "refresh_token") {
      const result = await refreshOAuthToken(
        params.refresh_token ?? "",
        params.client_id || undefined
      );
      return NextResponse.json(result, { headers: CORS });
    }

    if (grantType === "urn:ietf:params:oauth:grant-type:device_code") {
      const result = await pollDeviceToken(params.device_code ?? "");
      return NextResponse.json(result, { headers: CORS });
    }

    return NextResponse.json(
      {
        error: "unsupported_grant_type",
        error_description: `不支持的 grant_type：${grantType || "(空)"}`,
      },
      { status: 400, headers: CORS }
    );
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
    if (err instanceof SyntaxError) {
      return NextResponse.json(
        { error: "invalid_request", error_description: "请求体 JSON 格式无效。" },
        { status: 400, headers: CORS }
      );
    }
    if (err instanceof AppError) {
      return NextResponse.json(
        { error: err.code.toLowerCase(), error_description: err.message },
        { status: err.status, headers: CORS }
      );
    }
    console.error("[OAuth Token Error]", err);
    return NextResponse.json(
      { error: "server_error", error_description: "OAuth 令牌服务内部错误" },
      { status: 500, headers: CORS }
    );
  }
}
