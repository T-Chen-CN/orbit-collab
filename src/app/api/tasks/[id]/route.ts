import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const patchTaskSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().optional(),
  moduleId: z.string().nullable().optional(),
  statusId: z.string().optional(),
  statusName: z.string().optional(),
  assigneeId: z.string().nullable().optional(),
  priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
  roleTag: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  estimatedHours: z
    .number()
    .positive("预估工时必须大于 0")
    .max(10000, "预估工时不能超过 10000 小时")
    .optional(),
  isBlocked: z.boolean().optional(),
  blockReason: z.string().optional(),
  sortOrder: z.string().optional(),
  prevSortOrder: z.string().nullable().optional(),
  nextSortOrder: z.string().nullable().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const task = await taskService.getTaskDetail(actor, id);
    return ok({ task });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = patchTaskSchema.parse(await request.json());
    const result = await taskService.updateTask(actor, id, body);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const result = await taskService.deleteTask(actor, id);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
