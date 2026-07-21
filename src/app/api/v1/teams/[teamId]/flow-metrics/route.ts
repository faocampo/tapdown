import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { flowMetricsQuerySchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { teamId } = await context.params;
    const filters = flowMetricsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return NextResponse.json({ data: await kanbanRuntime.getMetrics(teamId, actor, filters), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, max-age=30" } });
  }, id);
}
