import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id: viewId } = await context.params;
    return NextResponse.json(
      { data: await queryIssueViewScope(actor, viewId), requestId: id },
      { headers: { "x-request-id": id, "cache-control": "private, no-store" } },
    );
  }, id);
}
