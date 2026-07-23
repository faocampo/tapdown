import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { cadenceSchema, cadenceUpdateSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); return NextResponse.json({ data: await kanbanRuntime.listCadences(actor), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => {
  const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
  const actor = await resolveActor(); const input = cadenceSchema.parse(await request.json());
  const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.cadence.created", resourceId: input.teamId ?? input.workflowId ?? actor.workspaceId, payload: input, responseStatus: 201 });
  const data = await kanbanRuntime.createCadence(input, actor, id, key);
  return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } });
}, id); }
export async function PATCH(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => {
  const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
  const actor = await resolveActor(); const body = cadenceUpdateSchema.parse(await request.json());
  const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "kanban.cadence.updated", resourceId: body.id, payload: body });
  const data = await kanbanRuntime.updateCadence(body.id, body, actor, id, key);
  return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
}, id); }
