import { describe, expect, it } from "vitest";
import { rebuildDailyMetrics, zonedStartOfDay } from "./daily-rebuild";

const stateKinds = { ready: "queue" as const, active: "active" as const, done: "finished" as const };

describe("deterministic daily metric rebuild", () => {
  it("reconstructs arrivals, WIP, terminal counters, blocker intervals, and state dimensions", () => {
    const runs = [{
      workspaceId: "w",
      teamId: "t",
      workflowId: "wf",
      classOfService: "standard" as const,
      committedAt: "2026-07-01T10:00:00Z",
      deliveredAt: "2026-07-03T10:00:00Z",
      dataQuality: "exact" as const,
      initialStateId: "ready",
      stateKinds,
      transitions: [{ fromStateId: "ready", toStateId: "active", occurredAt: "2026-07-02T10:00:00Z" }],
      blocks: [{ startedAt: "2026-07-02T12:00:00Z", resolvedAt: "2026-07-02T14:00:00Z" }],
    }];
    const arrivals = [{ workspaceId: "w", teamId: "t", workflowId: "wf", stateId: "ready", classOfService: "standard" as const, occurredAt: "2026-06-30T10:00:00Z", dataQuality: "exact" as const }];
    const result = rebuildDailyMetrics({ runs, arrivals, timezone: "UTC", from: new Date("2026-06-30T00:00:00Z"), to: new Date("2026-07-03T23:59:59Z") });
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({ reportingDate: "2026-06-30", stateId: "ready", arrivals: 1, commitments: 0 }),
      expect.objectContaining({ reportingDate: "2026-07-01", stateId: "ready", endOfDayWip: 1, commitments: 1 }),
      expect.objectContaining({ reportingDate: "2026-07-02", stateId: "active", endOfDayWip: 1, accumulatedBlockedSeconds: 7_200 }),
      expect.objectContaining({ reportingDate: "2026-07-03", stateId: "active", endOfDayWip: 0, deliveries: 1 }),
    ]));
  });

  it("keeps retries byte-equivalent and preserves estimated quality", () => {
    const run = {
      workspaceId: "w",
      teamId: "t",
      workflowId: "wf",
      classOfService: "expedite" as const,
      committedAt: "2026-07-01T03:00:00Z",
      cancelledAt: "2026-07-01T15:00:00Z",
      dataQuality: "estimated" as const,
      initialStateId: "active",
      stateKinds: { active: "active" as const },
      transitions: [],
      blocks: [{ startedAt: "2026-07-01T04:00:00Z", resolvedAt: "2026-07-01T05:00:00Z" }],
    };
    const input = { runs: [run], timezone: "America/Argentina/Buenos_Aires", from: new Date("2026-07-01T03:00:00Z"), to: new Date("2026-07-02T03:00:00Z") };
    expect(rebuildDailyMetrics(input)).toEqual(rebuildDailyMetrics(input));
    expect(rebuildDailyMetrics(input).find((row) => row.reportingDate === "2026-07-01")).toMatchObject({ dataQuality: "estimated", cancellations: 1, blockedItems: 0, accumulatedBlockedSeconds: 3_600 });
  });

  it("uses 23-hour and 25-hour local days across daylight-saving boundaries", () => {
    const spring = zonedStartOfDay("2026-03-09", "America/New_York").getTime() - zonedStartOfDay("2026-03-08", "America/New_York").getTime();
    const fall = zonedStartOfDay("2026-11-02", "America/New_York").getTime() - zonedStartOfDay("2026-11-01", "America/New_York").getTime();
    expect(spring / 3_600_000).toBe(23);
    expect(fall / 3_600_000).toBe(25);
  });

  it("keeps estimated deliveries visible as quality evidence without counting exact throughput", () => {
    const result = rebuildDailyMetrics({
      timezone: "UTC",
      from: new Date("2026-07-01T00:00:00Z"),
      to: new Date("2026-07-02T23:59:59Z"),
      runs: [{
        workspaceId: "w",
        teamId: "t",
        workflowId: "wf",
        classOfService: "standard",
        committedAt: "2026-07-01T00:00:00Z",
        deliveredAt: "2026-07-02T00:00:00Z",
        dataQuality: "estimated",
        initialStateId: "active",
        stateKinds: { active: "active" },
        transitions: [],
        blocks: [],
      }],
    });
    expect(result.find((row) => row.reportingDate === "2026-07-02")).toMatchObject({ deliveries: 0, dataQuality: "estimated" });
  });

  it("treats the observation instant inclusively for commitments and exclusively for deliveries", () => {
    const common = {
      workspaceId: "w",
      teamId: "t",
      workflowId: "wf",
      classOfService: "standard" as const,
      dataQuality: "exact" as const,
      initialStateId: "active",
      stateKinds: { active: "active" as const },
      transitions: [],
      blocks: [],
    };
    const result = rebuildDailyMetrics({
      timezone: "UTC",
      from: new Date("2026-07-01T00:00:00Z"),
      to: new Date("2026-07-01T12:00:00Z"),
      runs: [
        { ...common, committedAt: "2026-07-01T12:00:00Z" },
        { ...common, committedAt: "2026-07-01T10:00:00Z", deliveredAt: "2026-07-01T12:00:00Z" },
      ],
    });
    expect(result.find((row) => row.reportingDate === "2026-07-01")).toMatchObject({ endOfDayWip: 1, commitments: 2, deliveries: 1 });
  });
});
