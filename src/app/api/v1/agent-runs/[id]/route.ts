import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { agentRunStateSchema } from "@/modules/agent/application/schemas";
import { getAgentRun, transitionAgentRun } from "@/modules/agent/application/runtime";
import { z } from "zod";

const patchSchema = z.object({ state: agentRunStateSchema, payload: z.record(z.string(), z.unknown()).default({}) });

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; const data = await getAgentRun(actor, params.id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id);
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers); return withApiErrorBoundary(async () => { if (!idempotencyKey(request.headers)) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const input = patchSchema.parse(await request.json()); const data = await transitionAgentRun(actor, params.id, input.state, input.payload, id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id);
}
