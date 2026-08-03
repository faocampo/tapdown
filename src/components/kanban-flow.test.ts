import { describe, expect, it } from "vitest";
import { reconcileTransitionBoard, reconcileTransitionMetrics } from "./kanban-flow";

describe("Kanban transition reconciliation", () => {
  it("applies the authoritative issue version, state, capacity, and current metric delta without a refetch", () => {
    const board = { limits: [{ id: "limit", name: "Development", stateIds: ["development"], maxItems: 2, currentItems: 2, remaining: 0, violated: false, observing: false, scope: "state" }], columns: [{ state: { id: "ready", name: "Ready", color: "#000", position: 1 }, items: [{ id: "issue", identifier: "ENG-1", title: "Work", stateId: "ready", version: 1, classOfService: "standard", allowedStateIds: ["development"], sle: { status: "normal", dataQuality: "exact" } }] }, { state: { id: "development", name: "Development", color: "#111", position: 2 }, items: [] }] } as Parameters<typeof reconcileTransitionBoard>[0];
    const result = { issue: { id: "issue", stateId: "development", version: 2 }, capacity: { limits: [{ ...board.limits[0], currentItems: 1, remaining: 1 }] }, flowMetricDelta: { wip: 1, throughput: 0 } } as Parameters<typeof reconcileTransitionBoard>[1];
    const reconciled = reconcileTransitionBoard(board, result);
    expect(reconciled.columns[1].items[0]).toMatchObject({ id: "issue", stateId: "development", version: 2 });
    expect(reconciled.limits[0]).toMatchObject({ currentItems: 1, remaining: 1 });
    const metrics = { metrics: { wip: 2, throughput: 3 } } as Parameters<typeof reconcileTransitionMetrics>[0];
    expect(reconcileTransitionMetrics(metrics, result.flowMetricDelta)).toMatchObject({ metrics: { wip: 3, throughput: 3 } });
  });
});
