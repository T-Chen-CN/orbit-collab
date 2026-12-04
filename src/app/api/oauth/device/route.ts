import { NextResponse } from "next/server";
import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import {
  createDeviceAuthorization,
  decideDeviceAuthorization,
  getPublicOrigin,
  lookupDeviceCode,
} from "@/server/services/oauth.service";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/**
 * Agent calls POST /api/oauth/device (unauthenticated) to receive a clickable login URL
 * (`verification_uri_complete`) and a `device_code` to poll at POST /api/oauth/token.
 */
export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "oauth-device-create", 30, 5 * 60_000);
    const contentType = request.headers.get("content-type") ?? "";
    let clientName = "AI Agent";
    let scope = "read write";

    if (contentType.includes("application/json")) {
      const body = (await request.json().catch(() => ({}))) as {
        client_name?: string;
        scope?: string;
      };
      if (body.client_name) clientName = body.client_name;
      if (body.scope) scope = body.scope;
    } else {
      const text = await request.text();
      if (text) {
        const params = new URLSearchParams(text);
        if (params.get("client_name")) clientName = params.get("client_name")!;
        if (params.get("scope")) scope = params.get("scope")!;
      }
    }

    const origin = getPublicOrigin(request);
    const result = await createDeviceAuthorization(origin, { clientName, scope });
    return NextResponse.json(result, { status: 200, headers: CORS });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(request: Request) {
  try {
    enforceRateLimit(request, "oauth-device-lookup", 40, 5 * 60_000);
    const { searchParams } = new URL(request.url);
    const code = searchParams.get("code") ?? "";
    if (!code) {
      return NextResponse.json({ error: "缺少授权码 code" }, { status: 400 });
    }
    const info = await lookupDeviceCode(code);
    return ok({ device: info });
  } catch (err) {
    return handleApiError(err);
  }
}

const decideSchema = z.object({
  userCode: z.string().min(1),
  approve: z.boolean(),
  scopes: z.array(z.enum(["read", "write", "admin"])).optional(),
  onlyAssignedToSelf: z.boolean().optional().default(false),
  allowedProjectIds: z.array(z.string()).nullable().optional(),
});

export async function PATCH(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = decideSchema.parse(await request.json());
    const result = await decideDeviceAuthorization(actor, body);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
