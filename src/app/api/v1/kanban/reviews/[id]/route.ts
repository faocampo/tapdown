import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { reviewStartSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) { const requestIdentifier = requestId(request.headers); return withApiErrorBoundary(async () => {
  const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, requestIdentifier);
  const actor = await resolveActor(); const { id } = await context.params; const body = reviewStartSchema.parse(await request.json());
  const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.review.started", resourceId: id, payload: { id, ...body } });
  const data = await kanbanRuntime.startReview(id, body.teamId, actor, requestIdentifier, key);
  return NextResponse.json({ data, requestId: requestIdentifier }, { headers: { "x-request-id": requestIdentifier } });
}, requestIdentifier); }
