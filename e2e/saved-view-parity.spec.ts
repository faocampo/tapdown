import { expect, test } from "@playwright/test";

test("uses one saved-view scope across list, board, dashboard, export, and report consumers", async ({ request }) => {
  const definition = {
    version: 1,
    entity: "issue",
    scope: { workspaceId: "workspace-curve", teamId: "team-web" },
    predicates: [{ field: "priority", operator: "in", value: ["urgent", "high"] }],
    sort: [{ field: "title", direction: "asc" }],
    group: "status",
    layout: "list",
    visibleFields: ["status", "priority"],
    density: "compact",
  };
  const createdResponse = await request.post("/api/v1/views", {
    headers: { "idempotency-key": crypto.randomUUID() },
    data: { name: "Cross-consumer parity", entityType: "issue", definition, visibility: "team", teamId: "team-web" },
  });
  expect(createdResponse.ok()).toBe(true);
  const created = await createdResponse.json() as { data: { id: string } };
  const viewId = created.data.id;

  const [scopeResponse, listResponse, boardResponse, dashboardResponse, exportResponse, reportResponse] = await Promise.all([
    request.get(`/api/v1/views/${viewId}/scope`),
    request.get(`/api/v1/issues?viewId=${viewId}&page%5Bsize%5D=100`),
    request.get(`/api/v1/teams/team-web/kanban-board?viewId=${viewId}`),
    request.get(`/api/v1/dashboard?viewId=${viewId}`),
    request.get(`/api/v1/views/${viewId}/export`),
    request.post("/api/v1/reports", {
      headers: { "idempotency-key": crypto.randomUUID() },
      data: { audience: "engineering_leadership", savedViewId: viewId },
    }),
  ]);
  for (const response of [scopeResponse, listResponse, boardResponse, dashboardResponse, exportResponse, reportResponse]) {
    if (!response.ok()) throw new Error(`${response.url()} returned ${response.status()}: ${await response.text()}`);
  }

  const scope = (await scopeResponse.json() as { data: { issueIds: string[]; total: number; datasetVersion: string } }).data;
  const list = await listResponse.json() as { data: Array<{ id: string }>; meta: { scope: typeof scope } };
  const board = await boardResponse.json() as { data: { scope: typeof scope; columns: Array<{ items: Array<{ id: string }> }> } };
  const dashboard = await dashboardResponse.json() as { data: { scope: typeof scope; issueIds: string[]; total: number } };
  const report = await reportResponse.json() as { data: { datasetVersion: string; sourceData: { savedView: { issueIds: string[]; total: number } } } };
  const csv = await exportResponse.text();
  const exportedIds = csv.trim().split("\n").slice(1).map((line) => line.split(",")[0]!.replaceAll("\"", ""));

  expect(scope.issueIds).toEqual(["issue-6", "issue-1", "issue-12"]);
  expect(list.data.map(({ id }) => id)).toEqual(scope.issueIds);
  expect(list.meta.scope.issueIds).toEqual(scope.issueIds);
  expect(board.data.columns.flatMap(({ items }) => items.map(({ id }) => id)).sort()).toEqual([...scope.issueIds].sort());
  expect(board.data.scope.issueIds).toEqual(scope.issueIds);
  expect(dashboard.data.issueIds).toEqual(scope.issueIds);
  expect(dashboard.data.scope.issueIds).toEqual(scope.issueIds);
  expect(exportedIds).toEqual(scope.issueIds);
  expect(exportResponse.headers()["x-view-scope-total"]).toBe(String(scope.total));
  expect(report.data.datasetVersion).toBe(scope.datasetVersion);
  expect(report.data.sourceData.savedView).toMatchObject({ issueIds: scope.issueIds, total: scope.total });
});
