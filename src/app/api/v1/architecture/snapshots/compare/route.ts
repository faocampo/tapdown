import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { compareArchitectureSnapshots } from "@/modules/architecture/application/runtime";
import { z } from "zod";

const querySchema = z.object({ from: z.string().uuid(), to: z.string().uuid() });

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const actor = await resolveActor(); const query = querySchema.parse({ from: request.nextUrl.searchParams.get("from"), to: request.nextUrl.searchParams.get("to") }); const data = await compareArchitectureSnapshots(actor, query.from, query.to); return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, max-age=30" } }); }, id);
}
