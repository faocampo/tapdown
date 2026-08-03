import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { reviewVisualComparison } from "@/modules/evidence/application/advanced-runtime";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const params = await context.params;
    const input = await request.json();
    const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "ui.visual-comparison.review", resourceId: params.id, payload: input });
    const data = await reviewVisualComparison(actor, params.id, input, id, key);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
