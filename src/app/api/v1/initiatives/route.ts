import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";
import { initiativeCreateSchema } from "@/modules/work/application/schemas";
import { parseFilterAst } from "@/modules/work/application/filter";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const actor = await resolveActor(); const rawFilter = request.nextUrl.searchParams.get("filter"); const filter = rawFilter ? parseFilterAst(rawFilter) : undefined; return NextResponse.json({ data: await workRuntime.listInitiatives(actor, filter), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } }); }, id);
}

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const input = initiativeCreateSchema.parse(await request.json()); const data = await workRuntime.createInitiative(actor, input, id, scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "initiative.create", resourceId: actor.workspaceId, payload: input, responseStatus: 201 })); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id);
}
