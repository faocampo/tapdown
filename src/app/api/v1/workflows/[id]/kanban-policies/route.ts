import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanPolicyInputSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { id: workflowId } = await context.params;
    const policy = await kanbanRuntime.createPolicy(workflowId, kanbanPolicyInputSchema.parse(await request.json()), actor);
    return NextResponse.json({ data: policy, requestId: id }, { status: 201, headers: { "x-request-id": id } });
  }, id);
}
