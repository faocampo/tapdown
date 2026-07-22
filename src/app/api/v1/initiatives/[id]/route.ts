import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";
import { initiativePatchSchema } from "@/modules/work/application/schemas";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; return NextResponse.json({ data: await workRuntime.getInitiative(actor, params.id), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { if (!idempotencyKey(request.headers)) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const body = initiativePatchSchema.parse(await request.json()); const data = await workRuntime.updateInitiative(actor, params.id, body.version, body, id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id); }
