import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { seedIssues } from "@/modules/work/infrastructure/seed";

const inputSchema = z.object({ workspaceId: z.string().uuid(), entityType: z.enum(["issue", "project"]), entityId: z.string().min(1), instruction: z.string().min(1).max(4_000) });

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    const actor = await resolveActor();
    const input = inputSchema.parse(await request.json());
    if (input.workspaceId !== actor.workspaceId) { const error = new Error("You do not have access to this workspace.") as Error & { code: string }; error.code = "FORBIDDEN"; throw error; }
    const issue = seedIssues.find((candidate) => candidate.id === input.entityId || candidate.identifier === input.entityId);
    const data = { summary: issue ? `${issue.identifier} is currently ${issue.stateId.replace("dev-", "")} with ${issue.priority} priority.` : "The selected work is ready for a grounded summary.", risks: issue?.blockedReason ? [issue.blockedReason] : [], nextActions: ["Confirm the owner and next workflow transition.", "Review linked delivery signals before changing state."], proposedChanges: [], grounding: issue ? [{ type: "issue", id: issue.identifier }] : [], requiresConfirmation: true, mutationApplied: false };
    return NextResponse.json({ data, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
