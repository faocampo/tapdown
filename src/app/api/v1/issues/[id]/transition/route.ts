import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { transitionIssueSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawIdempotencyKey = idempotencyKey(request.headers);
    if (!rawIdempotencyKey) return apiError("VALIDATION_FAILED", "A valid Idempotency-Key header is required.", 422, id);
    const actor = await resolveActor(); const { id: issueId } = await context.params;
    const input = transitionIssueSchema.parse(await request.json());
    const command = { issueId, ...input };
    const result = await kanbanRuntime.transition(command, actor, id, scopedIdempotencyKey(rawIdempotencyKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.transition", resourceId: issueId, payload: command }));
    return NextResponse.json({ data: result, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
