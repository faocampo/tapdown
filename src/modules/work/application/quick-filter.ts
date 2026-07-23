import type { Issue, WorkflowState } from "@/modules/work/domain/types";

export type QuickFilterKind = "assignee" | "blocked" | "overdue";

export interface QuickFilterParams {
  assignee?: string;
  blocked?: boolean;
  overdue?: boolean;
}

export const QUICK_FILTER_PARAM_KEYS = ["assignee", "blocked", "overdue"] as const;

export function dashboardQuickFilterUrl(workspaceSlug: string, kind: QuickFilterKind): string {
  const params = new URLSearchParams();
  if (kind === "assignee") params.set("assignee", "me");
  if (kind === "blocked") params.set("blocked", "1");
  if (kind === "overdue") params.set("overdue", "1");
  return `/w/${workspaceSlug}/issues?${params.toString()}`;
}

export function readQuickFilterParams(search: { get: (key: string) => string | null }): QuickFilterParams {
  return {
    assignee: search.get("assignee") ?? undefined,
    blocked: search.get("blocked") === "1",
    overdue: search.get("overdue") === "1",
  };
}

export function hasQuickFilter(params: QuickFilterParams): boolean {
  return Boolean(params.assignee || params.blocked || params.overdue);
}

export function issueMatchesQuickFilter(
  issue: Issue,
  states: WorkflowState[],
  params: QuickFilterParams,
  currentUserId: string,
  now: Date = new Date(),
): boolean {
  if (params.assignee) {
    const targetId = params.assignee === "me" ? currentUserId : params.assignee;
    if (!issue.assignees.some((person) => person.id === targetId)) return false;
  }
  if (params.blocked && !issue.blockedReason) return false;
  if (params.overdue) {
    if (!issue.dueDate || new Date(issue.dueDate) >= now) return false;
    const state = states.find((candidate) => candidate.id === issue.stateId);
    if (!state || state.category === "completed") return false;
  }
  return true;
}
