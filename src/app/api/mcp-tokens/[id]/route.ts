import { requireActor } from "@/lib/auth/session";
import { handleApiError, ok } from "@/lib/http";
import * as mcpTokenService from "@/lib/services/mcp-token.service";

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
