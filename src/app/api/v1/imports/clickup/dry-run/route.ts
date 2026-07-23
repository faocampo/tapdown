import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { clickUpManifestSchema, queueClickUpDryRun } from "@/modules/imports/application/clickup";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "Idempotency-Key is required.", 422, id);
    const actor = await resolveActor();
    const manifest = clickUpManifestSchema.parse(await request.json());
    const key = scopedIdempotencyKey(rawKey, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "import.clickup.dry-run",
      resourceId: actor.workspaceId,
      payload: manifest,
      responseStatus: 202,
    });
    const data = await queueClickUpDryRun(actor, manifest, id, key);
    return NextResponse.json({ data, requestId: id }, { status: 202, headers: { "x-request-id": id, "retry-after": "2" } });
  }, id);
}
