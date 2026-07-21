import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { forecastSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const input = forecastSchema.parse(await request.json());
    const data = await kanbanRuntime.forecast(input, actor);
    return NextResponse.json({ data: { ...(data as Record<string, unknown>), filters: { teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService } }, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
