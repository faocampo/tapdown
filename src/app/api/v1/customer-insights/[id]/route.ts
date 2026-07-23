import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { reviewCustomerTheme } from "@/modules/evidence/application/customer-insights-runtime";
import { opportunityReviewSchema } from "@/modules/evidence/application/customer-schemas";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const { id: opportunityId } = await context.params;
    const input = opportunityReviewSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "customer.theme.review",
      resourceId: opportunityId,
      payload: input,
    });
    const data = await reviewCustomerTheme(actor, opportunityId, input, id, key);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
