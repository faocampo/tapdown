import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { kanbanBoardQuerySchema } from "@/modules/kanban/application/schemas";
import { parseFilterAst } from "@/modules/work/application/filter";
import { flowFilterFromAst } from "@/modules/kanban/application/flow-filter";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { teamId } = await context.params;
    const query = kanbanBoardQuerySchema.parse({ stateIds: request.nextUrl.searchParams.getAll("stateId"), laneLimit: request.nextUrl.searchParams.get("laneLimit") ?? undefined }); const saved = request.nextUrl.searchParams.get("filter"); const flow = saved ? flowFilterFromAst(parseFilterAst(saved)) : undefined;
    if (flow?.teamId && flow.teamId !== teamId) throw Object.assign(new Error("The saved view targets a different team."), { code: "FORBIDDEN" });
    if (flow?.projectId || flow?.classOfService || flow?.from || flow?.to) throw Object.assign(new Error("This saved view contains predicates that require the flow analytics surface."), { code: "VALIDATION_FAILED" });
    if (flow?.stateIds.length) query.stateIds = flow.stateIds;
    return NextResponse.json({ data: await kanbanRuntime.getBoard(teamId, actor, query), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}
