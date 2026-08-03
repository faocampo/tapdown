import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import { z } from "zod";

const pullSchema = z.object({ expectedVersion: z.number().int().positive().optional() }).strict();

export async function POST(request: NextRequest, context: { params: Promise<{ teamId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor(); const { teamId } = await context.params;
    const body = pullSchema.parse(await request.json().catch(() => ({})));
    const commandKey = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.replenishment.pull", resourceId: teamId, payload: body });
    return NextResponse.json({ data: await kanbanRuntime.pullNext(teamId, actor, body.expectedVersion, id, commandKey), requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
