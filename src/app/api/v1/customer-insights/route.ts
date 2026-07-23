import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { queryCustomerInsights } from "@/modules/evidence/application/customer-insights-runtime";
import { customerInsightQueryFromSearchParams } from "@/modules/evidence/application/customer-schemas";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const query = customerInsightQueryFromSearchParams(request.nextUrl.searchParams);
    return NextResponse.json(
      { data: await queryCustomerInsights(actor, query), requestId: id },
      { headers: { "x-request-id": id, "cache-control": "private, no-store" } },
    );
  }, id);
}
