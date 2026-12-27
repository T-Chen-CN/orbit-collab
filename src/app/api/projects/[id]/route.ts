import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(2000).optional(),
  color: z.string().max(20).optional(),
  startDate: z.string().max(32).nullable().optional(),
  targetDate: z.string().max(32).nullable().optional(),
});

const deleteProjectSchema = z.object({
  confirmKey: z.string().min(1).max(32),
  confirmPhrase: z.string().min(1).max(64),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const workspace = await projectService.getProjectWorkspace(actor, id);
    return ok(workspace);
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
    const body = updateProjectSchema.parse(await readBoundedJson(request, 64 * 1024));
    const project = await projectService.updateProject(actor, id, body);
    return ok({ project });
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
    const body = deleteProjectSchema.parse(await readBoundedJson(request, 16 * 1024));
    const result = await projectService.deleteProject(actor, id, body);
    return ok(result);
  } catch (err) {
    return handleApiError(err);
  }
}
