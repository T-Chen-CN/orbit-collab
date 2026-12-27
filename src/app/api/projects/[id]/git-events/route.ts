import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import {
  listProjectGitEvents,
  recordProjectGitEvent,
} from "@/server/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const recordEventSchema = z.object({
  provider: z.enum(["GITHUB", "GITEE", "GIT"]).optional(),
  repoFullName: z.string().max(150).optional(),
  kind: z.string().max(40).optional(),
  ref: z.string().max(160).optional(),
  title: z.string().max(240).optional(),
  url: z.string().max(500).optional(),
  state: z.string().max(40).optional(),
  author: z.string().max(100).optional(),
  occurredAt: z.string().nullable().optional(),
  metadata: z.record(z.unknown()).nullable().optional(),
  taskIds: z.array(z.string().min(1)).max(50).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const rawAttr = searchParams.get("attribution");
    const attribution =
      rawAttr === "unlinked" || rawAttr === "linked" || rawAttr === "all" ? rawAttr : "all";
    const rawProvider = searchParams.get("provider")?.trim().toUpperCase();
    const provider =
      rawProvider === "GITHUB" || rawProvider === "GITEE" || rawProvider === "GIT"
        ? rawProvider
        : undefined;

    const rawLimit = searchParams.get("limit");
    const parsedLimit = rawLimit ? Number(rawLimit) : undefined;
    const data = await listProjectGitEvents(actor, id, {
      attribution,
      provider,
      kind: searchParams.get("kind") || undefined,
      repoFullName: searchParams.get("repo") || undefined,
      taskIdOrKey: searchParams.get("task") || undefined,
      search: searchParams.get("q") || undefined,
      limit:
        parsedLimit && Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.floor(parsedLimit)
          : undefined,
    });
    return ok(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = recordEventSchema.parse(await readBoundedJson(request));
    const result = await recordProjectGitEvent(actor, id, body);
    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
