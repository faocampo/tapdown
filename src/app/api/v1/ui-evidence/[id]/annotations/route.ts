import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { createUIAnnotation } from "@/modules/evidence/application/advanced-runtime";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; const data = await createUIAnnotation(actor, params.id, await request.json(), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
