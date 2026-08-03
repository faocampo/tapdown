import { describe, expect, it } from "vitest";
import { filterAstSchema } from "./filter";
import { compileInitiativeFilter, compileIssueFilter, compileIssueOrder, compileProjectFilter } from "./query-compiler";
describe("canonical issue query compiler", () => {
  it("adds tenant/team scope to every compiled filter", () => { const where = compileIssueFilter({ userId: "u", workspaceId: "w", role: "member", teamIds: ["t"] }, filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "priority", operator: "eq", value: "high" }] })); expect(where).toMatchObject({ AND: expect.arrayContaining([expect.objectContaining({ workspaceId: "w" })]) }); });
  it("rejects unsupported fields", () => { expect(() => compileIssueFilter({ userId: "u", workspaceId: "w", role: "admin", teamIds: [] }, filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "secretField", operator: "eq", value: "x" }] }))).toThrow(); });
  it("compiles deterministic saved-view ordering with an ID tie-breaker", () => {
    const ast = filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, sort: [{ field: "title", direction: "asc" }] });
    expect(compileIssueOrder(ast)).toEqual([{ title: "asc" }, { id: "asc" }]);
    expect(() => compileIssueOrder(filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, sort: [{ field: "secret", direction: "asc" }] }))).toThrow();
  });
  it("normalizes date-only fields before compiling persistent filters", () => {
    const actor = { userId: "u", workspaceId: "w", role: "admin" as const, teamIds: [] };
    const issue = compileIssueFilter(actor, filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId: "w" }, predicates: [{ field: "dueDate", operator: "lte", value: "2026-08-15" }] }));
    const project = compileProjectFilter(actor, filterAstSchema.parse({ version: 1, entity: "project", scope: { workspaceId: "w" }, predicates: [{ field: "targetDate", operator: "eq", value: "2026-09-01" }] }));
    const initiative = compileInitiativeFilter(actor, filterAstSchema.parse({ version: 1, entity: "initiative", scope: { workspaceId: "w" }, predicates: [{ field: "startDate", operator: "gte", value: "2026-07-01" }] }));

    expect(issue).toMatchObject({ AND: expect.arrayContaining([{ dueDate: { lte: new Date("2026-08-15T00:00:00.000Z") } }]) });
    expect(project).toMatchObject({ AND: expect.arrayContaining([{ targetDate: new Date("2026-09-01T00:00:00.000Z") }]) });
    expect(initiative).toMatchObject({ AND: expect.arrayContaining([{ startDate: { gte: new Date("2026-07-01T00:00:00.000Z") } }]) });
  });
  it("compiles project and initiative views with tenant and team scope", () => {
    const actor = { userId: "u", workspaceId: "w", role: "member" as const, teamIds: ["t"] };
    const project = compileProjectFilter(actor, filterAstSchema.parse({ version: 1, entity: "project", scope: { workspaceId: "w", teamId: "t" }, predicates: [{ field: "health", operator: "eq", value: "at_risk" }] }));
    const initiative = compileInitiativeFilter(actor, filterAstSchema.parse({ version: 1, entity: "initiative", scope: { workspaceId: "w", teamId: "t" }, predicates: [{ field: "state", operator: "eq", value: "active" }] }));
    expect(project).toMatchObject({ AND: expect.arrayContaining([expect.objectContaining({ workspaceId: "w", teamId: "t" })]) });
    expect(initiative).toEqual({
      AND: [
        {
          AND: [
            {
              workspaceId: "w",
              archivedAt: null,
              projects: { some: { workspaceId: "w", archivedAt: null, teamId: "t" } },
            },
            {
              projects: {
                some: {
                  workspaceId: "w",
                  archivedAt: null,
                  teamId: { in: ["t"] },
                },
              },
            },
          ],
        },
        { state: "active" },
      ],
    });
  });
});
