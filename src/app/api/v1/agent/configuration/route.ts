import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { createAgentConfiguration, listAgentConfiguration } from "@/modules/agent/application/runtime";
import { agentConfigurationMutationSchema } from "@/modules/agent/application/schemas";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const data = await listAgentConfiguration(actor);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const input = agentConfigurationMutationSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: `agent.configuration.${input.kind}.create`, resourceId: input.name, payload: input, responseStatus: 201 });
    const data = await createAgentConfiguration(actor, input, id, key);
    return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
