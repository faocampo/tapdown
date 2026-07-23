import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { executeAction } from "@/modules/actions/registry";
import { claimActionUndo, completeActionUndo, releaseActionUndo } from "@/modules/actions/undo";
import { z } from "zod";

const undoInputSchema = z.object({ undoId: z.string().uuid() });

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const input = undoInputSchema.parse(await request.json());
    const undo = await claimActionUndo(input.undoId, actor);
    const scopedKey = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "action.undo", resourceId: input.undoId, payload: input });
    try {
      const context = { actor, resource: { workspaceId: actor.workspaceId, teamId: undo.resourceTeamId, id: undo.resourceId }, requestId: id, idempotencyKey: scopedKey, suppressUndo: true };
      const data = await executeAction(undo.compensationAction, undo.compensationInput, context);
      await completeActionUndo(input.undoId, actor);
      return NextResponse.json({ data, undone: true, requestId: id }, { headers: { "x-request-id": id } });
    } catch (error) {
      await releaseActionUndo(input.undoId, actor);
      throw error;
    }
  }, id);
}
