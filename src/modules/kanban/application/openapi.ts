import { z } from "zod";
import { forecastSchema, kanbanPolicyInputSchema, transitionIssueSchema } from "./schemas";
import { agentRunCreateSchema, approvalDecisionSchema } from "@/modules/agent/application/schemas";
import { filterAstSchema } from "@/modules/work/application/filter";
import { demandCreateSchema, demandTriageSchema } from "@/modules/demand/application/schemas";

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
      "/api/v1/views": { get: { operationId: "listSavedViews", summary: "List authorized saved views" }, post: { operationId: "createSavedView", summary: "Create a versioned saved view" } },
      "/api/v1/views/{id}": { patch: { operationId: "updateSavedView", summary: "Update a saved view with optimistic concurrency" } },
      "/api/v1/issues/{id}/agent-runs": { get: { operationId: "listAgentRuns", summary: "List agent runs for an issue" }, post: { operationId: "createAgentRun", summary: "Queue an isolated agent run" } },
      "/api/v1/agent-runs/{id}": { get: { operationId: "getAgentRun", summary: "Read agent run status, events, approvals, and artifacts" }, patch: { operationId: "transitionAgentRun", summary: "Transition an agent run state" } },
      "/api/v1/agent-runs/{id}/approvals": { post: { operationId: "manageAgentApproval", summary: "Request or decide a scoped agent approval" } },
      "/api/v1/architecture/snapshots": { get: { operationId: "listArchitectureSnapshots", summary: "List versioned architecture snapshots" }, post: { operationId: "createArchitectureSnapshot", summary: "Create a deterministic architecture snapshot" } },
      "/api/v1/architecture/snapshots/{id}": { get: { operationId: "getArchitectureSnapshot", summary: "Read architecture components, relationships, and reviews" } },
      "/api/v1/architecture/models/availability": { post: { operationId: "runAvailabilityModel", summary: "Calculate deterministic availability from explicit assumptions" } },
      "/api/v1/architecture/execution-traces": { post: { operationId: "ingestExecutionTrace", summary: "Ingest trace spans and return deterministic thread findings" } },
      "/api/v1/architecture/snapshots/{id}/threat-findings": { get: { operationId: "generateThreatFindings", summary: "Generate reviewable STRIDE candidates from architecture evidence" } },
      "/api/v1/architecture/extract": { post: { operationId: "extractArchitectureSnapshot", summary: "Extract a deterministic graph from repository and deployment evidence" } },
      "/api/v1/architecture/snapshots/{id}/c4": { get: { operationId: "getC4View", summary: "Render an accessible C4 architecture view" } },
      "/api/v1/ui-evidence": { get: { operationId: "listUIEvidence", summary: "List redaction-aware UI evidence" }, post: { operationId: "createUIEvidence", summary: "Capture immutable UI evidence metadata" } },
      "/api/v1/reports": { get: { operationId: "listReportSnapshots", summary: "List authorized report snapshots" }, post: { operationId: "createReportSnapshot", summary: "Freeze source data for a stakeholder report" } },
      "/api/v1/reports/{id}": { patch: { operationId: "decideOrDeliverReport", summary: "Approve a report or queue idempotent delivery" } },
      "/api/v1/reports/{id}/preview": { get: { operationId: "previewReport", summary: "Render a deterministic, source-constrained report preview" } },
      "/api/v1/actions": { get: { operationId: "listActions", summary: "List actions available to the authenticated actor" }, post: { operationId: "executeAction", summary: "Execute an authorized, idempotent workspace action" } },
      "/api/v1/projects": { post: { operationId: "createProject", summary: "Create a project in an authorized team" } },
      "/api/v1/projects/{id}": { get: { operationId: "getProject", summary: "Read a project and its operating records" }, patch: { operationId: "updateProject", summary: "Update a project with optimistic concurrency" } },
      "/api/v1/projects/{id}/updates": { post: { operationId: "createProjectUpdate", summary: "Freeze a structured project update" } },
      "/api/v1/initiatives": { post: { operationId: "createInitiative", summary: "Create an initiative" } },
      "/api/v1/initiatives/{id}": { get: { operationId: "getInitiative", summary: "Read an initiative" }, patch: { operationId: "updateInitiative", summary: "Update an initiative with optimistic concurrency" } },
      "/api/v1/issues/{id}/architecture-links": { post: { operationId: "linkIssueArchitecture", summary: "Associate an issue with an architecture component" } },
      "/api/v1/ui-evidence/{id}/annotations": { post: { operationId: "annotateUIEvidence", summary: "Add a scoped UI evidence annotation" } },
      "/api/v1/ui-evidence/comparisons": { post: { operationId: "compareUIEvidence", summary: "Record a visual and accessibility comparison" } },
      "/api/v1/ui-evidence/{id}/issue-draft": { post: { operationId: "draftIssueFromUIEvidence", summary: "Draft or confirm an issue from approved UI evidence" } },
      "/api/v1/demand": { get: { operationId: "listDemand", summary: "List authorized demand inbox items" }, post: { operationId: "createDemand", summary: "Capture an append-only demand item" } },
      "/api/v1/demand/{id}": { get: { operationId: "getDemand", summary: "Read demand source and triage history" }, post: { operationId: "triageDemand", summary: "Record a governed demand triage decision" } },
      "/api/v1/customers": { get: { operationId: "listCustomers", summary: "List authorized customer records" }, post: { operationId: "createCustomer", summary: "Create a consent-scoped customer record" } },
      "/api/v1/customer-requests": { post: { operationId: "createCustomerRequest", summary: "Capture a customer request with source provenance" } },
      "/api/v1/customer-evidence": { get: { operationId: "listCustomerEvidence", summary: "List authorized customer evidence" }, post: { operationId: "createCustomerEvidence", summary: "Capture reviewable customer evidence" } },
      "/api/v1/bootstrap": { get: { operationId: "getWorkspaceBootstrap", summary: "Read the authorized workspace context and role capabilities" } },
    },
    components: { schemas: {
      TransitionIssueInput: z.toJSONSchema(transitionIssueSchema, { unrepresentable: "any" }),
      KanbanPolicyInput: z.toJSONSchema(kanbanPolicyInputSchema, { unrepresentable: "any" }),
      ForecastInput: z.toJSONSchema(forecastSchema, { unrepresentable: "any" }),
      SavedViewFilter: z.toJSONSchema(filterAstSchema, { unrepresentable: "any" }),
      AgentRunInput: z.toJSONSchema(agentRunCreateSchema, { unrepresentable: "any" }),
      AgentApprovalDecision: z.toJSONSchema(approvalDecisionSchema, { unrepresentable: "any" }),
      DemandCreateInput: z.toJSONSchema(demandCreateSchema, { unrepresentable: "any" }),
      DemandTriageInput: z.toJSONSchema(demandTriageSchema, { unrepresentable: "any" }),
      ApiError: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message", "requestId"], properties: { code: { type: "string" }, message: { type: "string" }, requestId: { type: "string" }, details: {} } } } },
    } },
  };
}
