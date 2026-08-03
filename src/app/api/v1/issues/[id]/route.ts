import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";

const updateSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().max(100_000).optional(),
  priority: z.enum(["urgent", "high", "medium", "low", "none"]).optional(),
  dueDate: z.iso.date().nullable().optional(),
  expectedVersion: z.number().int().positive(),
}).refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "At least one issue field is required." });

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id: issueId } = await context.params;
    const issue = await workRuntime.findIssue(actor, issueId);
    if (!issue) return apiError("NOT_FOUND", "The issue was not found.", 404, id);
    return NextResponse.json({ data: issue, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const rawKey = idempotencyKey(request.headers);
    if (!rawKey) return apiError("VALIDATION_FAILED", "A valid Idempotency-Key header is required.", 422, id);
    const actor = await resolveActor();
    const { id: issueId } = await context.params;
    const input = updateSchema.parse(await request.json());
    const command = { issueId, ...input };
    const result = await workRuntime.updateIssue(actor, issueId, input, input.expectedVersion, scopedIdempotencyKey(rawKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.update", resourceId: issueId, payload: command }));
    return NextResponse.json({ data: result, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
