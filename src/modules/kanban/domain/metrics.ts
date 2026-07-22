import type { DataQuality, DailyFlowMetric, FlowIssue, FlowMetricSample, FlowMetrics } from "./types";

export function percentile(values: number[], probability: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * probability) - 1)];
}

export function calculateFlowMetrics(samples: FlowMetricSample[], activeIssues: FlowIssue[], now = new Date()): FlowMetrics {
  const exactCompleted = samples.filter((sample) => sample.dataQuality === "exact" && sample.committedAt && sample.deliveredAt && !sample.cancelledAt);
  const cycleTimesSeconds = exactCompleted.map((sample) => Math.max(0, Math.floor((new Date(sample.deliveredAt!).getTime() - new Date(sample.committedAt!).getTime()) / 1000)));
  const activeExact = activeIssues.filter((issue) => issue.committedAt && !issue.deliveredAt && !issue.archivedAt);
  const workItemAgesSeconds = activeExact.map((issue) => Math.max(0, Math.floor((now.getTime() - new Date(issue.committedAt!).getTime()) / 1000)));
  const blockedSeconds = exactCompleted.reduce((sum, sample) => sum + sample.blockedSeconds, 0);
  const activeSeconds = exactCompleted.reduce((sum, sample) => sum + sample.activeSeconds, 0);
  const totalCycle = cycleTimesSeconds.reduce((sum, value) => sum + value, 0);
  return {
    wip: activeExact.length,
    throughput: exactCompleted.length,
    workItemAgesSeconds,
    cycleTimesSeconds,
    blockedSeconds,
    flowEfficiency: totalCycle > 0 ? Math.min(1, activeSeconds / totalCycle) : null,
    percentiles: { p50: percentile(cycleTimesSeconds, 0.5), p70: percentile(cycleTimesSeconds, 0.7), p85: percentile(cycleTimesSeconds, 0.85), p95: percentile(cycleTimesSeconds, 0.95) },
    daily: [],
    dataQuality: {
      exact: samples.filter((sample) => sample.dataQuality === "exact").length,
      estimated: samples.filter((sample) => sample.dataQuality === "estimated").length,
      unavailable: samples.filter((sample) => sample.dataQuality === "unavailable").length,
    },
  };
}

export interface DailyMetricRow {
  reportingDate: string | Date;
  endOfDayWip: number;
  arrivals: number;
  commitments: number;
  deliveries: number;
  cancellations: number;
  blockedItems: number;
  accumulatedBlockedSeconds: number;
  dataQuality?: DataQuality | string | null;
  lastObservedAt: string | Date;
}

/**
 * Consolidates state/class dimensions into one canonical daily series.
 * Counters are additive because each transition is projected into exactly one
 * state/class row. Snapshot values use the most recently observed row for the
 * day, which is tracked by lastObservedAt in the persistence model.
 */
export function consolidateDailyMetrics(rows: DailyMetricRow[]): DailyFlowMetric[] {
  const byDate = new Map<string, { latest?: DailyMetricRow; arrivals: number; commitments: number; deliveries: number; cancellations: number; dataQuality: DataQuality }>();
  for (const row of rows) {
    const date = bucketDate(row.reportingDate, "UTC");
    const current = byDate.get(date) ?? { arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, dataQuality: "exact" as DataQuality };
    current.arrivals += row.arrivals;
    current.commitments += row.commitments;
    current.deliveries += row.deliveries;
    current.cancellations += row.cancellations;
    if (row.dataQuality === "estimated" || row.dataQuality === "unavailable") current.dataQuality = row.dataQuality;
    if (!current.latest || new Date(row.lastObservedAt).getTime() > new Date(current.latest.lastObservedAt).getTime()) current.latest = row;
    byDate.set(date, current);
  }
  return [...byDate.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, value]) => ({
    date,
    wip: value.latest?.endOfDayWip ?? 0,
    arrivals: value.arrivals,
    commitments: value.commitments,
    deliveries: value.deliveries,
    cancellations: value.cancellations,
    blockedItems: value.latest?.blockedItems ?? 0,
    blockedSeconds: value.latest?.accumulatedBlockedSeconds ?? 0,
    dataQuality: value.dataQuality,
  }));
}

export function bucketDate(value: string | Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
