import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedText } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const MAX_RESTORE_BODY_BYTES = 256 * 1024;

const restoreSchema = z.object({
  restoreToken: z.string().min(1).max(200000),
});

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const raw = await readBoundedText(request, MAX_RESTORE_BODY_BYTES);
    if (!raw.trim()) {
      throw new SyntaxError("Empty JSON body");
    }
    const body = restoreSchema.parse(JSON.parse(raw));
    const result = await taskService.restoreDeletedTask(actor, body.restoreToken);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
