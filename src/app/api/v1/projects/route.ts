import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { workRuntime } from "@/modules/work/application/runtime";
import { projectCreateSchema } from "@/modules/work/application/schemas";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const actor = await resolveActor(); return NextResponse.json({ data: await workRuntime.listProjects(actor), requestId: id }, { headers: { "x-request-id": id, "cache-control": "private, no-store" } }); }, id);
}

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => { const actor = await resolveActor(); const data = await workRuntime.createProject(actor, projectCreateSchema.parse(await request.json()), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id);
}
