import { describe, expect, it } from "vitest";
import { curveOpenApiDocument } from "./openapi";

describe("Kanban OpenAPI contract", () => {
  it("publishes the Zod transition and forecast fields", () => {
    const document = curveOpenApiDocument();
    const transition = document.components.schemas.TransitionIssueInput as { properties?: Record<string, unknown>; required?: string[] };
    const forecast = document.components.schemas.ForecastInput as { properties?: Record<string, unknown> };
    expect(transition.required).toEqual(expect.arrayContaining(["toStateId", "expectedVersion"]));
    expect(transition.properties).toHaveProperty("override");
    expect(forecast.properties).toEqual(expect.objectContaining({ mode: expect.any(Object), simulations: expect.any(Object), seed: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/forecasts/{id}"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("FlowMetricsResponse");
    const flowMetrics = document.components.schemas.FlowMetricsResponse as { properties?: Record<string, unknown>; required?: string[] };
    expect(flowMetrics.properties).toEqual(expect.objectContaining({
      datasetVersion: expect.any(Object),
      generatedAt: expect.any(Object),
      sourceWatermark: expect.any(Object),
      exclusions: expect.any(Object),
    }));
    expect(flowMetrics.required).toEqual(expect.arrayContaining(["datasetVersion", "generatedAt", "sourceWatermark", "dataQuality", "exclusions"]));
    expect(document.components.schemas).toHaveProperty("KanbanBoardQuery");
    expect(document.paths["/api/v1/teams/{teamId}/flow-metrics"]).toMatchObject({ get: { parameters: expect.arrayContaining([expect.objectContaining({ name: "filter" })]) } });
    expect(document.paths["/api/v1/teams/{teamId}/kanban-board"]).toMatchObject({ get: { parameters: expect.arrayContaining([expect.objectContaining({ name: "filter" })]) } });
  });

  it("publishes canonical saved-view scope consumers and frozen reports", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/views/{id}/scope"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/views/{id}/export"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/dashboard"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("SavedViewScope");
    expect(document.components.schemas).toHaveProperty("ReportSnapshotInput");
    const issueList = document.paths["/api/v1/issues"].get as { parameters?: Array<{ name: string }> };
    const board = document.paths["/api/v1/teams/{teamId}/kanban-board"].get as { parameters?: Array<{ name: string }> };
    expect(issueList.parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: "viewId" })]));
    expect(board.parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: "viewId" })]));
  });

  it("publishes customer evidence query and mutation contracts", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/customer-requests"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
    expect(document.paths["/api/v1/customer-insights"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/customer-insights/export"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/customer-insights/aggregate"]).toEqual(expect.objectContaining({ post: expect.any(Object) }));
    expect(document.paths["/api/v1/customer-insights/{id}"]).toEqual(expect.objectContaining({ patch: expect.any(Object) }));
    expect(document.components.schemas).toEqual(expect.objectContaining({ CustomerInput: expect.any(Object), CustomerRequestInput: expect.any(Object), CustomerEvidenceInput: expect.any(Object) }));
    expect(document.components.schemas).toEqual(expect.objectContaining({
      CustomerInsightQuery: expect.any(Object),
      CustomerInsightResponse: expect.any(Object),
      CustomerThemeAggregationResponse: expect.any(Object),
      CustomerThemeReviewInput: expect.any(Object),
    }));
  });

  it("publishes the annotation read contract", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/ui-evidence/{id}/annotations"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
  });

  it("publishes governed agent configuration contracts", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/agent/configuration"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("AgentConfigurationMutation");
  });

  it("publishes contextual action query parameters", () => {
    const document = curveOpenApiDocument();
    const actionGet = document.paths["/api/v1/actions"].get as { parameters?: Array<{ name: string }> };
    expect(actionGet.parameters?.map((parameter) => parameter.name)).toEqual(expect.arrayContaining(["teamId", "resourceId"]));
    expect(document.paths["/api/v1/actions/undo"]).toEqual(expect.objectContaining({ post: expect.any(Object) }));
  });

  it("publishes architecture issue-link reads and writes", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/issues/{id}/architecture-links"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
  });

  it("publishes the threat-finding review contract", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/architecture/snapshots/{id}/threat-findings/{findingId}"]).toEqual(expect.objectContaining({ patch: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("ThreatFindingReviewInput");
  });

  it("publishes execution-thread reads and writes", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/architecture/execution-traces"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
  });

  it("publishes scoped notification preference contracts", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/kanban/notification-preferences"]).toEqual(expect.objectContaining({ get: expect.any(Object), patch: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("NotificationPreferenceInput");
    const preference = document.components.schemas.NotificationPreferenceInput as { properties?: { outcome?: { enum?: string[] } } };
    expect(preference.properties?.outcome?.enum).toContain("view_updates");
  });

  it("publishes review, replenishment, and integration delivery contracts", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/kanban/cadences"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object), patch: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/reviews"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/reviews/{id}"]).toEqual(expect.objectContaining({ patch: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/reviews/{id}/complete"]).toEqual(expect.objectContaining({ post: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/reviews/{id}/decisions"]).toEqual(expect.objectContaining({ post: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/reviews/{id}/decisions/{decisionId}"]).toEqual(expect.objectContaining({ patch: expect.any(Object) }));
    expect(document.paths["/api/v1/teams/{teamId}/replenishment/pull"]).toEqual(expect.objectContaining({ post: expect.any(Object) }));
    expect(document.paths["/api/v1/teams/{teamId}/replenishment/decisions"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/experiments"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object), patch: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/demand-capability"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/kanban/service-network"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/integrations/{id}/artifacts"]).toEqual(expect.objectContaining({ get: expect.any(Object) }));
    expect(document.paths["/api/v1/integrations/{id}/deliveries/{deliveryId}/replay"]).toEqual(expect.objectContaining({ post: expect.any(Object) }));
    expect(document.components.schemas).toEqual(expect.objectContaining({
      CadenceInput: expect.any(Object),
      CadenceUpdateInput: expect.any(Object),
      ReviewInput: expect.any(Object),
      ReviewStartInput: expect.any(Object),
      ReviewDecisionInput: expect.any(Object),
      ReviewDecisionUpdateInput: expect.any(Object),
      ReviewDecisionRecord: expect.any(Object),
      ReplenishmentDecisionRecord: expect.any(Object),
      ExperimentInput: expect.any(Object),
      ExperimentUpdateInput: expect.any(Object),
      IntegrationArtifact: expect.any(Object),
      IntegrationDeliveryReceipt: expect.any(Object),
      IntegrationDeliveryReplayResponse: expect.any(Object),
    }));
  });

  it("publishes the HTML and PDF report preview format", () => {
    const document = curveOpenApiDocument();
    const preview = document.paths["/api/v1/reports/{id}/preview"].get as { parameters?: Array<{ name: string }> };
    expect(preview.parameters?.map((parameter) => parameter.name)).toContain("format");
  });

  it("publishes UI evidence redaction review", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/ui-evidence/{id}"]).toEqual(expect.objectContaining({ patch: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("UIEvidenceReviewInput");
    expect(document.components.schemas).toHaveProperty("UIEvidenceInput");
    expect(document.paths["/api/v1/ui-evidence/comparisons"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
    expect(document.paths["/api/v1/ui-evidence/comparisons/{id}"]).toEqual(expect.objectContaining({ patch: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("UIComparisonReviewInput");
  });
});
