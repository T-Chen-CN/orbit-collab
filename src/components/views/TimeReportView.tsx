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
import { reportsApi, type TimeReportQuery } from "@/client/api";
import { StatusPill } from "@/components/domain";
import {
  Avatar,
  Badge,
  Button,
  Card,
  FadeIn,
  Input,
  PageHeader,
  SegmentedControl,
  Spinner,
  Text,
} from "@/design-system";
import type { TimeReportData } from "@/shared/types/orbit";
import { cn, formatLocalIsoDate } from "@/shared/utils";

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

  const reportQuery = useMemo<TimeReportQuery>(
    () => ({
      scope,
      projectId: scope === "project" ? projectId : undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    }),
    [endDate, projectId, scope, startDate]
  );

  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);

  const loadReport = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++reqSeqRef.current;

    setLoading(true);
    try {
      const data = await reportsApi.getTimeReport(reportQuery, {
        signal: controller.signal,
      });
      if (seq !== reqSeqRef.current) return;
      setReport(data);
    } catch (err) {
      if (
        controller.signal.aborted ||
        seq !== reqSeqRef.current ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      onNotifyRef.current(
        err instanceof Error ? err.message : "网络异常，无法获取工时复盘数据",
        "error"
      );
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [reportQuery]);

  useEffect(() => {
    void loadReport();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadReport, refreshSignal]);

  async function handleExportCsv() {
    setExporting(true);
    try {
      const blob = await reportsApi.exportTimeReportCsv(reportQuery);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const tag = scope === "project" ? projectKey : "ALL";
      a.href = url;
      a.download = `orbit-time-report-${tag}-${formatLocalIsoDate()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotify("已导出 UTF-8 CSV 报表（可直接用 Excel 打开）", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "导出 CSV 失败", "error");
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
      ? "text-success"
      : (summary.variancePercent ?? 0) > 15
        ? "text-danger"
        : "text-warning";

  return (
    <FadeIn className="mx-auto max-w-[1200px] space-y-8 px-6 py-8 md:px-8">
      <PageHeader
        title="工时复盘与效能报表"
        description="对比叶子任务预估工时与实际登记耗时，快速识别超支模块与个人负载偏差，支持导出 CSV。"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void loadReport()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
              <span>刷新</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={exporting}
              disabled={!report}
              onClick={() => void handleExportCsv()}
            >
              {!exporting && <Download className="h-3.5 w-3.5" />}
              <span>{exporting ? "导出中..." : "导出 CSV"}</span>
            </Button>
          </>
        }
      />

      {/* Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedControl
            value={scope}
            onChange={setScope}
            options={[
              { value: "project", label: `当前项目 (${projectKey})` },
              { value: "all", label: "全部可见项目" },
            ]}
          />

          <div className="flex items-center gap-1.5 text-caption text-fg-secondary">
            <span className="hidden text-fg-muted sm:inline">工时区间</span>
            <Input
              size="sm"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-auto font-mono-code"
            />
            <span className="text-fg-muted">~</span>
            <Input
              size="sm"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-auto font-mono-code"
            />
            {(startDate || endDate) && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setStartDate("");
                  setEndDate("");
                }}
                className="text-accent hover:bg-accent-soft hover:text-accent"
              >
                清除
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Unified 4-Column KPI Metric Strip */}
      <Card className="grid grid-cols-1 divide-y divide-hairline overflow-hidden sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="p-4">
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span>总预估工时（叶子）</span>
            <BarChart3 className="h-3.5 w-3.5 text-fg-muted" />
          </div>
          <div className="mt-2 font-mono-code text-display font-semibold leading-none tabular-nums text-fg">
            {summary ? formatHours(summary.totalEstimatedHours) : "—"}
          </div>
          <Text variant="caption" tone="muted" className="mt-2">
            {startDate || endDate ? "已按区间匹配排期或日志任务" : "自动排除父任务重复累加"}
          </Text>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span>实际登记工时</span>
            <Clock className="h-3.5 w-3.5 text-fg-muted" />
          </div>
          <div className="mt-2 font-mono-code text-display font-semibold leading-none tabular-nums text-fg">
            {summary ? formatHours(summary.totalLoggedHours) : "—"}
          </div>
          <Text variant="caption" tone="muted" className="mt-2">
            共 {summary?.logCount ?? 0} 条工时记录
          </Text>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span>总体工时偏差</span>
            {summary && summary.varianceHours > 0 ? (
              <TrendingUp className="h-3.5 w-3.5 text-danger" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5 text-success" />
            )}
          </div>
          <div className={cn("mt-2 font-mono-code text-display font-semibold leading-none tabular-nums", varianceColor)}>
            {summary ? formatVariance(summary.varianceHours, summary.variancePercent) : "—"}
          </div>
          <Text variant="caption" tone="muted" className="mt-2">
            {summary && summary.varianceHours > 0
              ? "实际投入超出预估基准"
              : "实际投入位于预算内"}
          </Text>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between text-caption text-fg-secondary">
            <span>超支任务 / 交付完成</span>
            <AlertTriangle className="h-3.5 w-3.5 text-fg-muted" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono-code text-display font-semibold leading-none tabular-nums">
            <span
              className={(summary?.overBudgetTaskCount ?? 0) > 0 ? "text-danger" : "text-success"}
            >
              {summary?.overBudgetTaskCount ?? 0} 项
            </span>
            <Text as="span" variant="caption" tone="muted" className="font-normal">
              完成 {summary?.completedLeafCount ?? 0}/{summary?.totalLeafCount ?? 0}
            </Text>
          </div>
          <Text variant="caption" tone="muted" className="mt-2">
            实际工时大于预估的任务数
          </Text>
        </div>
      </Card>

      {/* Main Breakdown Panel */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3">
          <SegmentedControl
            value={segment}
            onChange={setSegment}
            options={[
              {
                value: "modules",
                label: `按模块 (${report?.byModule.length ?? 0})`,
                icon: <Layers className="h-3.5 w-3.5" />,
              },
              {
                value: "members",
                label: `按成员 (${report?.byMember.length ?? 0})`,
                icon: <Users className="h-3.5 w-3.5" />,
              },
              {
                value: "tasks",
                label: `按任务明细 (${report?.tasks.length ?? 0})`,
                icon: <ListChecks className="h-3.5 w-3.5" />,
              },
            ]}
          />

          <div className="flex items-center gap-3 text-caption text-fg-muted">
            {segment === "tasks" ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-caption text-fg-secondary">
                <input
                  type="checkbox"
                  checked={onlyOverBudget}
                  onChange={(e) => setOnlyOverBudget(e.target.checked)}
                  className="rounded border-strong accent-danger-solid"
                />
                仅看超支任务
              </label>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-fg-muted/45" />
                  预估工时
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-xs bg-accent" />
                  实际工时（超支标红）
                </span>
              </>
            )}
          </div>
        </div>

        {loading && !report ? (
          <div className="flex items-center justify-center gap-2 p-10 text-caption text-fg-muted">
            <Spinner size="sm" />
            <span>正在聚合预估与实际工时...</span>
          </div>
        ) : !report ? (
          <div className="p-10 text-center text-caption text-fg-muted">暂无可展示的工时数据</div>
        ) : segment === "modules" ? (
          <div className="divide-y divide-hairline">
            {report.byModule.length === 0 ? (
              <div className="p-10 text-center text-caption text-fg-muted">
                当前范围下没有功能模块数据
              </div>
            ) : (
              report.byModule.map((m) => {
                const over = m.varianceHours > 0;
                return (
                  <div
                    key={m.moduleId}
                    className="grid grid-cols-1 gap-3 px-4 py-3.5 md:grid-cols-12 md:items-center"
                  >
                    <div className="md:col-span-4">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-pill"
                          style={{ backgroundColor: m.color }}
                        />
                        {scope === "all" && (
                          <Badge tone="neutral" size="xs" className="font-mono-code">
                            {m.projectKey}
                          </Badge>
                        )}
                        <Text as="span" variant="label" className="truncate">
                          {m.moduleName}
                        </Text>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-caption text-fg-muted">
                        <span>
                          完成 {m.completedTaskCount}/{m.leafTaskCount} 项
                        </span>
                        {m.overBudgetCount > 0 && (
                          <Badge tone="danger" size="xs">
                            {m.overBudgetCount} 项超支
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5 md:col-span-5">
                      <div className="flex items-center gap-2">
                        <Text as="span" variant="micro" tone="muted" className="w-8">
                          预估
                        </Text>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-pill bg-subtle">
                          <div
                            className="h-full rounded-pill bg-fg-muted/45"
                            style={{
                              width: `${Math.min(100, (m.estimatedHours / maxModuleHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <Text as="span" variant="mono" tone="secondary" className="w-12 text-right">
                          {formatHours(m.estimatedHours)}
                        </Text>
                      </div>
                      <div className="flex items-center gap-2">
                        <Text as="span" variant="micro" tone="muted" className="w-8">
                          实际
                        </Text>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-pill bg-subtle">
                          <div
                            className={cn(
                              "h-full rounded-pill",
                              over ? "bg-danger-solid" : "bg-accent"
                            )}
                            style={{
                              width: `${Math.min(100, (m.loggedHours / maxModuleHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <Text as="span" variant="mono" className="w-12 text-right font-medium">
                          {formatHours(m.loggedHours)}
                        </Text>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:col-span-3 md:justify-end">
                      <Text as="span" variant="caption" tone="muted" className="md:hidden">
                        偏差
                      </Text>
                      <Text
                        as="span"
                        variant="mono"
                        tone={over ? "danger" : "success"}
                        className="font-medium"
                      >
                        {formatVariance(m.varianceHours, m.variancePercent)}
                      </Text>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : segment === "members" ? (
          <div className="divide-y divide-hairline">
            {report.byMember.length === 0 ? (
              <div className="p-10 text-center text-caption text-fg-muted">暂无研发成员工时数据</div>
            ) : (
              report.byMember.map((u) => {
                const over = u.varianceHours > 0;
                return (
                  <div
                    key={u.userId}
                    className="grid grid-cols-1 gap-3 px-4 py-3.5 md:grid-cols-12 md:items-center"
                  >
                    <div className="flex items-center gap-2.5 md:col-span-4">
                      <Avatar name={u.name} color={u.avatarColor} src={u.avatarUrl} size="md" />
                      <div className="min-w-0">
                        <Text variant="label" className="truncate">
                          {u.name}
                        </Text>
                        <Text variant="caption" tone="muted" className="truncate">
                          {u.title} · 负责 {u.taskCount} 项
                        </Text>
                      </div>
                    </div>

                    <div className="space-y-1.5 md:col-span-5">
                      <div className="flex items-center gap-2">
                        <Text as="span" variant="micro" tone="muted" className="w-8">
                          预估
                        </Text>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-pill bg-subtle">
                          <div
                            className="h-full rounded-pill bg-fg-muted/45"
                            style={{
                              width: `${Math.min(100, (u.estimatedHours / maxMemberHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <Text as="span" variant="mono" tone="secondary" className="w-12 text-right">
                          {formatHours(u.estimatedHours)}
                        </Text>
                      </div>
                      <div className="flex items-center gap-2">
                        <Text as="span" variant="micro" tone="muted" className="w-8">
                          实际
                        </Text>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-pill bg-subtle">
                          <div
                            className={cn(
                              "h-full rounded-pill",
                              over ? "bg-danger-solid" : "bg-accent"
                            )}
                            style={{
                              width: `${Math.min(100, (u.loggedHours / maxMemberHours) * 100)}%`,
                            }}
                          />
                        </div>
                        <Text as="span" variant="mono" className="w-12 text-right font-medium">
                          {formatHours(u.loggedHours)}
                        </Text>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:col-span-3 md:justify-end">
                      <Text as="span" variant="caption" tone="muted" className="md:hidden">
                        偏差
                      </Text>
                      <Text
                        as="span"
                        variant="mono"
                        tone={over ? "danger" : "success"}
                        className="font-medium"
                      >
                        {formatVariance(u.varianceHours, u.variancePercent)}
                      </Text>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-caption">
              <thead>
                <tr className="border-b border-hairline bg-sidebar text-caption font-medium text-fg-muted">
                  <th className="whitespace-nowrap px-4 py-2.5">任务</th>
                  <th className="whitespace-nowrap px-3 py-2.5">所属模块</th>
                  <th className="whitespace-nowrap px-3 py-2.5">负责人</th>
                  <th className="whitespace-nowrap px-3 py-2.5">状态</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">预估</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">实际</th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right">偏差</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {filteredTasks.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-caption text-fg-muted">
                      {onlyOverBudget ? "当前没有超支任务" : "暂无任务明细"}
                    </td>
                  </tr>
                ) : (
                  filteredTasks.map((t) => (
                    <tr
                      key={t.taskId}
                      onClick={() => onOpenTask(t.taskId, t.projectId)}
                      className="cursor-pointer transition-colors duration-[var(--duration-fast)] hover:bg-subtle/75"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <Text as="span" variant="mono" tone="muted">
                            {t.key}
                          </Text>
                          <span className="max-w-[260px] truncate font-medium text-fg">
                            {t.title}
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-fg-muted opacity-50" />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-fg-secondary">
                        <span className="block max-w-[160px] truncate">{t.moduleName}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <Avatar name={t.assigneeName} color={t.assigneeColor} size="xs" />
                          <span className="text-fg-secondary">{t.assigneeName}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <StatusPill name={t.statusName} color={t.statusColor} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono-code tabular-nums text-fg-secondary">
                        {formatHours(t.estimatedHours)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono-code font-medium tabular-nums text-fg">
                        {formatHours(t.loggedHours)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono-code tabular-nums">
                        {t.isOverBudget ? (
                          <Badge tone="danger" size="sm" className="font-mono-code">
                            {formatVariance(t.varianceHours, t.variancePercent)}
                          </Badge>
                        ) : t.varianceHours > 0 ? (
                          <Badge tone="warning" size="sm" className="font-mono-code">
                            {formatVariance(t.varianceHours, t.variancePercent)}
                          </Badge>
                        ) : (
                          <Text as="span" variant="mono" tone="success" className="font-medium">
                            {formatVariance(t.varianceHours, t.variancePercent)}
                          </Text>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </FadeIn>
  );
}
