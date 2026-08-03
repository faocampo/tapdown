import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { aggregateCustomerThemes } from "@/modules/evidence/application/customer-insights-runtime";
import { customerInsightAggregationSchema } from "@/modules/evidence/application/customer-schemas";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const input = customerInsightAggregationSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "customer.themes.aggregate",
      resourceId: input.projectId ?? input.viewId ?? actor.workspaceId,
      payload: input,
      responseStatus: 201,
    });
    const data = await aggregateCustomerThemes(actor, input, id, key);
    return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
