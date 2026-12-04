import { assertScope } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { PermissionError } from "@/server/auth/types";
import { handleApiError, ok } from "@/server/http";
import { prisma } from "@/server/prisma";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { triggerSystemRollback } from "@/server/updater";
import { getAppVersionInfo } from "@/server/version";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    if (actor.actorType !== "HUMAN") {
      throw new PermissionError("系统一键回滚仅限管理员在网页端手动触发，禁止 Agent 调用。", 403);
    }
    assertScope(actor, "admin", "执行系统一键回滚");
    enforceRateLimit(request, "system-rollback-trigger", 3, 60_000);

    const current = getAppVersionInfo();
    const result = await triggerSystemRollback({
      initiatedBy: `${actor.name} (${actor.email})`,
    });

    await prisma.activityLog
      .create({
        data: {
          actorUserId: actor.userId,
          actorType: "HUMAN",
          action: "SYSTEM_ROLLBACK_STARTED",
          summary: `触发系统一键回滚（当前运行 v${current.version} → ${result.job.targetVersion ?? "上一版本"}）`,
          metadataJson: JSON.stringify({
            fromVersion: current.version,
            targetVersion: result.job.targetVersion,
            jobId: result.job.id,
          }),
        },
      })
      .catch(() => {
        // best-effort audit trail
      });

    return ok(result, 202);
  } catch (err) {
    return handleApiError(err);
  }
}
