import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const splitSchema = z.object({
  chainDependencies: z.boolean().optional().default(true),
  subtasks: z
    .array(
      z.object({
        title: z.string().min(1),
        roleTag: z.string().optional(),
        assigneeId: z.string().nullable().optional(),
        startDate: z.string().nullable().optional(),
        dueDate: z.string().nullable().optional(),
        estimatedHours: z
          .number({ required_error: "子任务预估工时不能为空" })
          .positive("预估工时必须大于 0")
          .max(10000),
      })
    )
    .min(1),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = splitSchema.parse(await request.json());
    const created = await taskService.splitSubtasks(
      actor,
      id,
      body.subtasks,
      body.chainDependencies
    );
    return ok({ subtasks: created }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
