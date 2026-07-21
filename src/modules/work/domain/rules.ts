import type { Initiative, Issue, Project, SessionActor, Workflow } from "./types";

export class DomainError extends Error {
  constructor(
    public readonly code: "FORBIDDEN" | "INVALID_TRANSITION" | "CONFLICT" | "VALIDATION_FAILED",
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function assertTeamAccess(actor: SessionActor, teamId: string, mutation = false) {
  if (actor.role === "admin") return;
  if (!actor.teamIds.includes(teamId)) throw new DomainError("FORBIDDEN", "You do not have access to this team.");
  if (mutation && actor.role === "member" && actor.userId.length === 0) {
    throw new DomainError("FORBIDDEN", "An authenticated workspace member is required.");
  }
}

export function allowedTransitions(workflow: Workflow, fromStateId: string) {
  return workflow.transitions.filter((transition) => transition.from === fromStateId).map((transition) => transition.to);
}

export function assertTransition(workflow: Workflow, fromStateId: string, toStateId: string, actorRole: SessionActor["role"]) {
  const from = workflow.states.find((state) => state.id === fromStateId);
  const to = workflow.states.find((state) => state.id === toStateId);
  if (!from || !to) throw new DomainError("VALIDATION_FAILED", "Workflow state was not found.");
  if (from.id === to.id) return;
  if (from.category === "completed" && actorRole === "member") {
    throw new DomainError("FORBIDDEN", "Only a manager or administrator can reopen completed work.");
  }
  if (!allowedTransitions(workflow, fromStateId).includes(toStateId)) {
    throw new DomainError("INVALID_TRANSITION", `Move ${from.name} to an allowed next state.`, {
      allowedStateIds: allowedTransitions(workflow, fromStateId),
    });
  }
}

export function assertValidParent(issue: Issue, parent: Issue | undefined, allIssues: Issue[]) {
  if (!parent) return;
  if (parent.id === issue.id || parent.teamId !== issue.teamId) {
    throw new DomainError("VALIDATION_FAILED", "Parent work must belong to the same team and cannot reference itself.");
  }
  let cursor: Issue | undefined = parent;
  const visited = new Set([issue.id]);
  while (cursor) {
    if (visited.has(cursor.id)) throw new DomainError("VALIDATION_FAILED", "This parent relationship would create a cycle.");
    visited.add(cursor.id);
    cursor = allIssues.find((candidate) => candidate.id === cursor?.parentId);
  }
}

export function calculateProgress(issues: Issue[], completedStateIds: Set<string>) {
  const eligible = issues.filter((issue) => !issue.stateId.includes("cancelled"));
  if (!eligible.length) return 0;
  return Math.round((eligible.filter((issue) => completedStateIds.has(issue.stateId)).length / eligible.length) * 100);
}

export function calculateInitiativeProgress(initiative: Initiative, projects: Project[], issues: Issue[], completedStateIds: Set<string>) {
  const children = projects.filter((project) => initiative.projectIds.includes(project.id) && project.state !== "cancelled");
  if (!children.length) return 0;
  const weighted = children.map((project) => {
    const projectIssues = issues.filter((issue) => issue.projectId === project.id);
    const weight = project.progressMode === "manual" ? 1 : Math.max(projectIssues.length, 1);
    const progress = project.state === "completed" ? 100 : project.progressMode === "manual" ? project.progress : calculateProgress(projectIssues, completedStateIds);
    return { weight, progress };
  });
  const denominator = weighted.reduce((sum, child) => sum + child.weight, 0);
  return Math.round(weighted.reduce((sum, child) => sum + child.progress * child.weight, 0) / denominator);
}

export function extractIssueIdentifiers(text: string) {
  return [...new Set(text.toUpperCase().match(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/g) ?? [])];
}

export function stableImportKey(provider: string, externalId: string) {
  const normalizedProvider = provider.trim().toLowerCase();
  const normalizedId = externalId.trim();
  if (!normalizedProvider || !normalizedId) throw new DomainError("VALIDATION_FAILED", "Provider and source ID are required.");
  return `${normalizedProvider}:${normalizedId}`;
}
