import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { reviewDecisionSchema } from "@/modules/kanban/application/schemas";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const params = await context.params;
    const input = reviewDecisionSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "kanban.review.decision.created",
      resourceId: params.id,
      payload: input,
      responseStatus: 201,
    });
    const data = await kanbanRuntime.createReviewDecision(params.id, input, actor, id, key);
    return NextResponse.json({ data, requestId: id }, {
      status: 201,
      headers: { "x-request-id": id },
    });
  }, id);
}
