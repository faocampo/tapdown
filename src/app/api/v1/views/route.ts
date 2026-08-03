import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { filterAstSchema } from "@/modules/work/application/filter";
import { createView, listViews } from "@/modules/work/application/views-runtime";
import { z } from "zod";

const createSchema = z.object({ name: z.string().trim().min(1).max(120), entityType: z.enum(["issue", "project", "initiative", "team", "workflow"]), definition: filterAstSchema, visibility: z.enum(["private", "team", "workspace"]).optional(), teamId: z.string().min(1).optional(), context: z.string().max(120).optional(), isFavorite: z.boolean().optional() });

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const actor = await resolveActor(); const entity = request.nextUrl.searchParams.get("entity") as "issue" | "project" | "initiative" | "team" | "workflow" | null; const teamId = request.nextUrl.searchParams.get("teamId") ?? undefined; const data = await listViews(actor, entity && ["issue", "project", "initiative", "team", "workflow"].includes(entity) ? entity : undefined, teamId); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id);
}

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const rawKey = idempotencyKey(request.headers); if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const input = createSchema.parse(await request.json()); const data = await createView(actor, input, id, scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "view.create", resourceId: input.teamId ?? actor.workspaceId, payload: input, responseStatus: 201 })); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id);
}
