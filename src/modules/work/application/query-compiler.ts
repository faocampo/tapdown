import { Prisma } from "@/generated/prisma/client";
import { assertTeamAccess } from "@/lib/auth/authorization";
import { dateOnlyToDate } from "@/lib/utils";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import type { FilterAst } from "./filter";

type Where = Record<string, unknown>;
const fields: Record<FilterAst["entity"], Set<string>> = {
  issue: new Set(["teamId", "projectId", "stateId", "priority", "classOfService", "title", "dueDate", "createdAt", "updatedAt"]),
  project: new Set(["teamId", "initiativeId", "workflowId", "name", "state", "health", "startDate", "targetDate", "createdAt", "updatedAt"]),
  initiative: new Set(["state", "name", "startDate", "targetDate", "createdAt", "updatedAt"]),
  team: new Set(["key", "name", "workflowId"]),
  workflow: new Set(["name"]),
};
const dateOnlyFields = new Set(["dueDate", "startDate", "targetDate"]);

function normalizeScalarValue(field: string, value: unknown) {
  if (!dateOnlyFields.has(field)) return value;
  if (Array.isArray(value)) return value.map((entry) => dateOnlyToDate(String(entry)) ?? entry);
  return typeof value === "string" ? dateOnlyToDate(value) ?? value : value;
}

function scalar(entity: FilterAst["entity"], field: string, value: unknown, operator: string): Where {
  if (!fields[entity].has(field)) throw Object.assign(new Error(`Filter field is not allowed for ${entity}: ${field}`), { code: "VALIDATION_FAILED" });
  const normalizedValue = normalizeScalarValue(field, value);
  if (operator === "eq") return { [field]: normalizedValue };
  if (operator === "neq") return { NOT: { [field]: normalizedValue } };
  if (operator === "in") return { [field]: { in: Array.isArray(normalizedValue) ? normalizedValue : [normalizedValue] } };
  if (operator === "not_in") return { [field]: { notIn: Array.isArray(normalizedValue) ? normalizedValue : [normalizedValue] } };
  if (operator === "contains" && ["title", "name", "key"].includes(field)) return { [field]: { contains: String(value), mode: "insensitive" } };
  if (operator === "gte") return { [field]: { gte: normalizedValue } };
  if (operator === "lte") return { [field]: { lte: normalizedValue } };
  if (operator === "is_empty") return { [field]: null };
  throw Object.assign(new Error(`Filter operator is not allowed for ${entity}.${field}.`), { code: "VALIDATION_FAILED" });
}

function scope(actor: TransitionActor, ast: FilterAst, permission: "issue.read" | "team.read") {
  if (ast.scope.workspaceId !== actor.workspaceId) throw Object.assign(new Error("Filter scope does not match the authenticated workspace."), { code: "FORBIDDEN" });
  if (ast.scope.teamId) assertTeamAccess(actor, actor.workspaceId, ast.scope.teamId, permission);
}

function combine(base: Where, predicates: Where[]): Where { return predicates.length ? { AND: [base, ...predicates] } : base; }

export function compileIssueFilter(actor: TransitionActor, ast: FilterAst): Prisma.IssueWhereInput {
  if (ast.entity !== "issue") throw Object.assign(new Error("The selected view is not an issue view."), { code: "VALIDATION_FAILED" });
  scope(actor, ast, "issue.read");
  const base: Where = { workspaceId: actor.workspaceId, archivedAt: null, ...(actor.role === "admin" ? {} : { teamId: { in: actor.teamIds } }), ...(ast.scope.teamId ? { teamId: ast.scope.teamId } : {}) };
  return combine(base, ast.predicates.map((predicate) => scalar("issue", predicate.field, predicate.value, predicate.operator))) as Prisma.IssueWhereInput;
}

export function compileIssueOrder(ast: FilterAst): Prisma.IssueOrderByWithRelationInput[] {
  if (ast.entity !== "issue") throw Object.assign(new Error("The selected view is not an issue view."), { code: "VALIDATION_FAILED" });
  const sort = ast.sort.length ? ast.sort : [{ field: "updatedAt", direction: "desc" as const }];
  const order = sort.map(({ field, direction }) => {
    if (!fields.issue.has(field)) throw Object.assign(new Error(`Sort field is not allowed for issue: ${field}`), { code: "VALIDATION_FAILED" });
    return { [field]: direction } as Prisma.IssueOrderByWithRelationInput;
  });
  if (!sort.some(({ field }) => field === "id")) order.push({ id: "asc" });
  return order;
}

export function compileProjectFilter(actor: TransitionActor, ast: FilterAst): Prisma.ProjectWhereInput {
  if (ast.entity !== "project") throw Object.assign(new Error("The selected view is not a project view."), { code: "VALIDATION_FAILED" });
  scope(actor, ast, "team.read");
  const base: Where = { workspaceId: actor.workspaceId, archivedAt: null, ...(actor.role === "admin" ? {} : { teamId: { in: actor.teamIds } }), ...(ast.scope.teamId ? { teamId: ast.scope.teamId } : {}) };
  return combine(base, ast.predicates.map((predicate) => scalar("project", predicate.field, predicate.value, predicate.operator))) as Prisma.ProjectWhereInput;
}

export function compileInitiativeFilter(actor: TransitionActor, ast: FilterAst): Prisma.InitiativeWhereInput {
  if (ast.entity !== "initiative") throw Object.assign(new Error("The selected view is not an initiative view."), { code: "VALIDATION_FAILED" });
  scope(actor, ast, "team.read");
  const projectScope = (teamId: string | { in: string[] }): Where => ({
    workspaceId: actor.workspaceId,
    archivedAt: null,
    teamId,
  });
  const base: Where = {
    workspaceId: actor.workspaceId,
    archivedAt: null,
    ...(ast.scope.teamId ? { projects: { some: projectScope(ast.scope.teamId) } } : {}),
  };
  const visible = actor.role === "admin"
    ? base
    : { AND: [base, { projects: { some: projectScope({ in: actor.teamIds }) } }] };
  return combine(visible, ast.predicates.map((predicate) => scalar("initiative", predicate.field, predicate.value, predicate.operator))) as Prisma.InitiativeWhereInput;
}
