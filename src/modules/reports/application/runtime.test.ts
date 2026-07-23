import { afterEach, describe, expect, it } from "vitest";
import { createReportSnapshot } from "./runtime";
import { createView, queryIssueViewScope } from "@/modules/work/application/views-runtime";

describe("report snapshots", () => {
  const previousMode = process.env.KANBAN_PERSISTENCE_MODE;

  afterEach(() => {
    if (previousMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
    else process.env.KANBAN_PERSISTENCE_MODE = previousMode;
  });

  it("freezes the dataset identity before narrative generation", async () => {
    const result = await createReportSnapshot({ userId: "u", workspaceId: "w", role: "manager", teamIds: [] }, { audience: "engineering_leadership", datasetVersion: "metrics-v1", sourceData: { throughput: 5 } }, "r");
    expect(result.status).toBe("draft");
    expect("sourceHash" in result).toBe(true);
  });

  it("freezes a server-authoritative saved-view scope", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "demo";
    const actor = { userId: "u1", workspaceId: "workspace-curve", role: "manager" as const, teamIds: ["team-web"] };
    const view = await createView(actor, {
      name: "Report scope",
      entityType: "issue",
      visibility: "team",
      teamId: "team-web",
      definition: {
        version: 1,
        entity: "issue",
        scope: { workspaceId: actor.workspaceId, teamId: "team-web" },
        predicates: [{ field: "priority", operator: "eq", value: "high" }],
        sort: [{ field: "title", direction: "asc" }],
        layout: "list",
        visibleFields: [],
        density: "comfortable",
      },
    }, crypto.randomUUID());
    const scope = await queryIssueViewScope(actor, view.id);
    const report = await createReportSnapshot(actor, { audience: "engineering_leadership", savedViewId: view.id }, "request");
    expect(report.datasetVersion).toBe(scope.datasetVersion);
    expect(report.sourceData).toMatchObject({ savedView: { id: view.id, issueIds: scope.issueIds, total: scope.total } });
  });
});
