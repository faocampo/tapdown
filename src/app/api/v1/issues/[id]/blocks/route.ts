import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { idempotencyKey, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

const blockSchema = z.object({ category: z.string().trim().min(1), reason: z.string().trim().min(1), ownerId: z.string().uuid().optional(), expectedResolutionAt: z.string().datetime().optional(), escalationAt: z.string().datetime().optional(), blockingIssueId: z.string().uuid().optional(), externalUrl: z.string().url().optional() });
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; const data = await kanbanRuntime.listBlocks(params.id, actor); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } }); }, id); }
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { if (!idempotencyKey(request.headers)) return NextResponse.json({ error: { code: "VALIDATION_FAILED", message: "A valid Idempotency-Key header is required.", requestId: id } }, { status: 422, headers: { "x-request-id": id } }); const actor = await resolveActor(); const params = await context.params; const data = await kanbanRuntime.createBlock(params.id, blockSchema.parse(await request.json()), actor); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
