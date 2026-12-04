import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import { listGitHubRemoteRepos } from "@/server/services/github-oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const url = new URL(request.url);
    const query = url.searchParams.get("q") ?? "";
    const rawPage = Number(url.searchParams.get("page") ?? "1");
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const data = await listGitHubRemoteRepos(actor, { query, page });
    return ok(data);
  } catch (err) {
    return handleApiError(err);
  }
}
