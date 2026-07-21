import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { kanbanPolicyInputSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string; policyId: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const { policyId } = await context.params;
    const policy = await kanbanRuntime.updatePolicy(policyId, kanbanPolicyInputSchema.partial().parse(await request.json()), actor);
    return NextResponse.json({ data: policy, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
