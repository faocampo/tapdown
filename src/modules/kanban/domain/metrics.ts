import { createHash } from "node:crypto";
import type { CumulativeFlowMetric, DataQuality, DailyFlowMetric, FlowIssue, FlowMetricSample, FlowMetrics } from "./types";

function normalizeMetricDataset(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalizeMetricDataset);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, normalizeMetricDataset(entry)]));
  return value;
}

/** A stable content hash identifying the exact data and filters behind a metric response. */
export function flowMetricDatasetVersion(value: unknown) {
  return createHash("sha256").update(JSON.stringify(normalizeMetricDataset(value))).digest("hex");
}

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
    activeSeconds,
    flowEfficiency: totalCycle > 0 ? Math.min(1, activeSeconds / totalCycle) : null,
    percentiles: { p50: percentile(cycleTimesSeconds, 0.5), p70: percentile(cycleTimesSeconds, 0.7), p85: percentile(cycleTimesSeconds, 0.85), p95: percentile(cycleTimesSeconds, 0.95) },
    daily: [],
    cumulativeFlow: [],
    dataQuality: {
      exact: samples.filter((sample) => sample.dataQuality === "exact").length + activeIssues.filter((issue) => issue.dataQuality === "exact").length,
      estimated: samples.filter((sample) => sample.dataQuality === "estimated").length + activeIssues.filter((issue) => issue.dataQuality === "estimated").length,
      unavailable: samples.filter((sample) => sample.dataQuality === "unavailable").length + activeIssues.filter((issue) => issue.dataQuality === "unavailable").length,
    },
  };
}

export interface DailyMetricRow {
  teamId?: string;
  workflowId?: string;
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
  stateId?: string | null;
  classOfService?: string | null;
}

/**
 * Consolidates state/class dimensions into one canonical daily series.
 * Counters are additive because each transition is projected into exactly one
 * state/class row. Snapshot values use the most recently observed row for each
 * state/class dimension, which is tracked by lastObservedAt in persistence.
 */
export function consolidateDailyMetrics(rows: DailyMetricRow[]): DailyFlowMetric[] {
  const byDate = new Map<string, { latest?: DailyMetricRow; snapshots: Map<string, DailyMetricRow>; arrivals: number; commitments: number; deliveries: number; cancellations: number; dataQuality: DataQuality }>();
  for (const row of rows) {
    const date = bucketDate(row.reportingDate, "UTC");
    const current = byDate.get(date) ?? { snapshots: new Map<string, DailyMetricRow>(), arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, dataQuality: "exact" as DataQuality };
    current.arrivals += row.arrivals;
    current.commitments += row.commitments;
    current.deliveries += row.deliveries;
    current.cancellations += row.cancellations;
    if (row.dataQuality === "estimated" || row.dataQuality === "unavailable") current.dataQuality = row.dataQuality;
    if (!current.latest || new Date(row.lastObservedAt).getTime() > new Date(current.latest.lastObservedAt).getTime()) current.latest = row;
    if (row.stateId) {
      const dimension = JSON.stringify([row.teamId ?? "__team__", row.workflowId ?? "__workflow__", row.stateId, row.classOfService ?? "__none__"]);
      const previous = current.snapshots.get(dimension);
      if (!previous || new Date(row.lastObservedAt).getTime() >= new Date(previous.lastObservedAt).getTime()) current.snapshots.set(dimension, row);
    }
    byDate.set(date, current);
  }
  return [...byDate.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, value]) => ({
    date,
    wip: value.snapshots.size ? [...value.snapshots.values()].reduce((sum, row) => sum + row.endOfDayWip, 0) : value.latest?.endOfDayWip ?? 0,
    arrivals: value.arrivals,
    commitments: value.commitments,
    deliveries: value.deliveries,
    cancellations: value.cancellations,
    blockedItems: value.snapshots.size ? [...value.snapshots.values()].reduce((sum, row) => sum + row.blockedItems, 0) : value.latest?.blockedItems ?? 0,
    blockedSeconds: value.snapshots.size ? [...value.snapshots.values()].reduce((sum, row) => sum + row.accumulatedBlockedSeconds, 0) : value.latest?.accumulatedBlockedSeconds ?? 0,
    dataQuality: value.dataQuality,
  }));
}

/** Consolidates the persisted state/class snapshots into state bands for a CFD. */
export function consolidateCumulativeFlow(rows: DailyMetricRow[]): CumulativeFlowMetric[] {
  const byDate = new Map<string, Map<string, { stateId: string; wip: number; lastObservedAt: number; dataQuality: DataQuality }>>();
  for (const row of rows) {
    if (!row.stateId) continue;
    const date = bucketDate(row.reportingDate, "UTC");
    const dimensions = byDate.get(date) ?? new Map<string, { stateId: string; wip: number; lastObservedAt: number; dataQuality: DataQuality }>();
    const dimension = JSON.stringify([row.teamId ?? "__team__", row.workflowId ?? "__workflow__", row.stateId, row.classOfService ?? "__none__"]);
    const observedAt = new Date(row.lastObservedAt).getTime();
    const previous = dimensions.get(dimension);
    if (!previous || observedAt >= previous.lastObservedAt) dimensions.set(dimension, { stateId: row.stateId, wip: row.endOfDayWip, lastObservedAt: observedAt, dataQuality: row.dataQuality === "unavailable" ? "unavailable" : row.dataQuality === "estimated" ? "estimated" : "exact" });
    byDate.set(date, dimensions);
  }
  return [...byDate.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, dimensions]) => {
    const states = new Map<string, { wip: number; dataQuality: DataQuality }>();
    for (const value of dimensions.values()) {
      const state = states.get(value.stateId) ?? { wip: 0, dataQuality: "exact" as DataQuality };
      state.wip += value.wip;
      if (value.dataQuality === "unavailable" || value.dataQuality === "estimated") state.dataQuality = value.dataQuality;
      states.set(value.stateId, state);
    }
    const ordered = [...states.entries()].sort(([left], [right]) => left.localeCompare(right));
    return { date, states: ordered.map(([stateId, value]) => ({ stateId, wip: value.wip })), totalWip: ordered.reduce((sum, [, value]) => sum + value.wip, 0), dataQuality: ordered.some(([, value]) => value.dataQuality === "unavailable") ? "unavailable" : ordered.some(([, value]) => value.dataQuality === "estimated") ? "estimated" : "exact" };
  });
}

export function bucketDate(value: string | Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
