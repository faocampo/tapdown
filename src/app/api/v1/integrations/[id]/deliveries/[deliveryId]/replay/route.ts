import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { replayIntegrationDelivery } from "@/modules/integrations/delivery-runtime";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; deliveryId: string }> },
) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const params = await context.params;
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "integration.delivery.replay",
      resourceId: params.deliveryId,
      payload: { integrationId: params.id, deliveryId: params.deliveryId },
      responseStatus: 202,
    });
    const data = await replayIntegrationDelivery(actor, params.id, params.deliveryId, id, key);
    return NextResponse.json({ data, requestId: id }, {
      status: 202,
      headers: { "x-request-id": id },
    });
  }, id);
}
