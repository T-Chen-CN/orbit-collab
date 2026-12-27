import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const patchTaskSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10000).optional(),
  moduleId: z.string().nullable().optional(),
  statusId: z.string().optional(),
  statusName: z.string().optional(),
  assigneeId: z.string().nullable().optional(),
  priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
  roleTag: z.string().max(40).nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  estimatedHours: z
    .number()
    .min(0.1, "预估工时至少需要 0.1 小时")
    .max(10000, "预估工时不能超过 10000 小时")
    .optional(),
  isBlocked: z.boolean().optional(),
  blockReason: z.string().max(1000).optional(),
  sortOrder: z.string().max(128).optional(),
  prevSortOrder: z.string().max(128).nullable().optional(),
  nextSortOrder: z.string().max(128).nullable().optional(),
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
    const body = patchTaskSchema.parse(await readBoundedJson(request));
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
