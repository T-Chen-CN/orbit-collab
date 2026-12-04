import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import * as mcpTokenService from "@/server/services/mcp-token.service";

const createTokenSchema = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(z.enum(["read", "write", "admin"])).min(1),
  onlyAssignedToSelf: z.boolean().optional().default(false),
  allowedProjectIds: z.array(z.string().min(1)).max(100).nullable().optional(),
  expiresInDays: z.number().int().positive().max(365).nullable().optional(),
});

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

export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "mcp-token-create", 20, 5 * 60_000);
    const actor = await requireActor(request);
    const body = createTokenSchema.parse(await request.json());
    const token = await mcpTokenService.createMcpToken(actor, body);
    return ok({ token }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
