import { z } from "zod";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok, readBoundedJson } from "@/server/http";
import * as userService from "@/server/services/user.service";

const createUserSchema = z.object({
  email: z.string().email("请输入有效邮箱"),
  name: z.string().min(1).max(60),
  title: z.string().max(60).optional(),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]),
  password: z.string().min(8, "初始密码至少需要 8 位").max(128),
  dailyCapacityHours: z.number().min(0.5, "每日标准工时产能至少 0.5 小时").max(24).optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "颜色须为 6 位十六进制格式")
    .optional(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const includeDisabled = searchParams.get("includeDisabled") === "true";
    const users = await userService.listTeamUsers(actor, { includeDisabled });
    return ok({ users });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = createUserSchema.parse(await readBoundedJson(request));
    const user = await userService.createTeamUser(actor, body);
    return ok({ user }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
