import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const schema = z.object({
  name: z.string().min(1).max(100),
  milestoneId: z.string().nullable().optional(),
  description: z.string().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "颜色须为 6 位十六进制格式")
    .optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const body = schema.parse(await readBoundedJson(request));
    const moduleItem = await projectService.createModule(actor, id, body);
    return ok({ module: moduleItem }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
