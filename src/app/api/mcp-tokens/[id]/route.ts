import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import * as mcpTokenService from "@/server/services/mcp-token.service";

const renameTokenSchema = z.object({
  name: z.string().trim().min(1, "客户端名称不能为空").max(80, "客户端名称不能超过 80 个字符"),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    enforceRateLimit(request, "mcp-token-rename", 30, 5 * 60_000);
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = renameTokenSchema.parse(await readBoundedJson(request));
    const token = await mcpTokenService.renameMcpToken(actor, id, body.name);
    return ok({ token });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const result = await mcpTokenService.revokeMcpToken(actor, id);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
