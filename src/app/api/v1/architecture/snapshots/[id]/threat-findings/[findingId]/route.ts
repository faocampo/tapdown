import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { threatFindingReviewSchema } from "@/modules/architecture/application/schemas";
import { reviewThreatFinding } from "@/modules/architecture/application/runtime";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string; findingId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const params = await context.params;
    const input = threatFindingReviewSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "architecture.threat-finding.review", resourceId: params.findingId, payload: input });
    const data = await reviewThreatFinding(actor, params.id, params.findingId, input, id, key);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
