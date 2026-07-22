import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";

export function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
    return NextResponse.json({ data: await workRuntime.search(actor, query), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, max-age=15" } });
  }, id);
}
