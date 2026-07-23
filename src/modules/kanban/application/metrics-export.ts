import type { FlowMetricExclusions, FlowMetrics } from "../domain/types";

export interface FlowMetricsExportPayload {
  datasetVersion: string;
  generatedAt: string;
  sourceWatermark: string | null;
  exclusions: FlowMetricExclusions;
  metrics: FlowMetrics;
}

function csvCell(value: string | number) {
  return JSON.stringify(value);
}

/** Serializes the same consolidated metric DTO returned by the JSON endpoint. */
export function serializeFlowMetricsCsv(result: FlowMetricsExportPayload) {
  const { metrics } = result;
  const rows: Array<Array<string | number>> = [
    ["metadata", "value"],
    ["dataset_version", result.datasetVersion],
    ["generated_at", result.generatedAt],
    ["source_watermark", result.sourceWatermark ?? ""],
    ["excluded_estimated_history", result.exclusions.estimatedHistory],
    ["excluded_unavailable_history", result.exclusions.unavailableHistory],
    ["excluded_cancelled_runs", result.exclusions.cancelledRuns],
    [],
    ["metric", "value"],
    ["current_wip", metrics.wip],
    ["throughput", metrics.throughput],
    ["blocked_seconds", metrics.blockedSeconds],
    ["active_seconds", metrics.activeSeconds],
    ["flow_efficiency", metrics.flowEfficiency ?? ""],
    [],
    ["reporting_date", "wip", "arrivals", "commitments", "deliveries", "cancellations", "blocked_items", "blocked_seconds", "data_quality"],
  ];
  rows.push(...metrics.daily.map((day) => [day.date, day.wip, day.arrivals, day.commitments, day.deliveries, day.cancellations, day.blockedItems, day.blockedSeconds, day.dataQuality]));
  rows.push([], ["cfd_reporting_date", "state_id", "state_wip", "total_wip", "data_quality"]);
  for (const point of metrics.cumulativeFlow) {
    for (const state of point.states) rows.push([point.date, state.stateId, state.wip, point.totalWip, point.dataQuality]);
  }
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}
