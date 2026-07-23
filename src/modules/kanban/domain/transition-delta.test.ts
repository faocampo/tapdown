import { describe, expect, it } from "vitest";
import { flowMetricDelta } from "./transition-delta";

describe("flow metric transition delta", () => {
  it("counts commitment, delivery, cancellation, and in-flow movement exactly once", () => {
    expect(flowMetricDelta({ openedFlowRun: true, delivered: false, cancelled: false })).toEqual({ wip: 1, throughput: 0 });
    expect(flowMetricDelta({ openedFlowRun: false, delivered: true, cancelled: false })).toEqual({ wip: -1, throughput: 1 });
    expect(flowMetricDelta({ openedFlowRun: false, delivered: false, cancelled: true })).toEqual({ wip: -1, throughput: 0 });
    expect(flowMetricDelta({ openedFlowRun: false, delivered: false, cancelled: false })).toEqual({ wip: 0, throughput: 0 });
  });
});
