import { NextResponse } from "next/server";
import { getHumanActor } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { getSetupStatus } from "@/lib/services/setup.service";
import { getAppVersionInfo } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET() {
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
}
