import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { getReportPdf, getReportPreview } from "@/modules/reports/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const params = await context.params;
    if (request.nextUrl.searchParams.get("format") === "pdf") {
      const preview = await getReportPdf(actor, params.id);
      return new NextResponse(preview.data as unknown as BodyInit, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="curve-report-${params.id}.pdf"`, "x-report-checksum": preview.checksum, "x-request-id": id } });
    }
    const preview = await getReportPreview(actor, params.id);
    return new NextResponse(preview.html, { headers: { "content-type": "text/html; charset=utf-8", "x-report-checksum": preview.checksum, "x-request-id": id } });
  }, id);
}
