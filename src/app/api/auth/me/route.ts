import { NextResponse } from "next/server";
import { getHumanActor } from "@/server/auth/session";
import { handleApiError } from "@/server/http";
import { prisma } from "@/server/prisma";
import { getSetupStatus } from "@/server/services/setup.service";
import { getAppVersionInfo } from "@/server/version";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [actor, setupStatus] = await Promise.all([getHumanActor(), getSetupStatus()]);
    const appVersion = getAppVersionInfo();

    // Only expose demo quick-login user directory when explicitly enabled (local dev/demo)
    const allowDemoDirectory =
      !setupStatus.needsSetup &&
      (process.env.ORBIT_DEMO_MODE === "true" || process.env.NODE_ENV !== "production");

    const demoUsers = allowDemoDirectory
      ? await prisma.user.findMany({
          where: { disabledAt: null },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            email: true,
            name: true,
            title: true,
            avatarColor: true,
            avatarUrl: true,
            role: true,
          },
        })
      : [];

    return NextResponse.json(
      {
        user: actor
          ? {
              id: actor.userId,
              email: actor.email,
              name: actor.name,
              title: actor.title,
              avatarColor: actor.avatarColor,
              avatarUrl: actor.avatarUrl ?? null,
              role: actor.role,
              dailyCapacityHours: actor.dailyCapacityHours,
              scopes: actor.scopes,
            }
          : null,
        demoUsers,
        needsSetup: setupStatus.needsSetup,
        appVersion: {
          version: appVersion.version,
          commitSha: appVersion.commitSha,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
