import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";

export function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const viewId = request.nextUrl.searchParams.get("viewId");
    const scope = viewId ? await queryIssueViewScope(actor, viewId) : null;
    const dashboard = await workRuntime.dashboard(actor, scope?.view.definition);
    return NextResponse.json({ data: { ...dashboard, ...(scope ? { scope } : {}) }, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}
