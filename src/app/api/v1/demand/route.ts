import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { createDemand, listDemand } from "@/modules/demand/application/runtime";
import { demandCreateSchema } from "@/modules/demand/application/schemas";
export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const data = await listDemand(actor, request.nextUrl.searchParams.get("teamId") ?? undefined, request.nextUrl.searchParams.get("status") ?? undefined); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const data = await createDemand(actor, demandCreateSchema.parse(await request.json()), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
