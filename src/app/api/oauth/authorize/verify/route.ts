import { z } from "zod";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { validateAuthorizationRequest } from "@/server/services/oauth.service";

const verifySchema = z.object({
  clientId: z.string().max(128).default(""),
  redirectUri: z.string().max(2048).default(""),
});

/**
 * JSON POST verification endpoint for the OAuth consent page.
 * Avoids placing `http://127.0.0.1` loopback URLs inside GET query strings where
 * upstream WAFs or reverse proxies may sanitize or strip query parameters.
 */
export async function POST(request: Request) {
  try {
    enforceRateLimit(request, "oauth-authorize-validate", 60, 5 * 60_000);
    const body = verifySchema.parse(await readBoundedJson(request, 32 * 1024));
    const validation = await validateAuthorizationRequest(body.clientId, body.redirectUri);
    return ok(validation);
  } catch (err) {
    return handleApiError(err);
  }
}
