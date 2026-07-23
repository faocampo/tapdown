import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanPolicyInputSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const { id: workflowId } = await context.params;
    const input = kanbanPolicyInputSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.policy.created", resourceId: workflowId, payload: input, responseStatus: 201 });
    const policy = await kanbanRuntime.createPolicy(workflowId, input, actor, id, key);
    return NextResponse.json({ data: policy, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
