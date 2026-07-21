import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) { const requestIdentifier = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const { id } = await context.params; const body = await request.json() as { teamId?: string }; const data = await kanbanRuntime.startReview(id, body.teamId ?? "team-web", actor); return NextResponse.json({ data, requestId: requestIdentifier }, { headers: { "x-request-id": requestIdentifier } }); }, requestIdentifier); }
