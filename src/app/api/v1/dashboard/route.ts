import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { initiatives, projects, seedIssues } from "@/modules/work/infrastructure/seed";

export function GET(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    await resolveActor();
    const completed = seedIssues.filter((issue) => issue.stateId === "dev-done").length;
    const openByState = seedIssues.reduce<Record<string, number>>((groups, issue) => ({ ...groups, [issue.stateId]: (groups[issue.stateId] ?? 0) + 1 }), {});
    return NextResponse.json({ data: { openByState, blockedCount: seedIssues.filter((issue) => issue.stateId === "dev-blocked").length, completedCount: completed, projects: projects.map(({ id, name, progress, health }) => ({ id, name, progress, health })), initiatives: initiatives.map(({ id: entityId, name, progress }) => ({ id: entityId, name, progress })) }, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
