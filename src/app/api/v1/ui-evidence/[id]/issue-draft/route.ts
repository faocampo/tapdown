import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { createUIIssueDraft } from "@/modules/evidence/application/advanced-runtime";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const key = idempotencyKey(request.headers); if (!key) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const data = await createUIIssueDraft(actor, params.id, await request.json(), id, key); return NextResponse.json({ data, requestId: id }, { status: data.requiresConfirmation ? 200 : 201, headers: { "x-request-id": id } }); }, id); }
