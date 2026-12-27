import { NextResponse } from "next/server";
import { handleApiError, readBoundedText } from "@/server/http";
import { enforceKeyRateLimit, getClientIp } from "@/server/security/rate-limit";
import { processGitWebhook } from "@/server/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_WEBHOOK_BYTES = 1024 * 1024; // 1 MiB hard cap

export async function POST(
  request: Request,
  context: { params: Promise<{ projectKey: string }> }
) {
  try {
    const { projectKey } = await context.params;
    const clientIp = getClientIp(request);
    enforceKeyRateLimit("git-webhook", `${clientIp}:${projectKey.toUpperCase()}`, 120, 60_000);

    const rawBody = await readBoundedText(request, MAX_WEBHOOK_BYTES);
    let body: Record<string, unknown> = {};
    if (rawBody.trim()) {
      const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
      let jsonSource = rawBody;
      if (contentType.includes("application/x-www-form-urlencoded")) {
        const params = new URLSearchParams(rawBody);
        const hookPayload = params.get("hook") ?? params.get("payload");
        if (hookPayload) {
          jsonSource = hookPayload;
        }
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonSource);
      } catch {
        return NextResponse.json(
          { error: "无效的 JSON Webhook 负载" },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json(
          { error: "Webhook 负载必须为 JSON 对象" },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }
      body = parsed as Record<string, unknown>;
    }

    const result = await processGitWebhook(projectKey, request.headers, rawBody, body);
    return NextResponse.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
