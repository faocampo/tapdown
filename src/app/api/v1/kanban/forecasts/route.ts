import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { forecastSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor(); const input = forecastSchema.parse(await request.json());
    const commandKey = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.forecast.request", resourceId: `${input.teamId}:${input.workflowId}`, payload: input, responseStatus: 202 });
    const requestResult = await kanbanRuntime.requestForecast(input, actor, id, commandKey);
    const data = requestResult.status === "completed" ? { ...(requestResult.result as unknown as Record<string, unknown>), status: "completed", operations: requestResult.operations, filters: { teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService } } : { status: "queued", jobId: requestResult.jobId, operations: requestResult.operations, filters: { teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService } };
    return NextResponse.json({ data, requestId: id }, { status: 202, headers: { "x-request-id": id, "retry-after": "2" } });
  }, id);
}
