import { describe, expect, it } from "vitest";
import { filterAstSchema, parseFilterAst, serializeFilterAst } from "./filter";

describe("filter AST", () => {
  it("round-trips deterministic URL state", () => {
    const ast = filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "stateId", operator: "eq", value: "s" }], sort: [{ field: "createdAt", direction: "desc" }], layout: "board", density: "compact" });
    expect(parseFilterAst(serializeFilterAst(ast))).toEqual(ast);
  });
  it("rejects unknown versions", () => { expect(() => filterAstSchema.parse({ version: 2, entity: "issue", scope: { workspaceId: "w" } })).toThrow(); });
});
