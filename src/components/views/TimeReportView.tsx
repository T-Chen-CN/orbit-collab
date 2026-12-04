"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Download,
  ExternalLink,
  Layers,
  ListChecks,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { Avatar, StatusPill } from "@/components/ui/primitives";
import type { TimeReportData } from "@/types/orbit";

type SegmentMode = "modules" | "members" | "tasks";

function formatHours(h: number): string {
  return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
}

function formatVariance(v: number, pct: number | null): string {
  const sign = v > 0 ? "+" : "";
  const base = `${sign}${Number.isInteger(v) ? v : v.toFixed(1)}h`;
  return pct === null ? base : `${base} (${pct > 0 ? "+" : ""}${pct}%)`;
}

export function TimeReportView({
  projectId,
  projectKey,
  refreshSignal = 0,
  onOpenTask,
  onNotify,
}: {
  projectId: string;
  projectKey: string;
  refreshSignal?: number;
  onOpenTask: (taskId: string, taskProjectId?: string) => void;
  onNotify: (msg: string, variant?: "success" | "error" | "warning" | "default") => void;
}) {
  const [scope, setScope] = useState<"project" | "all">("project");
  const [segment, setSegment] = useState<SegmentMode>("modules");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [onlyOverBudget, setOnlyOverBudget] = useState(false);
  const [report, setReport] = useState<TimeReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const buildQuery = useCallback(
    (format: "json" | "csv") => {
      const qs = new URLSearchParams();
      if (scope === "project") {
        qs.set("projectId", projectId);
        qs.set("scope", "project");
      } else {
        qs.set("scope", "all");
      }
      if (startDate) qs.set("startDate", startDate);
      if (endDate) qs.set("endDate", endDate);
      if (format === "csv") qs.set("format", "csv");
      return `/api/reports/time?${qs.toString()}`;
    },
    [endDate, projectId, scope, startDate]
  );

  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<TimeReportData>(buildQuery("json"));
      setReport(data);
    } catch (err) {
      onNotifyRef.current(
        err instanceof Error ? err.message : "网络异常，无法获取工时复盘数据",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    void loadReport();
  }, [loadReport, refreshSignal]);

  async function handleExportCsv() {
    setExporting(true);
    try {
      const res = await fetch(buildQuery("csv"), { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        onNotify(err.error || "导出 CSV 失败", "error");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const tag = scope === "project" ? projectKey : "ALL";
      a.href = url;
      a.download = `orbit-time-report-${tag}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify("已导出 UTF-8 CSV 报表（可直接用 Excel 打开）", "success");
    } finally {
      setExporting(false);
    }
  }

  const maxModuleHours = useMemo(() => {
    if (!report) return 1;
    return Math.max(
      1,
      ...report.byModule.map((m) => Math.max(m.estimatedHours, m.loggedHours))
    );
  }, [report]);

  const maxMemberHours = useMemo(() => {
    if (!report) return 1;
    return Math.max(
      1,
      ...report.byMember.map((m) => Math.max(m.estimatedHours, m.loggedHours))
    );
  }, [report]);

  const filteredTasks = useMemo(() => {
    if (!report) return [];
    return onlyOverBudget ? report.tasks.filter((t) => t.isOverBudget) : report.tasks;
  }, [onlyOverBudget, report]);

  const summary = report?.summary;
  const varianceColor =
    !summary || summary.varianceHours <= 0
      ? "text-emerald-600 dark:text-emerald-400"
      : (summary.variancePercent ?? 0) > 15
        ? "text-rose-600 dark:text-rose-400"
        : "text-amber-600 dark:text-amber-400";

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 px-6 py-6">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
            工时复盘与效能报表
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            对比叶子任务预估工时与实际登记耗时，快速识别超支模块与个人负载偏差，支持导出 CSV。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadReport()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            刷新
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            disabled={exporting || !report}
            className="orbit-btn-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? "导出中..." : "导出 CSV"}
          </button>
        </div>
      </div>

      {/* Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setScope("project")}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium transition-all",
                scope === "project"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              当前项目 ({projectKey})
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium transition-all",
                scope === "all"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              全部可见项目
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <span className="hidden text-[var(--text-muted)] sm:inline">工时区间</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="工时统计开始日期"
              className="orbit-input h-8 rounded-lg px-2.5 font-mono-code text-xs"
            />
            <span className="text-[var(--text-muted)]">~</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              aria-label="工时统计结束日期"
              className="orbit-input h-8 rounded-lg px-2.5 font-mono-code text-xs"
            />
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate("");
                  setEndDate("");
                }}
                className="rounded-md px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
              >
                清除
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Unified 4-Column KPI Metric Strip */}
      <div className="orbit-card grid grid-cols-1 divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>总预估工时（叶子）</span>
            <BarChart3 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-2 font-mono-code text-[22px] font-semibold leading-none tabular-nums text-[var(--text-primary)]">
            {summary ? formatHours(summary.totalEstimatedHours) : "—"}
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)]">
            {startDate || endDate ? "已按区间匹配排期或日志任务" : "自动排除父任务重复累加"}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>实际登记工时</span>
            <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-2 font-mono-code text-[22px] font-semibold leading-none tabular-nums text-[var(--text-primary)]">
            {summary ? formatHours(summary.totalLoggedHours) : "—"}
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)]">
            共 {summary?.logCount ?? 0} 条工时记录
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>总体工时偏差</span>
            {summary && summary.varianceHours > 0 ? (
              <TrendingUp className="h-3.5 w-3.5 text-rose-500" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5 text-emerald-500" />
            )}
          </div>
          <div className={cn("mt-2 font-mono-code text-[22px] font-semibold leading-none tabular-nums", varianceColor)}>
            {summary ? formatVariance(summary.varianceHours, summary.variancePercent) : "—"}
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)]">
            {summary && summary.varianceHours > 0
              ? "实际投入超出预估基准"
              : "实际投入位于预算内"}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>超支任务 / 交付完成</span>
            <AlertTriangle className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono-code text-[22px] font-semibold leading-none tabular-nums">
            <span
              className={
                (summary?.overBudgetTaskCount ?? 0) > 0
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-emerald-600 dark:text-emerald-400"
              }
            >
              {summary?.overBudgetTaskCount ?? 0} 项
            </span>
            <span className="text-xs font-normal text-[var(--text-muted)]">
              完成 {summary?.completedLeafCount ?? 0}/{summary?.totalLeafCount ?? 0}
            </span>
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)]">
            实际工时大于预估的任务数
          </div>
        </div>
      </div>

      {/* Main Breakdown Panel */}
      <div className="orbit-card overflow-hidden rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setSegment("modules")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-all",
                segment === "modules"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              按模块 ({report?.byModule.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setSegment("members")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-all",
                segment === "members"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              <Users className="h-3.5 w-3.5" />
              按成员 ({report?.byMember.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setSegment("tasks")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-all",
                segment === "tasks"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              )}
            >
              <ListChecks className="h-3.5 w-3.5" />
              按任务明细 ({report?.tasks.length ?? 0})
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
            {segment === "tasks" ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={onlyOverBudget}
                  onChange={(e) => setOnlyOverBudget(e.target.checked)}
                  className="rounded border-[var(--border-strong)] accent-rose-600"
                />
                仅看超支任务
              </label>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-[var(--text-muted)]/45" />
                  预估工时
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-[var(--accent)]" />
                  实际工时（超支标红）
                </span>
              </>
            )}
          </div>
        </div>

        {loading && !report ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)]">
            正在聚合预估与实际工时...
          </div>
        ) : !report ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)]">
            暂无可展示的工时数据
          </div>
        ) : segment === "modules" ? (
          <div className="divide-y divide-[var(--border-hairline)]">
            {report.byModule.length === 0 ? (
              <div className="p-10 text-center text-xs text-[var(--text-muted)]">
                当前范围下没有功能模块数据
              </div>
            ) : (
              report.byModule.map((m) => {
                const over = m.estimatedHours > 0 && m.loggedHours > m.estimatedHours;
                return (
                  <div
                    key={m.moduleId}
                    className="grid grid-cols-1 gap-3 px-4 py-3.5 md:grid-cols-12 md:items-center"
                  >
                    <div className="md:col-span-4">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: m.color }}
                        />
                        {scope === "all" && (
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)]">
                            {m.projectKey}
                          </span>
                        )}
                        <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {m.moduleName}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>
                          完成 {m.completedTaskCount}/{m.leafTaskCount} 项
                        </span>
                        {m.overBudgetCount > 0 && (
                          <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                            {m.overBudgetCount} 项超支
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5 md:col-span-5">
                      <div className="flex items-center gap-2">
                        <span className="w-8 text-[10.5px] text-[var(--text-muted)]">预估</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--text-muted)]/45"
                            style={{
                              width: `${Math.min(100, (m.estimatedHours / maxModuleHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="w-12 text-right font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)]">
                          {formatHours(m.estimatedHours)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-8 text-[10.5px] text-[var(--text-muted)]">实际</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              over ? "bg-rose-500" : "bg-[var(--accent)]"
                            )}
                            style={{
                              width: `${Math.min(100, (m.loggedHours / maxModuleHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="w-12 text-right font-mono-code text-[11px] font-medium tabular-nums text-[var(--text-primary)]">
                          {formatHours(m.loggedHours)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:col-span-3 md:justify-end">
                      <span className="text-[11px] text-[var(--text-muted)] md:hidden">偏差</span>
                      <span
                        className={cn(
                          "font-mono-code text-xs font-medium tabular-nums",
                          over
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        )}
                      >
                        {formatVariance(m.varianceHours, m.variancePercent)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : segment === "members" ? (
          <div className="divide-y divide-[var(--border-hairline)]">
            {report.byMember.length === 0 ? (
              <div className="p-10 text-center text-xs text-[var(--text-muted)]">
                暂无研发成员工时数据
              </div>
            ) : (
              report.byMember.map((u) => {
                const over = u.estimatedHours > 0 && u.loggedHours > u.estimatedHours;
                return (
                  <div
                    key={u.userId}
                    className="grid grid-cols-1 gap-3 px-4 py-3.5 md:grid-cols-12 md:items-center"
                  >
                    <div className="flex items-center gap-2.5 md:col-span-4">
                      <Avatar name={u.name} color={u.avatarColor} size="md" />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {u.name}
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-muted)]">
                          {u.title} · 负责 {u.taskCount} 项
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 md:col-span-5">
                      <div className="flex items-center gap-2">
                        <span className="w-8 text-[10.5px] text-[var(--text-muted)]">预估</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--text-muted)]/45"
                            style={{
                              width: `${Math.min(100, (u.estimatedHours / maxMemberHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="w-12 text-right font-mono-code text-[11px] tabular-nums text-[var(--text-secondary)]">
                          {formatHours(u.estimatedHours)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-8 text-[10.5px] text-[var(--text-muted)]">实际</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              over ? "bg-rose-500" : "bg-[var(--accent)]"
                            )}
                            style={{
                              width: `${Math.min(100, (u.loggedHours / maxMemberHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="w-12 text-right font-mono-code text-[11px] font-medium tabular-nums text-[var(--text-primary)]">
                          {formatHours(u.loggedHours)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:col-span-3 md:justify-end">
                      <span className="text-[11px] text-[var(--text-muted)] md:hidden">偏差</span>
                      <span
                        className={cn(
                          "font-mono-code text-xs font-medium tabular-nums",
                          over
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        )}
                      >
                        {formatVariance(u.varianceHours, u.variancePercent)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] text-[11px] font-medium text-[var(--text-muted)]">
                  <th className="whitespace-nowrap px-4 py-2.5">任务</th>
                  <th className="whitespace-nowrap px-3 py-2.5">所属模块</th>
                  <th className="whitespace-nowrap px-3 py-2.5">负责人</th>
                  <th className="whitespace-nowrap px-3 py-2.5">状态</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">预估</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">实际</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right">偏差</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredTasks.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-10 text-center text-xs text-[var(--text-muted)]"
                    >
                      {onlyOverBudget ? "当前没有超支任务" : "暂无任务明细"}
                    </td>
                  </tr>
                ) : (
                  filteredTasks.map((t) => (
                    <tr
                      key={t.taskId}
                      onClick={() => onOpenTask(t.taskId, t.projectId)}
                      className="cursor-pointer transition-colors hover:bg-[var(--bg-subtle)]/75"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                            {t.key}
                          </span>
                          <span className="max-w-[260px] truncate font-medium text-[var(--text-primary)]">
                            {t.title}
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-50" />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[var(--text-secondary)]">
                        <span className="block max-w-[160px] truncate">{t.moduleName}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <Avatar name={t.assigneeName} color={t.assigneeColor} size="xs" />
                          <span className="text-[var(--text-secondary)]">{t.assigneeName}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <StatusPill name={t.statusName} color={t.statusColor} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono-code tabular-nums text-[var(--text-secondary)]">
                        {formatHours(t.estimatedHours)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono-code font-medium tabular-nums text-[var(--text-primary)]">
                        {formatHours(t.loggedHours)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono-code tabular-nums">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium",
                            t.isOverBudget
                              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          )}
                        >
                          {formatVariance(t.varianceHours, t.variancePercent)}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
