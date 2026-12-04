import { NextResponse } from "next/server";
import { requireActor } from "@/server/auth/session";
import { handleApiError, ok } from "@/server/http";
import * as reportService from "@/server/services/report.service";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);

    const projectId = searchParams.get("projectId") ?? undefined;
    const scopeAllProjects = searchParams.get("scope") === "all" || !projectId;
    const startDate = searchParams.get("startDate") ?? undefined;
    const endDate = searchParams.get("endDate") ?? undefined;
    const format = (searchParams.get("format") ?? "json").toLowerCase();

    const report = await reportService.getTimeReport(actor, {
      projectIdOrKey: projectId,
      scopeAllProjects,
      startDate,
      endDate,
    });

    if (format === "csv") {
      const csv = reportService.formatTimeReportCsv(report);
      const dateTag = new Date().toISOString().slice(0, 10);
      const safeKey = (report.projectKey ?? "ALL").replace(/[^A-Za-z0-9_-]/g, "");
      const filename = `orbit-time-report-${safeKey}-${dateTag}.csv`;
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return ok(report);
  } catch (err) {
    return handleApiError(err);
  }
}
