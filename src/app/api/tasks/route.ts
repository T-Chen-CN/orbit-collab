import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as taskService from "@/server/services/task.service";

const createTaskSchema = z.object({
  projectId: z.string().min(1),
  moduleId: z.string().nullable().optional(),
  parentId: z.string().nullable().optional(),
  statusId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).optional(),
  priority: z.enum(["URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
  roleTag: z.string().max(40).nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  estimatedHours: z
    .number({ required_error: "预估工时不能为空" })
    .min(0.1, "预估工时至少需要 0.1 小时")
    .max(10000, "预估工时不能超过 10000 小时"),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const tasks = await taskService.listTasks(actor, {
      projectIdOrKey: searchParams.get("projectId") ?? undefined,
      moduleId: searchParams.get("moduleId") ?? undefined,
      assigneeId: searchParams.get("assigneeId") ?? undefined,
      statusId: searchParams.get("statusId") ?? undefined,
      isBlocked:
        searchParams.get("isBlocked") === "true"
          ? true
          : searchParams.get("isBlocked") === "false"
            ? false
            : undefined,
      search: searchParams.get("search") ?? undefined,
    });
    return ok({ tasks });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = createTaskSchema.parse(await readBoundedJson(request));
    const task = await taskService.createTask(actor, {
      projectIdOrKey: body.projectId,
      moduleId: body.moduleId,
      parentId: body.parentId,
      statusId: body.statusId,
      assigneeId: body.assigneeId,
      title: body.title,
      description: body.description,
      priority: body.priority,
      roleTag: body.roleTag,
      startDate: body.startDate,
      dueDate: body.dueDate,
      estimatedHours: body.estimatedHours,
    });
    return ok({ task }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
