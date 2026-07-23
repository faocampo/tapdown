import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { agentRunCreateSchema } from "@/modules/agent/application/schemas";
import { createAgentRun, listAgentRuns } from "@/modules/agent/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; const data = await listAgentRuns(actor, params.id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id);
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const input = agentRunCreateSchema.parse({ ...(await request.json()), issueId: params.id }); const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "agent.run.create", resourceId: params.id, payload: input, responseStatus: 201 }); const data = await createAgentRun(actor, input, id, key); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id);
}
