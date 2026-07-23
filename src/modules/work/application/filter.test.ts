import { describe, expect, it } from "vitest";
import { compareFilterRecords, filterAstSchema, matchesFilter, parseFilterAst, serializeFilterAst } from "./filter";

describe("filter AST", () => {
  it("round-trips deterministic URL state", () => {
    const ast = filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "stateId", operator: "eq", value: "s" }], sort: [{ field: "createdAt", direction: "desc" }], layout: "board", density: "compact" });
    expect(parseFilterAst(serializeFilterAst(ast))).toEqual(ast);
  });
  it("rejects unknown versions", () => { expect(() => filterAstSchema.parse({ version: 2, entity: "issue", scope: { workspaceId: "w" } })).toThrow(); });
  it("applies the same predicate semantics to demo and server query consumers", () => {
    const ast = filterAstSchema.parse({ version: 1, entity: "project", scope: { workspaceId: "w" }, predicates: [{ field: "name", operator: "contains", value: "flow" }, { field: "state", operator: "in", value: ["active", "planned"] }] });
    expect(matchesFilter({ name: "Flow analytics", state: "active" }, ast)).toBe(true);
    expect(matchesFilter({ name: "Billing", state: "active" }, ast)).toBe(false);
  });
  it("uses the declared ordering and a stable ID tie-breaker", () => {
    const ast = filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, sort: [{ field: "title", direction: "asc" }] });
    const records = [{ id: "b", title: "Same" }, { id: "a", title: "Same" }, { id: "c", title: "After" }];
    expect(records.sort((left, right) => compareFilterRecords(left, right, ast)).map(({ id }) => id)).toEqual(["c", "a", "b"]);
  });
});
