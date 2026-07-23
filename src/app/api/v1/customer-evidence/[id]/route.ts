import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { reviewEvidence } from "@/modules/evidence/application/customer-runtime";
import { evidenceReviewSchema } from "@/modules/evidence/application/customer-schemas";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const { id: evidenceId } = await context.params;
    const input = evidenceReviewSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "customer.evidence.review",
      resourceId: evidenceId,
      payload: input,
    });
    const data = await reviewEvidence(actor, evidenceId, input, id, key);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
