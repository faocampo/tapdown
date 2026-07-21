import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { cadenceSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); return NextResponse.json({ data: await kanbanRuntime.listCadences(actor), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const data = await kanbanRuntime.createCadence(cadenceSchema.parse(await request.json()), actor); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
export async function PATCH(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const body = await request.json() as { id: string } & Record<string, unknown>; const data = await kanbanRuntime.updateCadence(body.id, body, actor); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id); }
