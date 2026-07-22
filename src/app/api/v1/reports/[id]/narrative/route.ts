import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { attachReportNarrative } from "@/modules/reports/application/runtime";
import { reportNarrativeSchema } from "@/modules/reports/application/narrative";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { if (!idempotencyKey(request.headers)) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const data = await attachReportNarrative(actor, params.id, reportNarrativeSchema.parse(await request.json()), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
