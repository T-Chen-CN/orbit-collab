import { z } from "zod";
import { requireActor } from "@/lib/auth/session";
import { handleApiError, ok } from "@/lib/http";
import * as taskService from "@/lib/services/task.service";

const schema = z.object({
  predecessorId: z.string().min(1),
  successorId: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = schema.parse(await request.json());
    const dependency = await taskService.addTaskDependency(
      actor,
      body.predecessorId,
      body.successorId
    );
    return ok({ dependency }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
