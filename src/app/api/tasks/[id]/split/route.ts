import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const splitSchema = z.object({
  chainDependencies: z.boolean().optional().default(true),
  subtasks: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        roleTag: z.string().max(40).optional(),
        assigneeId: z.string().nullable().optional(),
        startDate: z.string().nullable().optional(),
        dueDate: z.string().nullable().optional(),
        estimatedHours: z
          .number({ required_error: "子任务预估工时不能为空" })
          .min(0.1, "预估工时至少需要 0.1 小时")
          .max(10000),
      })
    )
    .min(1)
    .max(50, "单次最多拆分 50 条子任务"),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = splitSchema.parse(await readBoundedJson(request));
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
