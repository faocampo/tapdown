import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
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

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestIdentifier = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, requestIdentifier);
    const actor = await resolveActor();
    const { id } = await context.params;
    const commandKey = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "kanban.forecast.cancel",
      resourceId: id,
      payload: { id },
    });
    const data = await kanbanRuntime.cancelForecastJob(id, actor, requestIdentifier, commandKey);
    return NextResponse.json({ data, requestId: requestIdentifier }, { headers: { "x-request-id": requestIdentifier } });
  }, requestIdentifier);
}
