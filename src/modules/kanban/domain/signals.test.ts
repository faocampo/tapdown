import { describe, expect, it } from "vitest";
import { evaluateAdditionalFlowSignals, flowSignalWindow } from "./signals";

const policy = {
  id: "policy-1", version: 2, commitmentStateId: "ready", deliveryStateId: "done",
  states: [{ id: "backlog", position: 0 }, { id: "ready", position: 1 }, { id: "build", position: 2 }, { id: "done", position: 3 }],
  limits: [{ id: "build-limit", name: "Build", scope: "state" as const, maxItems: 1, stateIds: ["build"] }],
  serviceLevels: [{ targetSeconds: 86_400 }],
};

describe("Kanban flow signals", () => {
  it("reports a WIP violation when a limit is exceeded", () => {
    const issues = ["a", "b"].map((id) => ({ id, teamId: "team-1", identifier: `CUR-${id}`, title: id, stateId: "build", classOfService: "standard" as const, committedAt: "2026-07-20T00:00:00Z" }));
    const signals = evaluateAdditionalFlowSignals({ policy, issues, now: new Date("2026-07-21T00:00:00Z") });
    expect(signals.map((signal) => signal.outcome)).toEqual(["wip_violation"]);
  });

  it("reports a bottleneck when a controlled area is full", () => {
    const signals = evaluateAdditionalFlowSignals({
      policy,
      issues: [{ id: "a", teamId: "team-1", identifier: "CUR-1", stateId: "build", classOfService: "standard", committedAt: "2026-07-20T00:00:00Z" }],
      now: new Date("2026-07-21T00:00:00Z"),
    });
    expect(signals).toEqual(expect.arrayContaining([expect.objectContaining({ outcome: "bottleneck", issueId: "a" })]));
  });

  it("reports Fixed-Date risk once the SLE window reaches its start", () => {
    const signals = evaluateAdditionalFlowSignals({
      policy,
      issues: [{ id: "fixed", teamId: "team-1", identifier: "CUR-1", stateId: "build", classOfService: "fixed_date", committedAt: "2026-07-19T00:00:00Z", dueDate: "2026-07-20T00:00:00Z" }],
      now: new Date("2026-07-20T00:00:00Z"),
    });
    expect(signals).toEqual(expect.arrayContaining([expect.objectContaining({ outcome: "fixed_date_risk", issueId: "fixed" })]));
  });

  it("reports Fixed-Date risk for an uncommitted replenishment candidate", () => {
    const signals = evaluateAdditionalFlowSignals({
      policy,
      issues: [{ id: "candidate", teamId: "team-1", identifier: "CUR-2", stateId: "backlog", classOfService: "fixed_date", dueDate: "2026-07-20T00:00:00Z" }],
      now: new Date("2026-07-20T00:00:00Z"),
    });
    expect(signals).toEqual(expect.arrayContaining([expect.objectContaining({ outcome: "fixed_date_risk", issueId: "candidate" })]));
  });

  it("uses stable hourly windows for replay-safe notification keys", () => {
    expect(flowSignalWindow(new Date("2026-07-21T12:59:59Z"))).toBe("2026-07-21T12:00:00.000Z");
    const issue = { id: "a", teamId: "team-1", identifier: "CUR-1", stateId: "build", classOfService: "standard" as const, committedAt: "2026-07-20T00:00:00Z" };
    const first = evaluateAdditionalFlowSignals({ policy, issues: [issue], now: new Date("2026-07-21T12:10:00Z") });
    const replay = evaluateAdditionalFlowSignals({ policy, issues: [issue], now: new Date("2026-07-21T12:55:00Z") });
    const nextWindow = evaluateAdditionalFlowSignals({ policy, issues: [issue], now: new Date("2026-07-21T13:00:00Z") });
    expect(first[0]?.deduplicationKey).toBe(replay[0]?.deduplicationKey);
    expect(nextWindow[0]?.deduplicationKey).not.toBe(first[0]?.deduplicationKey);
  });
});
