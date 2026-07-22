import { NextRequest, NextResponse } from "next/server";
import { apiError, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { updateView } from "@/modules/work/application/views-runtime";
import { filterAstSchema } from "@/modules/work/application/filter";
import { z } from "zod";

const patchSchema = z.object({ version: z.number().int().positive(), name: z.string().trim().min(1).max(120).optional(), definition: z.unknown().optional(), visibility: z.enum(["private", "team", "workspace"]).optional(), teamId: z.string().min(1).nullable().optional(), context: z.string().max(120).nullable().optional(), isFavorite: z.boolean().optional() });

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const key = request.headers.get("idempotency-key"); if (!key || !/^[a-zA-Z0-9_.:-]{1,256}$/.test(key)) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id); const actor = await resolveActor(); const params = await context.params; const parsed = patchSchema.parse(await request.json()); const body = { ...parsed, definition: parsed.definition ? filterAstSchema.parse(parsed.definition) : undefined }; const data = await updateView(actor, params.id, body.version, body, id); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } }); }, id);
}
