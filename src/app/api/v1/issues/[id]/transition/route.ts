import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { transitionIssueSchema } from "@/modules/kanban/application/schemas";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor(); const { id: issueId } = await context.params;
    const input = transitionIssueSchema.parse(await request.json());
    const result = await kanbanRuntime.transition({ issueId, ...input }, actor, id);
    return NextResponse.json({ data: result, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
