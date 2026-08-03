import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { cancelClickUpImportJob, getClickUpImportJob } from "@/modules/imports/application/clickup";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestIdentifier = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id } = await context.params;
    const data = await getClickUpImportJob(actor, id);
    return NextResponse.json(
      { data, requestId: requestIdentifier },
      { headers: { "x-request-id": requestIdentifier, "retry-after": data.status === "pending" || data.status === "processing" ? "2" : "0" } },
    );
  }, requestIdentifier);
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const requestIdentifier = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, requestIdentifier);
    const actor = await resolveActor();
    const { id } = await context.params;
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "import.clickup.cancel",
      resourceId: id,
      payload: { id },
    });
    const data = await cancelClickUpImportJob(actor, id, requestIdentifier, key);
    return NextResponse.json({ data, requestId: requestIdentifier }, { headers: { "x-request-id": requestIdentifier } });
  }, requestIdentifier);
}
