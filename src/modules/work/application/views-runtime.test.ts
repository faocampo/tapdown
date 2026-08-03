import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createView, queryIssueViewScope } from "./views-runtime";

const owner = { userId: "u1", workspaceId: "workspace-curve", role: "manager" as const, teamIds: ["team-web"] };
const teammate = { userId: "u2", workspaceId: "workspace-curve", role: "member" as const, teamIds: ["team-web"] };
const previousMode = process.env.KANBAN_PERSISTENCE_MODE;

const definition = {
  version: 1 as const,
  entity: "issue" as const,
  scope: { workspaceId: "workspace-curve", teamId: "team-web" },
  predicates: [{ field: "priority", operator: "in" as const, value: ["urgent", "high"] }],
  sort: [{ field: "title", direction: "asc" as const }],
  group: "status",
  layout: "list" as const,
  visibleFields: ["status", "priority"],
  density: "compact" as const,
};

describe("canonical saved-view scope", () => {
  beforeAll(() => { process.env.KANBAN_PERSISTENCE_MODE = "demo"; });
  afterAll(() => {
    if (previousMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
    else process.env.KANBAN_PERSISTENCE_MODE = previousMode;
  });

  it("returns stable ordered IDs, totals, and dataset identity", async () => {
    const view = await createView(owner, { name: "Web priority", entityType: "issue", definition, visibility: "team", teamId: "team-web" }, crypto.randomUUID());
    const first = await queryIssueViewScope(owner, view.id);
    const second = await queryIssueViewScope(owner, view.id);
    expect(first.issueIds).toEqual(["issue-6", "issue-1", "issue-12"]);
    expect(first.total).toBe(3);
    expect(second.issueIds).toEqual(first.issueIds);
    expect(second.filterHash).toBe(first.filterHash);
    expect(second.datasetVersion).toBe(first.datasetVersion);
  });

  it("enforces private, team, workspace, and tenant visibility before querying", async () => {
    const privateView = await createView(owner, { name: "Owner only", entityType: "issue", definition, visibility: "private", teamId: "team-web" }, crypto.randomUUID());
    await expect(queryIssueViewScope(teammate, privateView.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    const teamView = await createView(owner, { name: "Team scope", entityType: "issue", definition, visibility: "team", teamId: "team-web" }, crypto.randomUUID());
    await expect(queryIssueViewScope(teammate, teamView.id)).resolves.toMatchObject({ total: 3 });
    await expect(queryIssueViewScope({ ...teammate, workspaceId: "other-workspace" }, teamView.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(queryIssueViewScope({ ...teammate, teamIds: ["team-api"] }, teamView.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createView(teammate, { name: "Unauthorized team publication", entityType: "issue", definition, visibility: "team", teamId: "team-web" }, crypto.randomUUID())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createView(owner, { name: "Unauthorized workspace publication", entityType: "issue", definition, visibility: "workspace", teamId: "team-web" }, crypto.randomUUID())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
