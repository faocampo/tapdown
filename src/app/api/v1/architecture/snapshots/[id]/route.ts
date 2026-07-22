import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { getArchitectureSnapshot } from "@/modules/architecture/application/runtime";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; return NextResponse.json({ data: await getArchitectureSnapshot(actor, params.id), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
