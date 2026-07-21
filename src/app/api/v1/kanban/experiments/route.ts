import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { experimentSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); return NextResponse.json({ data: await kanbanRuntime.listExperiments(actor), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const input = experimentSchema.parse(await request.json()); const data = await kanbanRuntime.createExperiment(input, actor); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
export async function PATCH(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const body = await request.json() as { id: string } & Record<string, unknown>; const data = await kanbanRuntime.updateExperiment(body.id, body, actor); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id); }
