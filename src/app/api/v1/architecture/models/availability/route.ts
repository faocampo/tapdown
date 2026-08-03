import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { runAvailabilityModel } from "@/modules/architecture/application/runtime";
import { availabilityModelSchema } from "@/modules/architecture/application/schemas";
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const input = availabilityModelSchema.parse(await request.json()); const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "architecture.availability.model", resourceId: input.snapshotId, payload: input, responseStatus: 201 }); const data = await runAvailabilityModel(actor, input, id, key); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
