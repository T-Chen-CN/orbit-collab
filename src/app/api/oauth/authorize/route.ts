import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import {
  approveAuthorizationCode,
  validateAuthorizationRequest,
} from "@/server/services/oauth.service";

const approveSchema = z.object({
  clientId: z.string().min(1),
  redirectUri: z.string().min(1),
  codeChallenge: z.string().min(10),
  codeChallengeMethod: z.string().default("S256"),
  state: z.string().nullable().optional(),
  scopes: z.array(z.enum(["read", "write", "admin"])).min(1),
  onlyAssignedToSelf: z.boolean().optional().default(false),
  allowedProjectIds: z.array(z.string()).nullable().optional(),
});

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const clientId = searchParams.get("client_id") ?? "";
    const redirectUri = searchParams.get("redirect_uri") ?? "";
    const validation = await validateAuthorizationRequest(clientId, redirectUri);
    return ok(validation);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = approveSchema.parse(await request.json());
    const result = await approveAuthorizationCode(actor, body);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
