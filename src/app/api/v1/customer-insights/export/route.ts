import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { exportCustomerInsightsCsv } from "@/modules/evidence/application/customer-insights-runtime";
import { customerInsightQueryFromSearchParams } from "@/modules/evidence/application/customer-schemas";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const query = customerInsightQueryFromSearchParams(request.nextUrl.searchParams);
    const result = await exportCustomerInsightsCsv(actor, query);
    return new NextResponse(`${result.content}\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${result.filename}"`,
        "cache-control": "private, no-store",
        "x-request-id": id,
        "x-customer-insight-total": String(result.total),
        "x-customer-insight-dataset-version": result.datasetVersion,
      },
    });
  }, id);
}
