import { describe, expect, it } from "vitest";
import { buildFlowIntervals, mergeIntervals, stateAt } from "./flow-intervals";

describe("flow evidence intervals", () => {
  it("unions overlapping blockers and subtracts only active-state blocked time from touch time", () => {
    const summary = buildFlowIntervals({
      committedAt: "2026-07-01T00:00:00Z",
      deliveredAt: "2026-07-01T06:00:00Z",
      initialStateId: "queue",
      dataQuality: "exact",
      stateKinds: { queue: "queue", active: "active", done: "finished" },
      transitions: [
        { fromStateId: "queue", toStateId: "active", occurredAt: "2026-07-01T02:00:00Z" },
        { fromStateId: "active", toStateId: "done", occurredAt: "2026-07-01T06:00:00Z" },
      ],
      blocks: [
        { startedAt: "2026-07-01T01:00:00Z", resolvedAt: "2026-07-01T03:00:00Z" },
        { startedAt: "2026-07-01T02:30:00Z", resolvedAt: "2026-07-01T04:00:00Z" },
      ],
    });

    expect(summary).toMatchObject({
      cycleTimeSeconds: 21_600,
      waitingStateSeconds: 7_200,
      activeStateSeconds: 14_400,
      blockedSeconds: 10_800,
      activeTouchSeconds: 7_200,
    });
    expect(summary.blockedIntervals).toHaveLength(1);
    expect(stateAt(summary, "2026-07-01T03:00:00Z")?.stateId).toBe("active");
  });

  it("clips open blockers to the observation instant and retains exact evidence quality", () => {
    const summary = buildFlowIntervals({
      committedAt: "2026-07-01T00:00:00Z",
      initialStateId: "active",
      transitions: [],
      stateKinds: { active: "active" },
      blocks: [{ startedAt: "2026-07-01T01:00:00Z" }],
      dataQuality: "exact",
    }, new Date("2026-07-01T03:00:00Z"));
    expect(summary.blockedSeconds).toBe(7_200);
    expect(summary.activeTouchSeconds).toBe(3_600);
    expect(summary.dataQuality).toBe("exact");
  });

  it("merges adjacent intervals without double counting", () => {
    expect(mergeIntervals([
      { start: new Date("2026-07-01T00:00:00Z"), end: new Date("2026-07-01T01:00:00Z") },
      { start: new Date("2026-07-01T01:00:00Z"), end: new Date("2026-07-01T02:00:00Z") },
    ])).toEqual([{ start: new Date("2026-07-01T00:00:00Z"), end: new Date("2026-07-01T02:00:00Z") }]);
  });

  it("caps a later terminal event at the requested historical observation", () => {
    const summary = buildFlowIntervals({
      committedAt: "2026-07-01T00:00:00Z",
      deliveredAt: "2026-07-03T00:00:00Z",
      initialStateId: "active",
      stateKinds: { active: "active" },
      transitions: [],
      blocks: [],
      dataQuality: "exact",
    }, new Date("2026-07-02T00:00:00Z"));
    expect(summary.end.toISOString()).toBe("2026-07-02T00:00:00.000Z");
    expect(summary.cycleTimeSeconds).toBe(86_400);
  });
});
