import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const requestIdentifier = requestId(request.headers); return withApiErrorBoundary(async () => {
  const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, requestIdentifier);
  const actor = await resolveActor(); const { id } = await context.params;
  const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.review.completed", resourceId: id, payload: { id } });
  return NextResponse.json({ data: await kanbanRuntime.completeReview(id, actor, requestIdentifier, key), requestId: requestIdentifier }, { headers: { "x-request-id": requestIdentifier } });
}, requestIdentifier); }
