import { z } from "zod";
import { assertScope } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import {
  connectGiteeWithPat,
  disconnectGitee,
  getGiteeConnectionStatus,
} from "@/server/services/gitee.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patSchema = z.object({
  accessToken: z.string().min(8, "请输入有效的 Gitee 私人令牌").max(256),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertScope(actor, "read", "查看 Gitee 连接状态");
    const status = await getGiteeConnectionStatus();
    return ok(status);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "gitee-pat-connect", 10, 5 * 60_000);
    const actor = await requireActor(request);
    const { accessToken } = patSchema.parse(await readBoundedJson(request, 16 * 1024));
    const connection = await connectGiteeWithPat(actor, accessToken);
    return ok({ connection }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireActor(request);
    const result = await disconnectGitee(actor);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
