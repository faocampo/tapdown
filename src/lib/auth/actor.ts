import { createSupabaseServerClient } from "./server";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { getPrisma } from "@/lib/db";
import { getWebRuntimeEnvironment } from "@/lib/env";
import { setDbRequestContext } from "@/lib/db-context";
import { enforceActorRequestQuotas, enforceDemoActorRequestQuotas } from "@/lib/request-quota";

export async function resolveActor(): Promise<TransitionActor> {
  const environment = getWebRuntimeEnvironment();
  if (environment.CURVE_DEMO_MODE) {
    const { teams } = await import("@/modules/work/infrastructure/seed");
    const role = environment.CURVE_DEMO_ROLE!;
    const actor = {
      userId: environment.CURVE_DEMO_USER_ID!,
      workspaceId: environment.CURVE_DEMO_WORKSPACE_ID!,
      role,
      teamIds: teams.map((team) => team.id),
      teamRoles: Object.fromEntries(teams.map((team) => [team.id, role])),
    };
    enforceDemoActorRequestQuotas(actor);
    return actor;
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    const authenticationError = new Error("Authentication is required.") as Error & { code: string };
    authenticationError.code = "UNAUTHENTICATED";
    throw authenticationError;
  }
  return resolveActorFromAuthenticatedUser(data.user, environment);
}

export async function resolveActorFromAuthenticatedUser(
  user: { id: string; app_metadata: Record<string, unknown> },
  environment = getWebRuntimeEnvironment(),
): Promise<TransitionActor> {
  const metadata = user.app_metadata as { workspace_id?: string; workspace_role?: TransitionActor["role"]; team_ids?: string[]; team_roles?: Record<string, TransitionActor["role"]> };
  if (!metadata.workspace_id || !metadata.workspace_role) {
    const authorizationError = new Error("The authenticated user has no active workspace membership.") as Error & { code: string };
    authorizationError.code = "FORBIDDEN";
    throw authorizationError;
  }
  // Prisma runs through a least-privileged pooled role. Set the trusted
  // request claims before membership lookup so PostgreSQL RLS evaluates this
  // request as the authenticated Supabase actor on the same connection.
  setDbRequestContext({ userId: user.id, workspaceId: metadata.workspace_id });
  if (environment.KANBAN_PERSISTENCE_MODE === "postgres") {
    const prisma = getPrisma();
    const membership = await prisma.membership.findUnique({ where: { workspaceId_userId: { workspaceId: metadata.workspace_id, userId: user.id } } });
    if (!membership || membership.status !== "active") {
      const authorizationError = new Error("The authenticated user has no active workspace membership.") as Error & { code: string };
      authorizationError.code = "FORBIDDEN";
      throw authorizationError;
    }
    const teamMemberships = await prisma.teamMembership.findMany({ where: { userId: user.id, team: { workspaceId: metadata.workspace_id } }, select: { teamId: true, role: true } });
    const actor = { userId: user.id, workspaceId: metadata.workspace_id, role: membership.role, teamIds: teamMemberships.map((entry) => entry.teamId), teamRoles: Object.fromEntries(teamMemberships.map((entry) => [entry.teamId, entry.role])) };
    await enforceActorRequestQuotas(prisma, actor, {
      user: environment.CURVE_USER_REQUESTS_PER_MINUTE,
      workspace: environment.CURVE_WORKSPACE_REQUESTS_PER_MINUTE,
    });
    return actor;
  }
  return { userId: user.id, workspaceId: metadata.workspace_id, role: metadata.workspace_role, teamIds: metadata.team_ids ?? [], teamRoles: metadata.team_roles };
}
