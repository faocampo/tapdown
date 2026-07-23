import { NextRequest, NextResponse } from "next/server";
import { apiError, idempotencyKey, requestId, scopedIdempotencyKey, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { issueCreateRequestSchema } from "@/modules/work/application/schemas";
import { issueListQuerySchema } from "@/modules/work/application/schemas";
import { workRuntime } from "@/modules/work/application/runtime";
import { parseFilterAst } from "@/modules/work/application/filter";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const input = issueListQuerySchema.parse({ query: request.nextUrl.searchParams.get("q") ?? undefined, pageSize: request.nextUrl.searchParams.get("page[size]") ?? undefined, after: request.nextUrl.searchParams.get("after") ?? undefined, filter: request.nextUrl.searchParams.get("filter") ?? undefined, viewId: request.nextUrl.searchParams.get("viewId") ?? undefined });
    const scope = input.viewId ? await queryIssueViewScope(actor, input.viewId) : null;
    const page = await workRuntime.listIssues(actor, { size: input.pageSize, query: input.query, cursor: input.after, filter: scope?.view.definition ?? (input.filter ? parseFilterAst(input.filter) : undefined) });
    return NextResponse.json({ data: page.records, meta: { nextCursor: page.nextCursor, ...(scope ? { scope } : {}) }, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const rawIdempotencyKey = idempotencyKey(request.headers);
    if (!rawIdempotencyKey) return apiError("VALIDATION_FAILED", "A valid Idempotency-Key header is required.", 422, id);
    const input = issueCreateRequestSchema.parse(await request.json());
    const scopedInput = { ...input, workspaceId: actor.workspaceId };
    const key = scopedIdempotencyKey(rawIdempotencyKey, { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.create", resourceId: actor.workspaceId, payload: scopedInput, responseStatus: 201 });
    const issue = await workRuntime.createIssue(actor, scopedInput, key, id);
    return NextResponse.json({ data: issue, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
