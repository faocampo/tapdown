import { describe, expect, it } from "vitest";
import { capacitySnapshot, capacitySnapshotFromProjection, evaluateSle, evaluateTransition, evaluateTransitionFromProjection, isCommitted, KanbanError, recommendWipLimit, validatePolicy } from "./policy";
import { flowIssue, kanbanPolicy } from "./fixtures";

const member = { userId: "u1", workspaceId: "workspace-1", role: "member" as const, teamIds: ["team-1"] };
const manager = { ...member, role: "manager" as const };

describe("Kanban policy", () => {
  it("validates a complete definition of workflow", () => expect(validatePolicy(kanbanPolicy)).toBe(kanbanPolicy));
  it("rejects missing WIP controls and SLEs", () => expect(() => validatePolicy({ ...kanbanPolicy, limits: [], serviceLevels: [] })).toThrow(KanbanError));
  it("recognizes only commitment-through-delivery work as WIP", () => {
    expect(isCommitted(kanbanPolicy, flowIssue({ stateId: "ready" }))).toBe(false);
    expect(isCommitted(kanbanPolicy, flowIssue({ stateId: "development", committedAt: "2026-07-01T00:00:00Z" }))).toBe(true);
    expect(isCommitted(kanbanPolicy, flowIssue({ stateId: "done", deliveredAt: "2026-07-02T00:00:00Z" }))).toBe(false);
  });
  it("counts blocked work against its prior state", () => {
    const issue = flowIssue({ stateId: "blocked", blockedFromStateId: "development", committedAt: "2026-07-01T00:00:00Z" });
    expect(capacitySnapshot(kanbanPolicy, [issue]).limits.find((limit) => limit.id === "development-limit")?.currentItems).toBe(1);
  });
  it("evaluates the same limits from a grouped database projection", () => {
    const candidate = flowIssue({ id: "c" });
    const projection = [{ effectiveStateId: "development", classOfService: "standard" as const, count: 1 }];
    const decision = evaluateTransitionFromProjection({ policy: kanbanPolicy, issue: candidate, projection, toStateId: "development", actor: member });
    expect(decision.capacity.limits.find((limit) => limit.id === "development-limit")?.currentItems).toBe(2);
    expect(() => evaluateTransitionFromProjection({ policy: kanbanPolicy, issue: candidate, projection: [{ ...projection[0], count: 2 }], toStateId: "development", actor: member })).toThrowError(expect.objectContaining({ code: "WIP_LIMIT_EXCEEDED" }));
  });
  it("counts grouped blocked-state projections against their source state", () => {
    const snapshot = capacitySnapshotFromProjection(kanbanPolicy, [{ effectiveStateId: "development", classOfService: "standard", count: 1 }]);
    expect(snapshot.limits.find((limit) => limit.id === "development-limit")?.currentItems).toBe(1);
  });
});

describe("WIP enforcement", () => {
  const inDevelopment = [flowIssue({ id: "a", stateId: "development", committedAt: "2026-07-01T00:00:00Z" }), flowIssue({ id: "b", stateId: "development", committedAt: "2026-07-01T00:00:00Z" })];
  it("rejects entry into a full state", () => {
    const candidate = flowIssue({ id: "c" });
    expect(() => evaluateTransition({ policy: kanbanPolicy, issue: candidate, allIssues: [...inDevelopment, candidate], toStateId: "development", actor: member })).toThrowError(expect.objectContaining({ code: "WIP_LIMIT_EXCEEDED" }));
  });
  it("allows movement out of an over-limit area", () => {
    const moving = inDevelopment[0];
    expect(evaluateTransition({ policy: kanbanPolicy, issue: moving, allIssues: [...inDevelopment, flowIssue({ id: "c", stateId: "development", committedAt: "2026-07-01T00:00:00Z" })], toStateId: "staging", actor: member }).allowed).toBe(true);
  });
  it("records violations without rejecting in observation mode", () => {
    const candidate = flowIssue({ id: "c" });
    const decision = evaluateTransition({ policy: { ...kanbanPolicy, status: "observing" }, issue: candidate, allIssues: [...inDevelopment, candidate], toStateId: "development", actor: member });
    expect(decision.allowed).toBe(true); expect(decision.observedViolation).toBe(true);
  });
  it("allows a manager override with a reason", () => {
    const candidate = flowIssue({ id: "c" });
    const decision = evaluateTransition({ policy: kanbanPolicy, issue: candidate, allIssues: [...inDevelopment, candidate], toStateId: "development", actor: manager, override: { limitIds: ["development-limit", "delivery-system-limit"], reason: "Production incident" } });
    expect(decision.overrideApplied).toBe(true);
  });
  it("requires a reason for a manager override", () => {
    const candidate = flowIssue({ id: "c" });
    expect(() => evaluateTransition({ policy: kanbanPolicy, issue: candidate, allIssues: [...inDevelopment, candidate], toStateId: "development", actor: manager, override: { limitIds: ["development-limit", "delivery-system-limit"], reason: "" } })).toThrowError(expect.objectContaining({ code: "OVERRIDE_REASON_REQUIRED" }));
  });
});

describe("SLE and recommendations", () => {
  it("uses class-specific service levels and aging thresholds", () => {
    const issue = flowIssue({ classOfService: "expedite", stateId: "development", committedAt: "2026-07-01T00:00:00Z" });
    expect(evaluateSle(kanbanPolicy, issue, new Date("2026-07-02T12:00:00Z"))).toMatchObject({ status: "warning", targetSeconds: 172800 });
  });
  it("recommends the greater of current WIP and P85 history", () => expect(recommendWipLimit(4, [1, 2, 3, 4, 5, 6, 7])).toBe(6));
});
