import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as projectService from "@/server/services/project.service";

const createProjectSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[A-Za-z][A-Za-z0-9]{1,9}$/, "项目标识须以字母开头，共 2~10 位字母或数字"),
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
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
    const body = createProjectSchema.parse(await readBoundedJson(request));
    const project = await projectService.createProject(actor, body);
    return ok({ project }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
