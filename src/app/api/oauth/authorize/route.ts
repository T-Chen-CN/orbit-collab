import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import {
  approveAuthorizationCode,
  validateAuthorizationRequest,
} from "@/server/services/oauth.service";

const approveSchema = z.object({
  clientId: z.string().min(1).max(128),
  redirectUri: z.string().min(1).max(2048),
  codeChallenge: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/, "PKCE S256 code_challenge 须为 43 位 Base64URL 字符串"),
  codeChallengeMethod: z.string().default("S256"),
  state: z.string().max(1024).nullable().optional(),
  scopes: z.array(z.enum(["read", "write", "admin"])).min(1),
  onlyAssignedToSelf: z.boolean().optional().default(false),
  allowedProjectIds: z.array(z.string().min(1)).max(100).nullable().optional(),
  customName: z.string().trim().max(80).nullable().optional(),
});

export async function GET(request: Request) {
  try {
    enforceRateLimit(request, "oauth-authorize-validate", 60, 5 * 60_000);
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
    enforceRateLimit(request, "oauth-authorize-approve", 30, 5 * 60_000);
    const actor = await requireActor(request);
    const body = approveSchema.parse(await readBoundedJson(request));
    const result = await approveAuthorizationCode(actor, body);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
