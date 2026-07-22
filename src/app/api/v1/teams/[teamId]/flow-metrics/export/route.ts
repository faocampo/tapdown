import { NextRequest } from "next/server";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { flowMetricsQuerySchema } from "@/modules/kanban/application/schemas";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const actor = await resolveActor(); const { teamId } = await context.params; const filters = flowMetricsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams)); const { metrics } = await kanbanRuntime.getMetrics(teamId, actor, filters);
  const rows: Array<Array<string | number>> = [["metric", "value"], ["current_wip", metrics.wip], ["throughput", metrics.throughput], ["blocked_seconds", metrics.blockedSeconds], ["flow_efficiency", metrics.flowEfficiency ?? ""], [], ["reporting_date", "wip", "arrivals", "commitments", "deliveries", "cancellations", "blocked_items", "blocked_seconds"]];
  rows.push(...metrics.daily.map((day) => [day.date, day.wip, day.arrivals, day.commitments, day.deliveries, day.cancellations, day.blockedItems, day.blockedSeconds]));
  rows.push([], ["cfd_reporting_date", "state_id", "state_wip", "total_wip"]);
  for (const point of metrics.cumulativeFlow) for (const state of point.states) rows.push([point.date, state.stateId, state.wip, point.totalWip]);
  return new Response(rows.map((row) => row.map((cell) => JSON.stringify(cell)).join(",")).join("\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${teamId}-flow-metrics.csv"` } });
}
