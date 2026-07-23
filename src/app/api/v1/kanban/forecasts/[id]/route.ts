import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id: jobId } = await context.params;
    const data = await kanbanRuntime.getForecastJob(jobId, actor);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id, "retry-after": data.status === "pending" || data.status === "processing" ? "2" : "0" } });
  }, id);
}
