import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const patchSchema = z.object({
  name: z.string().min(1).max(40).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "颜色须为 6 位十六进制格式")
    .optional(),
  category: z.enum(["BACKLOG", "TODO", "IN_PROGRESS", "REVIEW", "DONE"]).optional(),
  position: z.number().int().min(0).max(1000).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; statusId: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id, statusId } = await context.params;
    const body = patchSchema.parse(await readBoundedJson(request));
    const status = await projectService.updateWorkflowStatus(actor, id, statusId, body);
    return ok({ status });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; statusId: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id, statusId } = await context.params;
    const result = await projectService.deleteWorkflowStatus(actor, id, statusId);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
