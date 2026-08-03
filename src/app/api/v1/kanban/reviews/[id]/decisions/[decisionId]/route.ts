import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { reviewDecisionUpdateSchema } from "@/modules/kanban/application/schemas";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; decisionId: string }> },
) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const params = await context.params;
    const input = reviewDecisionUpdateSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: input.completed ? "kanban.review.decision.completed" : "kanban.review.decision.reopened",
      resourceId: params.decisionId,
      payload: { reviewId: params.id, ...input },
    });
    const data = await kanbanRuntime.updateReviewDecision(params.id, params.decisionId, input.completed, actor, id, key);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
