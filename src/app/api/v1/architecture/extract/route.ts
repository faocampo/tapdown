import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { createArchitectureSnapshot } from "@/modules/architecture/application/runtime";
import { extractArchitectureSnapshot } from "@/modules/architecture/infrastructure/extractors";
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const input = await request.json() as { revision: string; prismaSchema?: string; openApi?: Record<string, unknown>; kubernetes?: string }; const data = await createArchitectureSnapshot(actor, extractArchitectureSnapshot(input), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
