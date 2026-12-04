import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAppVersionInfo } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET() {
  const { version, commitSha } = getAppVersionInfo();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: "ok",
        service: "orbit",
        version,
        commitSha,
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[Healthcheck Error]", err);
    return NextResponse.json(
      {
        status: "error",
        service: "orbit",
        version,
        commitSha,
        error: "Database unreachable",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
