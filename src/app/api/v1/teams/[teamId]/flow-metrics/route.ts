import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { flowMetricsQuerySchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { parseFilterAst } from "@/modules/work/application/filter";
import { flowFilterFromAst } from "@/modules/kanban/application/flow-filter";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { teamId } = await context.params;
    const filters = flowMetricsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams)); const saved = request.nextUrl.searchParams.get("filter"); const flow = saved ? flowFilterFromAst(parseFilterAst(saved)) : undefined;
    if (flow?.teamId && flow.teamId !== teamId) throw Object.assign(new Error("The saved view targets a different team."), { code: "FORBIDDEN" });
    return NextResponse.json({ data: await kanbanRuntime.getMetrics(teamId, actor, { ...filters, projectId: flow?.projectId ?? filters.projectId, classOfService: flow?.classOfService ?? filters.classOfService, from: flow?.from ?? filters.from, to: flow?.to ?? filters.to }), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, max-age=30" } });
  }, id);
}
