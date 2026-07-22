import { NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { getReportPreview } from "@/modules/reports/application/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const preview = await getReportPreview(actor, (await context.params).id);
    return new NextResponse(preview.html, { headers: { "content-type": "text/html; charset=utf-8", "x-report-checksum": preview.checksum, "x-request-id": id } });
  }, id);
}
