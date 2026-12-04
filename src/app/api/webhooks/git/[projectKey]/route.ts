import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/http";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { processGitWebhook } from "@/lib/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ projectKey: string }> }
) {
  try {
    enforceRateLimit(request, "git-webhook", 120, 60_000);
    const { projectKey } = await context.params;
    const rawBody = await request.text();
    let body: Record<string, unknown> = {};
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return NextResponse.json({ error: "无效的 JSON Webhook 负载" }, { status: 400 });
      }
    }

    const result = await processGitWebhook(projectKey, request.headers, rawBody, body);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
