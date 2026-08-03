import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { listReportDeliveries } from "@/modules/reports/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const params = await context.params;
    const data = await listReportDeliveries(actor, params.id);
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
