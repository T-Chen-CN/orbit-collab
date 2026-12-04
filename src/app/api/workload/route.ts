import { requireActor } from "@/server/auth/session";
import { AppError } from "@/server/auth/types";
import { handleApiError, ok } from "@/server/http";
import * as taskService from "@/server/services/task.service";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const daysParam = searchParams.get("days");
    let days = 21;
    if (daysParam !== null && daysParam !== "") {
      if (!/^\d+$/.test(daysParam.trim())) {
        throw new AppError("days 参数必须为正整数（7~60）。", 400, "INVALID_DAYS");
      }
      days = Number(daysParam.trim());
    }
    const workload = await taskService.getTeamWorkload(actor, {
      projectIdOrKey: searchParams.get("projectId") ?? undefined,
      startDate: searchParams.get("startDate") ?? undefined,
      days,
    });
    return ok(workload);
  } catch (err) {
    return handleApiError(err);
  }
}
