import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const params = await context.params;
    const data = await kanbanRuntime.listReplenishmentDecisions(params.teamId, actor);
    return NextResponse.json({ data, requestId: id }, {
      headers: { "x-request-id": id, "cache-control": "private, no-store" },
    });
  }, id);
}
