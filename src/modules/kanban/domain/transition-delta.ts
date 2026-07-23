export type FlowMetricDelta = { wip: number; throughput: number };

/** Exact current-card changes caused by one committed flow transition. */
export function flowMetricDelta(input: { openedFlowRun: boolean; delivered: boolean; cancelled: boolean }): FlowMetricDelta {
  return { wip: input.openedFlowRun ? 1 : input.delivered || input.cancelled ? -1 : 0, throughput: input.delivered ? 1 : 0 };
}
