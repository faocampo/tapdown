import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";
import { workspaceSearchQuerySchema } from "@/modules/work/application/schemas";

export function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const query = workspaceSearchQuerySchema.parse({
      query: request.nextUrl.searchParams.get("q") ?? "",
      pageSize: request.nextUrl.searchParams.get("page[size]") ?? undefined,
      after: request.nextUrl.searchParams.get("after") ?? undefined,
    });
    const page = await workRuntime.search(actor, query);
    return NextResponse.json({ data: page.records, meta: { nextCursor: page.nextCursor }, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } });
  }, id);
}
