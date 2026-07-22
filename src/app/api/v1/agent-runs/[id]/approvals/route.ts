import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { approvalClassSchema, approvalDecisionSchema } from "@/modules/agent/application/schemas";
import { decideAgentApproval, requestAgentApproval } from "@/modules/agent/application/runtime";
import { z } from "zod";

const requestSchema = z.object({ class: approvalClassSchema, scope: z.record(z.string(), z.unknown()).default({}) });

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers); return withApiErrorBoundary(async () => { if (!idempotencyKey(request.headers)) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const input = await request.json() as Record<string, unknown>; if (typeof input.approvalId === "string") { const decision = approvalDecisionSchema.parse(input); const data = await decideAgentApproval(actor, input.approvalId, decision.decision, decision.reason, id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); } const data = await requestAgentApproval(actor, params.id, requestSchema.parse(input).class, requestSchema.parse(input).scope, id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id);
}
