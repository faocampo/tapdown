import { describe, expect, it } from "vitest";
import { serializeFlowMetricsCsv } from "./metrics-export";

describe("flow metrics CSV export", () => {
  it("serializes the canonical JSON metric totals, quality, and evidence metadata", () => {
    const csv = serializeFlowMetricsCsv({
      datasetVersion: "a".repeat(64),
      generatedAt: "2026-07-23T12:00:00.000Z",
      sourceWatermark: "2026-07-23T11:00:00.000Z",
      exclusions: {
        estimatedHistory: 2,
        unavailableHistory: 1,
        cancelledRuns: 3,
        cycleTimePolicy: "Exact only.",
        forecastPolicy: "Exact only.",
      },
      metrics: {
        wip: 4,
        throughput: 2,
        workItemAgesSeconds: [10],
        cycleTimesSeconds: [20],
        blockedSeconds: 5,
        activeSeconds: 15,
        flowEfficiency: 0.75,
        percentiles: { p50: 20, p70: 20, p85: 20, p95: 20 },
        dataQuality: { exact: 2, estimated: 2, unavailable: 1 },
        daily: [{ date: "2026-07-23", wip: 4, arrivals: 3, commitments: 2, deliveries: 2, cancellations: 1, blockedItems: 1, blockedSeconds: 5, dataQuality: "estimated" }],
        cumulativeFlow: [{ date: "2026-07-23", states: [{ stateId: "active", wip: 4 }], totalWip: 4, dataQuality: "estimated" }],
      },
    });
    expect(csv).toContain(`"dataset_version","${"a".repeat(64)}"`);
    expect(csv).toContain('"throughput",2');
    expect(csv).toContain('"active_seconds",15');
    expect(csv).toContain('"2026-07-23",4,3,2,2,1,1,5,"estimated"');
    expect(csv).toContain('"2026-07-23","active",4,4,"estimated"');
  });
});
