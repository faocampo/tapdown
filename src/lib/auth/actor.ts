import { createSupabaseServerClient } from "./server";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { getPrisma } from "@/lib/db";
import { getRuntimeEnvironment } from "@/lib/env";

export async function resolveActor(): Promise<TransitionActor> {
  const environment = getRuntimeEnvironment();
  if (environment.CURVE_DEMO_MODE) {
    const { teams } = await import("@/modules/work/infrastructure/seed");
    return { userId: "u1", workspaceId: "workspace-curve", role: "admin", teamIds: teams.map((team) => team.id), teamRoles: Object.fromEntries(teams.map((team) => [team.id, "admin"])) };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    const authenticationError = new Error("Authentication is required.") as Error & { code: string };
    authenticationError.code = "UNAUTHENTICATED";
    throw authenticationError;
  }
  return resolveActorFromAuthenticatedUser(data.user);
}

export async function resolveActorFromAuthenticatedUser(user: { id: string; app_metadata: Record<string, unknown> }): Promise<TransitionActor> {
  const metadata = user.app_metadata as { workspace_id?: string; workspace_role?: TransitionActor["role"]; team_ids?: string[]; team_roles?: Record<string, TransitionActor["role"]> };
  if (!metadata.workspace_id || !metadata.workspace_role) {
    const authorizationError = new Error("The authenticated user has no active workspace membership.") as Error & { code: string };
    authorizationError.code = "FORBIDDEN";
    throw authorizationError;
  }
  if (process.env.KANBAN_PERSISTENCE_MODE === "postgres") {
    const prisma = getPrisma();
    const membership = await prisma.membership.findUnique({ where: { workspaceId_userId: { workspaceId: metadata.workspace_id, userId: user.id } } });
    if (!membership || membership.status !== "active") {
      const authorizationError = new Error("The authenticated user has no active workspace membership.") as Error & { code: string };
      authorizationError.code = "FORBIDDEN";
      throw authorizationError;
    }
    const teamMemberships = await prisma.teamMembership.findMany({ where: { userId: user.id, team: { workspaceId: metadata.workspace_id } }, select: { teamId: true, role: true } });
    return { userId: user.id, workspaceId: metadata.workspace_id, role: membership.role, teamIds: teamMemberships.map((entry) => entry.teamId), teamRoles: Object.fromEntries(teamMemberships.map((entry) => [entry.teamId, entry.role])) };
  }
  return { userId: user.id, workspaceId: metadata.workspace_id, role: metadata.workspace_role, teamIds: metadata.team_ids ?? [], teamRoles: metadata.team_roles };
}
