import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import { linkGitEventsToTask } from "@/server/services/git-webhook.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const manualEventSchema = z.object({
  provider: z.enum(["GITHUB", "GIT"]).optional(),
  repoFullName: z.string().max(150).optional(),
  kind: z.string().max(40).optional(),
  ref: z.string().max(160).optional(),
  title: z.string().max(240).optional(),
  url: z.string().max(500).optional(),
  state: z.string().max(40).optional(),
  author: z.string().max(100).optional(),
  occurredAt: z.string().nullable().optional(),
  metadata: z.record(z.unknown()).nullable().optional(),
});

const linkSchema = z.object({
  gitEventIds: z.array(z.string().min(1)).max(100).optional(),
  events: z.array(manualEventSchema).max(100).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = linkSchema.parse(await readBoundedJson(request));
    const result = await linkGitEventsToTask(actor, id, body);
    return ok(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
