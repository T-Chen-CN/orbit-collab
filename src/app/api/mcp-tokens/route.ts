import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as mcpTokenService from "@/server/services/mcp-token.service";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const [tokens, teamTokens, agentActivities] = await Promise.all([
      mcpTokenService.listMyMcpTokens(actor),
      actor.role === "ADMIN" ? mcpTokenService.listTeamMcpTokens(actor) : Promise.resolve([]),
      mcpTokenService.listRecentAgentActivities(actor),
    ]);
    return ok({ tokens, teamTokens, agentActivities });
  } catch (err) {
    return handleApiError(err);
  }
}
