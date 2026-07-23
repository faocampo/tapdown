import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";
import { csvCell } from "@/modules/work/application/view-export";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id: viewId } = await context.params;
    const scope = await queryIssueViewScope(actor, viewId);
    const rows = [
      ["issue_id", "identifier", "title", "team_id", "project_id", "state_id", "priority", "class_of_service", "version", "updated_at"],
      ...scope.items.map((item) => [item.id, item.identifier, item.title, item.teamId, item.projectId, item.stateId, item.priority, item.classOfService, item.version, item.updatedAt]),
    ];
    return new NextResponse(`${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="curve-view-${scope.view.id}.csv"`,
        "x-request-id": id,
        "x-view-scope-total": String(scope.total),
        "x-view-dataset-version": scope.datasetVersion,
        "cache-control": "private, no-store",
      },
    });
  }, id);
}
