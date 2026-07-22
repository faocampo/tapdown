import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { getDemand, triageDemand } from "@/modules/demand/application/runtime";
import { demandTriageSchema } from "@/modules/demand/application/schemas";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; return NextResponse.json({ data: await getDemand(actor, params.id), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { if (!idempotencyKey(request.headers)) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const data = await triageDemand(actor, params.id, demandTriageSchema.parse(await request.json()), id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id); }
