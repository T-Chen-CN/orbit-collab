import { NextResponse } from "next/server";
import { AppError } from "@/server/auth/types";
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
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

async function parseTokenBody(request: Request): Promise<Record<string, string>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const json = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(json)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }
  const text = await request.text();
  const params = new URLSearchParams(text);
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
      return NextResponse.json(result, {
        headers: { ...CORS, "Cache-Control": "no-store" },
      });
    }

    if (grantType === "refresh_token") {
      const result = await refreshOAuthToken(
        params.refresh_token ?? "",
        params.client_id || undefined
      );
      return NextResponse.json(result, {
        headers: { ...CORS, "Cache-Control": "no-store" },
      });
    }

    if (grantType === "urn:ietf:params:oauth:grant-type:device_code") {
      const result = await pollDeviceToken(params.device_code ?? "");
      return NextResponse.json(result, {
        headers: { ...CORS, "Cache-Control": "no-store" },
      });
    }

    return NextResponse.json(
      {
        error: "unsupported_grant_type",
        error_description: `不支持的 grant_type：${grantType || "(空)"}`,
      },
      { status: 400, headers: CORS }
    );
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
    console.error("[OAuth Token Error]", err);
    return NextResponse.json(
      { error: "server_error", error_description: "OAuth 令牌服务内部错误" },
      { status: 500, headers: CORS }
    );
  }
}
