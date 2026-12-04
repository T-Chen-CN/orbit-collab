import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const createProjectSchema = z.object({
  key: z.string().min(2).max(10),
  name: z.string().min(1).max(100),
  description: z.string().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "颜色须为 6 位十六进制格式")
    .optional(),
  startDate: z.string().nullable().optional(),
  targetDate: z.string().nullable().optional(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const projects = await projectService.listProjects(actor);
    return ok({ projects });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = createProjectSchema.parse(await request.json());
    const project = await projectService.createProject(actor, body);
    return ok({ project }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
