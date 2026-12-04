import { z } from "zod";
import { assertScope } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { AppError, PermissionError } from "@/server/auth/types";
import { handleApiError, ok, readBoundedText } from "@/server/http";
import { prisma } from "@/server/prisma";
import { enforceRateLimit } from "@/server/security/rate-limit";
import { getUpdaterStatus, triggerSystemUpgrade } from "@/server/updater";
import {
  getAppVersionInfo,
  isNewerVersion,
  parseSemver,
  verifyReleaseTagExists,
} from "@/server/version";

export const dynamic = "force-dynamic";

const upgradeSchema = z.object({
  targetVersion: z.string().trim().min(1, "请指定目标版本号").max(64),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    if (actor.actorType !== "HUMAN") {
      throw new PermissionError("系统升级状态仅限管理员在网页端查看。", 403);
    }
    assertScope(actor, "admin", "查看系统升级状态");

    const status = await getUpdaterStatus({ timeoutMs: 4_000 });
    return ok(status);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    if (actor.actorType !== "HUMAN") {
      throw new PermissionError("系统一键升级仅限管理员在网页端手动触发，禁止 Agent 调用。", 403);
    }
    assertScope(actor, "admin", "执行系统一键升级");
    enforceRateLimit(request, "system-upgrade-trigger", 3, 60_000);

    const rawBody = await readBoundedText(request, 4 * 1024);
    const parsed = upgradeSchema.parse(rawBody ? JSON.parse(rawBody) : {});
    const normalizedTarget = parsed.targetVersion.replace(/^v/i, "");

    if (!parseSemver(normalizedTarget)) {
      throw new AppError("目标版本号格式无效，仅支持正式 SemVer 版本（例如 1.4.0）。", 400, "INVALID_VERSION");
    }

    const current = getAppVersionInfo();
    if (!isNewerVersion(normalizedTarget, current.version)) {
      throw new AppError(
        `目标版本 v${normalizedTarget} 必须高于当前运行版本 v${current.version}（如需退回旧版请使用一键回滚）。`,
        400,
        "VERSION_NOT_NEWER"
      );
    }

    const verification = await verifyReleaseTagExists(normalizedTarget);
    if (!verification.exists) {
      const status = verification.rateLimited ? 429 : 400;
      throw new AppError(
        verification.reason || `目标版本 v${normalizedTarget} 未在 GitHub Releases 中发布。`,
        status,
        "RELEASE_NOT_VERIFIED"
      );
    }

    const result = await triggerSystemUpgrade({
      targetVersion: normalizedTarget,
      initiatedBy: `${actor.name} (${actor.email})`,
    });

    await prisma.activityLog
      .create({
        data: {
          actorUserId: actor.userId,
          actorType: "HUMAN",
          action: "SYSTEM_UPGRADE_STARTED",
          summary: `触发系统一键升级：v${current.version} → v${normalizedTarget}`,
          metadataJson: JSON.stringify({
            fromVersion: current.version,
            targetVersion: normalizedTarget,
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
