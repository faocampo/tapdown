import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";
export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const data = await workRuntime.bootstrap(actor, request.nextUrl.searchParams.get("workspace") ?? undefined); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } }); }, id); }
