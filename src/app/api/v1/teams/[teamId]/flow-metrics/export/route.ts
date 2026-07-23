import { NextRequest } from "next/server";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { flowMetricsQuerySchema } from "@/modules/kanban/application/schemas";
import { serializeFlowMetricsCsv } from "@/modules/kanban/application/metrics-export";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const actor = await resolveActor(); const { teamId } = await context.params; const filters = flowMetricsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams)); const result = await kanbanRuntime.getMetrics(teamId, actor, filters);
  return new Response(serializeFlowMetricsCsv(result), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${teamId}-flow-metrics.csv"` } });
}
