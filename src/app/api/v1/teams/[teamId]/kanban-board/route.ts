import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { kanbanBoardQuerySchema } from "@/modules/kanban/application/schemas";

export async function GET(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { teamId } = await context.params;
    const query = kanbanBoardQuerySchema.parse({ stateIds: request.nextUrl.searchParams.getAll("stateId"), laneLimit: request.nextUrl.searchParams.get("laneLimit") ?? undefined });
    return NextResponse.json({ data: await kanbanRuntime.getBoard(teamId, actor, query), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}
