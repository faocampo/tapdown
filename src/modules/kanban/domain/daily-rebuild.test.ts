import { describe, expect, it } from "vitest";
import { rebuildDailyMetrics } from "./daily-rebuild";

describe("deterministic daily metric rebuild", () => {
  it("reconstructs WIP and terminal counters from the transition ledger", () => {
    const runs = [{ workspaceId: "w", teamId: "t", workflowId: "wf", classOfService: "standard" as const, committedAt: "2026-07-01T10:00:00Z", deliveredAt: "2026-07-03T10:00:00Z", blockedTimeSeconds: 120, blocked: false, dataQuality: "exact" as const, transitions: [{ toStateId: "ready", occurredAt: "2026-07-01T10:00:00Z" }, { toStateId: "active", occurredAt: "2026-07-02T10:00:00Z" }] }];
    const result = rebuildDailyMetrics({ runs, timezone: "UTC", from: new Date("2026-07-01T00:00:00Z"), to: new Date("2026-07-03T23:59:59Z") });
    expect(result).toEqual([
      expect.objectContaining({ reportingDate: "2026-07-01", stateId: "ready", endOfDayWip: 1, arrivals: 1, commitments: 1 }),
      expect.objectContaining({ reportingDate: "2026-07-02", stateId: "active", endOfDayWip: 1 }),
      expect.objectContaining({ reportingDate: "2026-07-03", stateId: "active", endOfDayWip: 0, deliveries: 1, accumulatedBlockedSeconds: 120 }),
    ]);
  });

  it("keeps retries deterministic and preserves estimated quality", () => {
    const run = { workspaceId: "w", teamId: "t", workflowId: "wf", classOfService: "expedite" as const, committedAt: "2026-07-01T00:00:00Z", cancelledAt: "2026-07-01T12:00:00Z", blockedTimeSeconds: 0, blocked: true, dataQuality: "estimated" as const, transitions: [{ toStateId: "active", occurredAt: "2026-07-01T00:00:00Z" }] };
    const input = { runs: [run], timezone: "America/Argentina/Buenos_Aires", from: new Date("2026-07-01T03:00:00Z"), to: new Date("2026-07-02T03:00:00Z") };
    expect(rebuildDailyMetrics(input)).toEqual(rebuildDailyMetrics(input));
    expect(rebuildDailyMetrics(input).find((row) => row.reportingDate === "2026-07-01")).toMatchObject({ dataQuality: "estimated", cancellations: 1, blockedItems: 0 });
  });
});
