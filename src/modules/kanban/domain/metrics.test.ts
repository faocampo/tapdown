import { describe, expect, it } from "vitest";
import { bucketDate, calculateFlowMetrics, consolidateDailyMetrics, percentile } from "./metrics";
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
    expect(metrics).toMatchObject({ wip: 1, throughput: 1, cycleTimesSeconds: [86400], blockedSeconds: 3600 });
    expect(metrics.flowEfficiency).toBe(0.5);
  });
  it("buckets reporting dates in workspace timezone", () => expect(bucketDate("2026-07-21T01:00:00Z", "America/Argentina/Buenos_Aires")).toBe("2026-07-20"));
  it("consolidates persisted state and class dimensions without duplicating snapshots", () => {
    const daily = consolidateDailyMetrics([
      { reportingDate: "2026-07-01", endOfDayWip: 3, arrivals: 2, commitments: 1, deliveries: 0, cancellations: 0, blockedItems: 1, accumulatedBlockedSeconds: 120, lastObservedAt: "2026-07-01T10:00:00Z" },
      { reportingDate: "2026-07-01", endOfDayWip: 4, arrivals: 1, commitments: 2, deliveries: 1, cancellations: 0, blockedItems: 2, accumulatedBlockedSeconds: 240, lastObservedAt: "2026-07-01T12:00:00Z" },
    ]);
    expect(daily).toEqual([{ date: "2026-07-01", wip: 4, arrivals: 3, commitments: 3, deliveries: 1, cancellations: 0, blockedItems: 2, blockedSeconds: 240, dataQuality: "exact" }]);
  });
});
