import type { FilterAst } from "@/modules/work/application/filter";

export type FlowFilter = { teamId?: string; projectId?: string; classOfService?: "standard" | "fixed_date" | "expedite" | "intangible"; stateIds: string[]; from?: Date; to?: Date };

/** Preserves saved-view semantics for the issue fields that have a flow equivalent. */
export function flowFilterFromAst(ast: FilterAst): FlowFilter {
  if (ast.entity !== "issue") throw Object.assign(new Error("Kanban flow accepts issue views only."), { code: "VALIDATION_FAILED" });
  const result: FlowFilter = { teamId: ast.scope.teamId, stateIds: [] };
  for (const predicate of ast.predicates) {
    if (!["eq", "in", "gte", "lte"].includes(predicate.operator)) throw Object.assign(new Error(`The ${predicate.operator} operator is not supported by Kanban flow.`), { code: "VALIDATION_FAILED" });
    const values = Array.isArray(predicate.value) ? predicate.value : [predicate.value];
    if (predicate.field === "stateId" && ["eq", "in"].includes(predicate.operator)) { result.stateIds.push(...values.map(String)); continue; }
    if (predicate.field === "projectId" && predicate.operator === "eq") { result.projectId = String(predicate.value); continue; }
    if (predicate.field === "classOfService" && predicate.operator === "eq" && ["standard", "fixed_date", "expedite", "intangible"].includes(String(predicate.value))) { result.classOfService = String(predicate.value) as FlowFilter["classOfService"]; continue; }
    if (predicate.field === "createdAt" && predicate.operator === "gte") { result.from = new Date(String(predicate.value)); continue; }
    if (predicate.field === "createdAt" && predicate.operator === "lte") { result.to = new Date(String(predicate.value)); continue; }
    if (predicate.field === "teamId" && predicate.operator === "eq") { result.teamId = String(predicate.value); continue; }
    throw Object.assign(new Error(`The ${predicate.field} predicate is not supported by Kanban flow.`), { code: "VALIDATION_FAILED" });
  }
  if (result.from && Number.isNaN(result.from.getTime()) || result.to && Number.isNaN(result.to.getTime())) throw Object.assign(new Error("Flow date filters must be valid dates."), { code: "VALIDATION_FAILED" });
  return { ...result, stateIds: [...new Set(result.stateIds)] };
}
