import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { forecastSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const input = forecastSchema.parse(await request.json());
    const requestResult = await kanbanRuntime.requestForecast(input, actor);
    const data = requestResult.status === "completed" ? { ...(requestResult.result as Record<string, unknown>), status: "completed", operations: requestResult.operations, filters: { teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService } } : { status: "queued", jobId: requestResult.jobId, operations: requestResult.operations, filters: { teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService } };
    return NextResponse.json({ data, requestId: id }, { status: requestResult.status === "queued" ? 202 : 200, headers: { "x-request-id": id, "retry-after": requestResult.status === "queued" ? "2" : "0" } });
  }, id);
}
