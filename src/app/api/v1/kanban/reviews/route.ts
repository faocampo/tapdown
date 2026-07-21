import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { reviewSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); return NextResponse.json({ data: await kanbanRuntime.listReviews(actor), requestId: id }, { headers: { "x-request-id": id } }); }, id); }
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const input = reviewSchema.parse(await request.json()); const data = await kanbanRuntime.createReview(input, actor); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
