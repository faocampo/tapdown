import { z } from "zod";
import { forecastSchema, kanbanPolicyInputSchema, transitionIssueSchema } from "./schemas";

export function curveOpenApiDocument(origin = "http://localhost:3000") {
  return {
    openapi: "3.1.0",
    info: { title: "Curve API", version: "1.0.0", description: "Server-authoritative work management and Kanban flow contracts." },
    servers: [{ url: origin }],
    paths: {
      "/api/v1/issues/{id}/transition": { post: { operationId: "transitionIssue", summary: "Transition an issue through its team workflow", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/TransitionIssueInput" } } } }, responses: { "200": { description: "Transition accepted with a fresh capacity snapshot" }, "409": { description: "FLOW_VERSION_CONFLICT" }, "422": { description: "WIP_LIMIT_EXCEEDED or policy validation error" } } } },
      "/api/v1/workflows/{id}/kanban-policy": { get: { operationId: "getWorkflowPolicy", summary: "Read the active Definition of Workflow", responses: { "200": { description: "Active policy or null" } } } },
      "/api/v1/workflows/{id}/kanban-policies": { post: { operationId: "createKanbanPolicy", summary: "Create an immutable policy draft version", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/KanbanPolicyInput" } } } }, responses: { "201": { description: "Policy draft created" } } } },
      "/api/v1/teams/{teamId}/kanban-board": { get: { operationId: "getKanbanBoard", summary: "Read board columns, capacity, SLE state, and transition targets", responses: { "200": { description: "Server-authoritative board" } } } },
      "/api/v1/teams/{teamId}/flow-metrics": { get: { operationId: "getFlowMetrics", summary: "Read WIP, throughput, age, cycle time, and data quality", responses: { "200": { description: "Flow metrics" } } } },
      "/api/v1/kanban/forecasts": { post: { operationId: "getFlowForecast", summary: "Run a deterministic throughput forecast", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ForecastInput" } } } }, responses: { "200": { description: "P50, P70, P85, and P95 outcomes" }, "422": { description: "INSUFFICIENT_FLOW_HISTORY" } } } },
    },
    components: { schemas: {
      TransitionIssueInput: z.toJSONSchema(transitionIssueSchema, { unrepresentable: "any" }),
      KanbanPolicyInput: z.toJSONSchema(kanbanPolicyInputSchema, { unrepresentable: "any" }),
      ForecastInput: z.toJSONSchema(forecastSchema, { unrepresentable: "any" }),
      ApiError: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message", "requestId"], properties: { code: { type: "string" }, message: { type: "string" }, requestId: { type: "string" }, details: {} } } } },
    } },
  };
}
