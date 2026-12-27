import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const schema = z.object({
  projectId: z.string().min(1),
  items: z
    .array(
      z.object({
        taskId: z.string().min(1),
        startDate: z.string().nullable(),
        dueDate: z.string().nullable(),
        expectedUpdatedAt: z.string().nullable().optional(),
      })
    )
    .min(1)
    .max(200),
});

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = schema.parse(await readBoundedJson(request));
    const result = await taskService.restoreTaskScheduleBatch(
      actor,
      body.projectId,
      body.items
    );
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
