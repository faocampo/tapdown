import { z } from "zod";

const predicate = z.object({ field: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.]{0,63}$/), operator: z.enum(["eq", "neq", "in", "not_in", "contains", "gte", "lte", "is_empty"]), value: z.unknown().optional() });
export const filterAstSchema = z.object({
  version: z.literal(1),
  entity: z.enum(["issue", "project", "initiative", "team", "workflow"]),
  scope: z.object({ workspaceId: z.string().min(1), teamId: z.string().min(1).optional() }),
  predicates: z.array(predicate).max(30).default([]),
  sort: z.array(z.object({ field: z.string().min(1).max(64), direction: z.enum(["asc", "desc"]) })).max(5).default([]),
  group: z.string().max(64).optional(),
  layout: z.enum(["list", "board", "table"]).default("list"),
  visibleFields: z.array(z.string().max(64)).max(50).default([]),
  density: z.enum(["comfortable", "compact"]).default("comfortable"),
});
export type FilterAst = z.infer<typeof filterAstSchema>;

export function serializeFilterAst(ast: FilterAst) { return encodeURIComponent(JSON.stringify(filterAstSchema.parse(ast))); }
export function parseFilterAst(value: string) { return filterAstSchema.parse(JSON.parse(decodeURIComponent(value))); }

export function matchesFilter(record: Record<string, unknown>, ast: FilterAst) {
  if (ast.scope.teamId && String(record.teamId ?? "") !== ast.scope.teamId) return false;
  return ast.predicates.every((predicate) => {
    const value = record[predicate.field];
    const values = Array.isArray(predicate.value) ? predicate.value.map(String) : [String(predicate.value ?? "")];
    if (predicate.operator === "eq") return String(value ?? "") === String(predicate.value ?? "");
    if (predicate.operator === "neq") return String(value ?? "") !== String(predicate.value ?? "");
    if (predicate.operator === "in") return values.includes(String(value ?? ""));
    if (predicate.operator === "not_in") return !values.includes(String(value ?? ""));
    if (predicate.operator === "contains") return String(value ?? "").toLowerCase().includes(String(predicate.value ?? "").toLowerCase());
    if (predicate.operator === "is_empty") return value === null || value === undefined || value === "";
    if (predicate.operator === "gte") return String(value ?? "") >= String(predicate.value ?? "");
    if (predicate.operator === "lte") return String(value ?? "") <= String(predicate.value ?? "");
    return false;
  });
}

function comparable(value: unknown) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return String(value ?? "").toLowerCase();
}

export function compareFilterRecords(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  ast: FilterAst,
) {
  const sort = ast.sort.length ? ast.sort : [{ field: "updatedAt", direction: "desc" as const }];
  for (const rule of sort) {
    const leftValue = comparable(left[rule.field]);
    const rightValue = comparable(right[rule.field]);
    const comparison = leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
    if (comparison) return rule.direction === "asc" ? comparison : -comparison;
  }
  return String(left.id ?? "").localeCompare(String(right.id ?? ""));
}
