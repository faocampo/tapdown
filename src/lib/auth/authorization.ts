import type { TransitionActor } from "@/modules/kanban/domain/types";
import type { WorkspaceRole } from "@/modules/work/domain/types";

export type AuthorizationAction =
  | "workspace.read"
  | "team.read"
  | "issue.read"
  | "issue.write"
  | "issue.transition"
  | "workflow.policy.manage"
  | "block.resolve"
  | "review.manage"
  | "experiment.manage"
  | "agent.run.start"
  | "report.deliver";

export interface AuthorizationResource {
  workspaceId: string;
  teamId?: string;
  ownerId?: string;
  recipientId?: string;
}

export class AuthorizationError extends Error {
  readonly code = "FORBIDDEN";
  readonly details: { action: AuthorizationAction; workspaceId: string; teamId?: string };

  constructor(action: AuthorizationAction, resource: AuthorizationResource) {
    super("You do not have permission to perform this action.");
    this.name = "AuthorizationError";
    this.details = { action, workspaceId: resource.workspaceId, teamId: resource.teamId };
  }
}

export function effectiveTeamRole(actor: TransitionActor, teamId: string): WorkspaceRole | null {
  if (actor.role === "admin") return "admin";
  if (!actor.teamIds.includes(teamId)) return null;
  return actor.teamRoles?.[teamId] ?? actor.role;
}

export function assertAuthorized(actor: TransitionActor, action: AuthorizationAction, resource: AuthorizationResource) {
  if (actor.workspaceId !== resource.workspaceId) throw new AuthorizationError(action, resource);
  if (actor.role === "admin") return;

  if (resource.teamId) {
    const role = effectiveTeamRole(actor, resource.teamId);
    if (!role) throw new AuthorizationError(action, resource);
    if (["workflow.policy.manage", "review.manage", "experiment.manage", "agent.run.start", "report.deliver"].includes(action) && role !== "manager") {
      throw new AuthorizationError(action, resource);
    }
    return;
  }

  if (["workspace.read", "team.read", "issue.read", "issue.write", "issue.transition"].includes(action)) return;
  if (resource.ownerId && resource.ownerId === actor.userId) return;
  if (resource.recipientId && resource.recipientId === actor.userId) return;
  throw new AuthorizationError(action, resource);
}

export function assertTeamAccess(actor: TransitionActor, workspaceId: string, teamId: string, action: AuthorizationAction = "team.read") {
  assertAuthorized(actor, action, { workspaceId, teamId });
}

export function assertManager(actor: TransitionActor, workspaceId: string, teamId?: string, action: AuthorizationAction = "workflow.policy.manage") {
  if (actor.workspaceId !== workspaceId) throw new AuthorizationError(action, { workspaceId, teamId });
  if (actor.role === "admin") return;
  if (!teamId || effectiveTeamRole(actor, teamId) !== "manager") throw new AuthorizationError(action, { workspaceId, teamId });
}
