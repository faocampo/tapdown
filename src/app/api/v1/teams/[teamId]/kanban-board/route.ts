import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { kanbanBoardQuerySchema } from "@/modules/kanban/application/schemas";
import { parseFilterAst } from "@/modules/work/application/filter";
import { flowFilterFromAst } from "@/modules/kanban/application/flow-filter";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { teamId } = await context.params;
    const query = kanbanBoardQuerySchema.parse({ stateIds: request.nextUrl.searchParams.getAll("stateId"), laneLimit: request.nextUrl.searchParams.get("laneLimit") ?? undefined });
    const viewId = request.nextUrl.searchParams.get("viewId");
    const saved = request.nextUrl.searchParams.get("filter");
    if (viewId && saved) throw Object.assign(new Error("Use either filter or viewId, not both."), { code: "VALIDATION_FAILED" });
    const scope = viewId ? await queryIssueViewScope(actor, viewId) : null;
    if (scope && scope.view.definition.scope.teamId !== teamId) throw Object.assign(new Error("Kanban boards require a saved view scoped to this team."), { code: "VALIDATION_FAILED" });
    const definition = scope?.view.definition ?? (saved ? parseFilterAst(saved) : undefined);
    const flow = definition && !scope ? flowFilterFromAst(definition) : undefined;
    if (flow?.teamId && flow.teamId !== teamId) throw Object.assign(new Error("The saved view targets a different team."), { code: "FORBIDDEN" });
    if (flow?.projectId || flow?.classOfService || flow?.from || flow?.to) throw Object.assign(new Error("This saved view contains predicates that require the flow analytics surface."), { code: "VALIDATION_FAILED" });
    if (flow?.stateIds.length) query.stateIds = flow.stateIds;
    const board = await kanbanRuntime.getBoard(teamId, actor, query);
    const data = scope ? (() => {
      const issueIds = new Set(scope.issueIds);
      const columns = board.columns.map((column) => ({ ...column, items: column.items.filter((issue) => issueIds.has(issue.id)) }));
      return { ...board, columns, oldestItemSeconds: Math.max(0, ...columns.flatMap((column) => column.items.map((issue) => issue.sle.ageSeconds ?? 0))), scope };
    })() : board;
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}
