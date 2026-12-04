import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: "ok",
        service: "orbit",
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
        error: "Database unreachable",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
