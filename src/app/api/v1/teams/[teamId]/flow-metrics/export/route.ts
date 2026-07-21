import { NextRequest } from "next/server";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(_request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const actor = await resolveActor(); const { teamId } = await context.params; const { metrics } = await kanbanRuntime.getMetrics(teamId, actor);
  const rows = [["metric", "value"], ["current_wip", metrics.wip], ["throughput", metrics.throughput], ["blocked_seconds", metrics.blockedSeconds], ["flow_efficiency", metrics.flowEfficiency ?? ""]];
  return new Response(rows.map((row) => row.map((cell) => JSON.stringify(cell)).join(",")).join("\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${teamId}-flow-metrics.csv"` } });
}
