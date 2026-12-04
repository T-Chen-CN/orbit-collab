import { assertSameOriginCsrf, clearSessionCookie } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";

export async function POST(request: Request) {
  try {
    assertSameOriginCsrf(request, { allowEmptyBodyWithoutContentType: true });
    await clearSessionCookie();
    return ok({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
