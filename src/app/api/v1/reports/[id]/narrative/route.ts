import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { attachReportNarrative } from "@/modules/reports/application/runtime";
import { reportNarrativeSchema } from "@/modules/reports/application/narrative";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const input = reportNarrativeSchema.parse(await request.json()); const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "report.narrative.attach", resourceId: params.id, payload: input }); const data = await attachReportNarrative(actor, params.id, input, id, key); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
