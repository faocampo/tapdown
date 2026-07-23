import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { approvalClassSchema, approvalDecisionSchema } from "@/modules/agent/application/schemas";
import { decideAgentApproval, requestAgentApproval } from "@/modules/agent/application/runtime";
import { z } from "zod";

const requestSchema = z.object({ class: approvalClassSchema, scope: z.record(z.string(), z.unknown()).default({}) });

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers); return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const input = await request.json() as Record<string, unknown>; if (typeof input.approvalId === "string") { const decision = approvalDecisionSchema.parse(input); const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "agent.approval.decide", resourceId: input.approvalId, payload: decision }); const data = await decideAgentApproval(actor, input.approvalId, decision.decision, decision.reason, id, key); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); } const approval = requestSchema.parse(input); const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "agent.approval.request", resourceId: params.id, payload: approval, responseStatus: 201 }); const data = await requestAgentApproval(actor, params.id, approval.class, approval.scope, id, key); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id);
}
