import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";

const commentSchema = z.object({ body: z.string().trim().min(1).max(100_000) });

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "A valid Idempotency-Key header is required.", 422, id);
    const actor = await resolveActor();
    const { id: issueId } = await context.params;
    const { body } = commentSchema.parse(await request.json());
    const commandKey = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.comment", resourceId: issueId, payload: { issueId, body }, responseStatus: 201 });
    const comment = await workRuntime.addComment(actor, issueId, body, commandKey);
    return NextResponse.json({ data: comment, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
