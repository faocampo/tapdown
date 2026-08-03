import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { getC4View } from "@/modules/architecture/application/runtime";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; const level = (request.nextUrl.searchParams.get("level") ?? "container") as "system" | "container" | "component"; if (!["system", "container", "component"].includes(level)) throw Object.assign(new Error("Invalid C4 level."), { code: "VALIDATION_FAILED" }); const data = await getC4View(actor, params.id, level); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id); }
