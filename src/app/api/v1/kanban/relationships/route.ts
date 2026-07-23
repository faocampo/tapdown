import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
const relationshipSchema = z.object({ sourceId: z.string().uuid(), targetId: z.string().uuid(), type: z.enum(["blocks", "depends_on", "duplicates", "relates_to"]) }).refine((input) => input.sourceId !== input.targetId, "An issue cannot relate to itself.");
export async function POST(request: NextRequest) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "A valid Idempotency-Key header is required.", 422, id); const actor = await resolveActor(); const input = relationshipSchema.parse(await request.json()); const key = scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.relationship.create", resourceId: input.sourceId, payload: input, responseStatus: 201 }); const data = await kanbanRuntime.createRelationship(input, actor, key); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
