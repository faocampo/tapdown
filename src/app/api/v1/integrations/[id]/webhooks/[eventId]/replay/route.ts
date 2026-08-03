import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { replayWebhookEvent } from "@/modules/integrations/webhook-runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string; eventId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const data = await replayWebhookEvent(actor, params.id, params.eventId, id, scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "integration.webhook.replay", resourceId: params.eventId, payload: { integrationId: params.id, webhookEventId: params.eventId }, responseStatus: 202 })); return NextResponse.json({ data, requestId: id }, { status: 202, headers: { "x-request-id": id } }); }, id);
}
