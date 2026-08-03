import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id: workflowId } = await context.params;
    return NextResponse.json({ data: await kanbanRuntime.getPolicy(workflowId, actor), requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
