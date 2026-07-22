import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { uiEvidenceSchema } from "@/modules/evidence/application/schemas";
import { createUIEvidence, listUIEvidence } from "@/modules/evidence/application/runtime";
export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); return NextResponse.json({ data: await listUIEvidence(actor, request.nextUrl.searchParams.get("issueId") ?? undefined), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const data = await createUIEvidence(actor, uiEvidenceSchema.parse(await request.json()), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
