import { describe, expect, it } from "vitest";
import { filterAstSchema } from "@/modules/work/application/filter";
import { flowFilterFromAst } from "./flow-filter";
describe("flow filter translation", () => {
  it("translates supported issue-view predicates", () => expect(flowFilterFromAst(filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w", teamId: "t" }, predicates: [{ field: "stateId", operator: "in", value: ["ready", "doing"] }, { field: "classOfService", operator: "eq", value: "expedite" }]}))).toMatchObject({ teamId: "t", stateIds: ["ready", "doing"], classOfService: "expedite" }));
  it("rejects predicates without a flow equivalent", () => expect(() => flowFilterFromAst(filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "priority", operator: "eq", value: "high" }]}))).toThrow());
});
