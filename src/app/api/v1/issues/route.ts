import { NextRequest, NextResponse } from "next/server";
import { apiError, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { issueCreateSchema } from "@/modules/work/application/schemas";
import { seedIssues } from "@/modules/work/infrastructure/seed";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    await resolveActor();
    const size = Math.min(Math.max(Number(request.nextUrl.searchParams.get("page[size]") ?? 50), 1), 100);
    const query = request.nextUrl.searchParams.get("q")?.trim().toLowerCase();
    const records = query ? seedIssues.filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(query)) : seedIssues;
    return NextResponse.json({ data: records.slice(0, size), meta: { nextCursor: records.length > size ? records[size - 1].id : null }, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    await resolveActor();
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey) return apiError("VALIDATION_FAILED", "Idempotency-Key header is required.", 422, id);
    const input = issueCreateSchema.parse(await request.json());
    // The production repository allocates identifiers transactionally and persists activity/outbox rows atomically.
    return NextResponse.json({ data: { id: crypto.randomUUID(), identifier: "PENDING", ...input, version: 1 }, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
