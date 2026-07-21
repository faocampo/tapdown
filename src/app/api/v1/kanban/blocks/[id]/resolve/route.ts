import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const requestIdentifier = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const { id } = await context.params; const { resolution } = z.object({ resolution: z.string().trim().min(1) }).parse(await request.json()); return NextResponse.json({ data: await kanbanRuntime.resolveBlock(id, resolution, actor), requestId: requestIdentifier }, { headers: { "x-request-id": requestIdentifier } }); }, requestIdentifier); }
