import { describe, expect, it } from "vitest";
import { bucketDate, calculateFlowMetrics, consolidateCumulativeFlow, consolidateDailyMetrics, flowMetricDatasetVersion, percentile } from "./metrics";
import { flowIssue } from "./fixtures";

describe("flow metrics", () => {
  it("uses nearest-rank percentiles", () => expect(percentile([1, 2, 3, 4, 5], 0.85)).toBe(5));
  it("excludes estimated and cancelled runs from cycle time and throughput", () => {
    const samples = [
      { issueId: "a", teamId: "t", workflowId: "w", classOfService: "standard" as const, committedAt: "2026-07-01T00:00:00Z", deliveredAt: "2026-07-02T00:00:00Z", blockedSeconds: 3600, activeSeconds: 43200, dataQuality: "exact" as const },
      { issueId: "b", teamId: "t", workflowId: "w", classOfService: "standard" as const, committedAt: "2026-07-01T00:00:00Z", deliveredAt: "2026-07-03T00:00:00Z", blockedSeconds: 0, activeSeconds: 3600, dataQuality: "estimated" as const },
      { issueId: "c", teamId: "t", workflowId: "w", classOfService: "standard" as const, committedAt: "2026-07-01T00:00:00Z", cancelledAt: "2026-07-02T00:00:00Z", blockedSeconds: 0, activeSeconds: 0, dataQuality: "exact" as const },
    ];
    const metrics = calculateFlowMetrics(samples, [flowIssue({ stateId: "development", committedAt: "2026-07-02T00:00:00Z" })], new Date("2026-07-03T00:00:00Z"));
    expect(metrics).toMatchObject({ wip: 1, throughput: 1, cycleTimesSeconds: [86400], blockedSeconds: 3600, activeSeconds: 43200 });
    expect(metrics.dataQuality).toEqual({ exact: 3, estimated: 1, unavailable: 0 });
    expect(metrics.flowEfficiency).toBe(0.5);
  });
  it("buckets reporting dates in workspace timezone", () => expect(bucketDate("2026-07-21T01:00:00Z", "America/Argentina/Buenos_Aires")).toBe("2026-07-20"));
  it("versions equivalent metric datasets deterministically", () => {
    const base = { filters: { teamId: "team-a", from: new Date("2026-07-01T00:00:00Z") }, metrics: { daily: [{ date: "2026-07-01", wip: 2 }], dataQuality: { exact: 2, estimated: 0, unavailable: 0 } } };
    expect(flowMetricDatasetVersion(base)).toBe(flowMetricDatasetVersion({ metrics: base.metrics, filters: { from: new Date("2026-07-01T00:00:00Z"), teamId: "team-a" } }));
    expect(flowMetricDatasetVersion({ ...base, filters: { ...base.filters, teamId: "team-b" } })).not.toBe(flowMetricDatasetVersion(base));
  });
  it("consolidates persisted state and class dimensions without duplicating snapshots", () => {
    const daily = consolidateDailyMetrics([
      { reportingDate: "2026-07-01", endOfDayWip: 3, arrivals: 2, commitments: 1, deliveries: 0, cancellations: 0, blockedItems: 1, accumulatedBlockedSeconds: 120, lastObservedAt: "2026-07-01T10:00:00Z" },
      { reportingDate: "2026-07-01", endOfDayWip: 4, arrivals: 1, commitments: 2, deliveries: 1, cancellations: 0, blockedItems: 2, accumulatedBlockedSeconds: 240, lastObservedAt: "2026-07-01T12:00:00Z" },
    ]);
    expect(daily).toEqual([{ date: "2026-07-01", wip: 4, arrivals: 3, commitments: 3, deliveries: 1, cancellations: 0, blockedItems: 2, blockedSeconds: 240, dataQuality: "exact" }]);
  });
  it("builds state bands from the latest class snapshots", () => {
    const cfd = consolidateCumulativeFlow([
      { reportingDate: "2026-07-01", stateId: "ready", classOfService: "standard", endOfDayWip: 2, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 0, accumulatedBlockedSeconds: 0, lastObservedAt: "2026-07-01T10:00:00Z" },
      { reportingDate: "2026-07-01", stateId: "ready", classOfService: "expedite", endOfDayWip: 1, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 0, accumulatedBlockedSeconds: 0, lastObservedAt: "2026-07-01T10:00:00Z" },
      { reportingDate: "2026-07-01", stateId: "development", classOfService: "standard", endOfDayWip: 1, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 0, accumulatedBlockedSeconds: 0, lastObservedAt: "2026-07-01T10:00:00Z" },
      { reportingDate: "2026-07-01", stateId: "ready", classOfService: "standard", endOfDayWip: 3, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 0, accumulatedBlockedSeconds: 0, lastObservedAt: "2026-07-01T12:00:00Z" },
    ]);
    expect(cfd).toEqual([{ date: "2026-07-01", states: [{ stateId: "development", wip: 1 }, { stateId: "ready", wip: 4 }], totalWip: 5, dataQuality: "exact" }]);
  });
  it("sums state snapshots into a daily WIP total", () => {
    const daily = consolidateDailyMetrics([
      { reportingDate: "2026-07-01", stateId: "ready", classOfService: "standard", endOfDayWip: 2, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 1, accumulatedBlockedSeconds: 240, lastObservedAt: "2026-07-01T10:00:00Z" },
      { reportingDate: "2026-07-01", stateId: "development", classOfService: "standard", endOfDayWip: 3, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 0, accumulatedBlockedSeconds: 240, lastObservedAt: "2026-07-01T10:00:00Z" },
    ]);
    expect(daily[0]).toMatchObject({ wip: 5, blockedItems: 1, blockedSeconds: 480 });
  });

  it("keeps team and workflow dimensions distinct when consolidating workspace metrics", () => {
    const rows = [
      { teamId: "team-a", workflowId: "workflow-a", reportingDate: "2026-07-01", stateId: "ready", classOfService: "standard", endOfDayWip: 2, arrivals: 1, commitments: 1, deliveries: 0, cancellations: 0, blockedItems: 1, accumulatedBlockedSeconds: 120, lastObservedAt: "2026-07-01T10:00:00Z" },
      { teamId: "team-b", workflowId: "workflow-b", reportingDate: "2026-07-01", stateId: "ready", classOfService: "standard", endOfDayWip: 3, arrivals: 2, commitments: 2, deliveries: 1, cancellations: 0, blockedItems: 2, accumulatedBlockedSeconds: 240, lastObservedAt: "2026-07-01T10:00:00Z" },
    ];
    expect(consolidateDailyMetrics(rows)[0]).toMatchObject({ wip: 5, arrivals: 3, commitments: 3, deliveries: 1, blockedItems: 3, blockedSeconds: 360 });
    expect(consolidateCumulativeFlow(rows)[0]).toMatchObject({ states: [{ stateId: "ready", wip: 5 }], totalWip: 5 });
  });
});
