import { apiFetch, apiFetchBlob } from "@/client/api/http";
import type { TimeReportData, WorkloadResponse } from "@/shared/types/orbit";

export interface TimeReportQuery {
  scope: "project" | "all";
  projectId?: string;
  startDate?: string;
  endDate?: string;
}

function buildTimeReportPath(query: TimeReportQuery, format: "json" | "csv"): string {
  const qs = new URLSearchParams();
  if (query.scope === "project") {
    if (query.projectId) qs.set("projectId", query.projectId);
    qs.set("scope", "project");
  } else {
    qs.set("scope", "all");
  }
  if (query.startDate) qs.set("startDate", query.startDate);
  if (query.endDate) qs.set("endDate", query.endDate);
  if (format === "csv") qs.set("format", "csv");
  return `/api/reports/time?${qs.toString()}`;
}

export const reportsApi = {
  getWorkload(
    params: { startDate: string; days: number; projectId?: string },
    options?: { signal?: AbortSignal }
  ) {
    const qs = new URLSearchParams({
      startDate: params.startDate,
      days: String(params.days),
    });
    if (params.projectId) {
      qs.set("projectId", params.projectId);
    }
    return apiFetch<WorkloadResponse>(`/api/workload?${qs.toString()}`, {
      signal: options?.signal,
    });
  },

  getTimeReport(query: TimeReportQuery, options?: { signal?: AbortSignal }) {
    return apiFetch<TimeReportData>(buildTimeReportPath(query, "json"), {
      signal: options?.signal,
    });
  },

  exportTimeReportCsv(query: TimeReportQuery) {
    return apiFetchBlob(buildTimeReportPath(query, "csv"));
  },
};
