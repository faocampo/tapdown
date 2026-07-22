import { describe, expect, it } from "vitest";
import { filterAstSchema } from "./filter";
import { compileIssueFilter } from "./query-compiler";
describe("canonical issue query compiler", () => {
  it("adds tenant/team scope to every compiled filter", () => { const where = compileIssueFilter({ userId: "u", workspaceId: "w", role: "member", teamIds: ["t"] }, filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "priority", operator: "eq", value: "high" }] })); expect(where).toMatchObject({ AND: expect.arrayContaining([expect.objectContaining({ workspaceId: "w" })]) }); });
  it("rejects unsupported fields", () => { expect(() => compileIssueFilter({ userId: "u", workspaceId: "w", role: "admin", teamIds: [] }, filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "secretField", operator: "eq", value: "x" }] }))).toThrow(); });
});
