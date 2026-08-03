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
    const rawRange = request.nextUrl.searchParams.get("range");
    const parsedRange = rawRange ? Number.parseInt(rawRange, 10) : 30;
    const rangeDays = [7, 30, 90].includes(parsedRange) ? parsedRange : 30;
    const scope = viewId ? await queryIssueViewScope(actor, viewId) : null;
    const dashboard = await workRuntime.dashboard(actor, scope?.view.definition, rangeDays);
    return NextResponse.json({ data: { ...dashboard, ...(scope ? { scope } : {}), rangeDays }, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}
