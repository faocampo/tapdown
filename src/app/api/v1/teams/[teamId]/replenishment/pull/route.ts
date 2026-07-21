import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { teamId } = await context.params;
    const body = await request.json().catch(() => ({})) as { expectedVersion?: number };
    return NextResponse.json({ data: await kanbanRuntime.pullNext(teamId, actor, body.expectedVersion), requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
