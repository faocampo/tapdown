import { z } from "zod";
import { flowMetricsResponseSchema, forecastSchema, kanbanBoardQuerySchema, kanbanPolicyInputSchema, notificationPreferenceSchema, transitionIssueSchema } from "./schemas";
import { agentConfigurationMutationSchema, agentRunCreateSchema, approvalDecisionSchema } from "@/modules/agent/application/schemas";
import { filterAstSchema } from "@/modules/work/application/filter";
import {
  initiativeCreateSchema,
  initiativeListQuerySchema,
  initiativePatchSchema,
  issueListQuerySchema,
  projectCreateSchema,
  projectListQuerySchema,
  projectPatchSchema,
  projectUpdateSchema,
  workspaceSearchQuerySchema,
} from "@/modules/work/application/schemas";
import {
  initiativeOperatingDetailSchema,
  initiativeRollupSchema,
  projectOperatingDetailSchema,
  projectRollupSchema,
  projectUpdateRecordSchema,
  projectUpdateSourceSnapshotSchema,
  projectUpdateStalenessSchema,
} from "@/modules/work/application/rollup-schemas";
import { demandCreateSchema, demandTriageSchema } from "@/modules/demand/application/schemas";
import {
  customerInsightAggregationSchema,
  customerInsightQuerySchema,
  customerRequestSchema,
  customerSchema,
  evidenceLinkInputSchema,
  evidenceReviewSchema,
  evidenceSchema,
  opportunityReviewSchema,
} from "@/modules/evidence/application/customer-schemas";
import {
  customerInsightResponseSchema,
  customerThemeAggregationResponseSchema,
  customerThemeReviewResponseSchema,
} from "@/modules/evidence/application/customer-insight-schemas";
import { threatFindingReviewSchema } from "@/modules/architecture/application/schemas";
import { uiEvidenceReviewSchema, visualComparisonReviewSchema } from "@/modules/evidence/application/advanced-schemas";
import { uiEvidenceSchema } from "@/modules/evidence/application/schemas";
import { clickUpManifestSchema } from "@/modules/imports/application/clickup";
import { savedViewScopeSchema } from "@/modules/work/application/view-schemas";
import { reportSnapshotSchema } from "@/modules/reports/application/schemas";

const idempotencyParameter = { $ref: "#/components/parameters/IdempotencyKey" };

export function curveOpenApiDocument(origin = "http://localhost:3000") {
  return {
    openapi: "3.1.0",
    info: { title: "Curve API", version: "1.0.0", description: "Server-authoritative work management and Kanban flow contracts." },
    servers: [{ url: origin }],
    paths: {
      "/api/v1/issues": { get: { operationId: "listIssues", summary: "List authorized issues with cursor pagination and canonical filters", parameters: [{ name: "q", in: "query", schema: { type: "string", maxLength: 200 } }, { name: "page[size]", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } }, { name: "after", in: "query", schema: { type: "string" } }, { name: "filter", in: "query", schema: { type: "string" } }, { name: "viewId", in: "query", schema: { type: "string", format: "uuid" }, description: "Resolve and apply one authorized saved-view scope." }] }, post: { operationId: "createIssue", summary: "Create an authorized issue" } },
      "/api/v1/dashboard": { get: { operationId: "getDashboard", summary: "Read the authorized workspace dashboard or a canonical saved-view scope", parameters: [{ name: "viewId", in: "query", schema: { type: "string", format: "uuid" } }] } },
      "/api/v1/issues/{id}": { get: { operationId: "getIssue", summary: "Read an authorized issue detail" }, patch: { operationId: "updateIssue", summary: "Update an authorized issue with optimistic concurrency" } },
      "/api/v1/issues/{id}/transition": { post: { operationId: "transitionIssue", summary: "Transition an issue through its team workflow", parameters: [idempotencyParameter, { name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/TransitionIssueInput" } } } }, responses: { "200": { description: "Transition accepted with a fresh capacity snapshot" }, "409": { description: "FLOW_VERSION_CONFLICT or IDEMPOTENCY_CONFLICT" }, "422": { description: "WIP_LIMIT_EXCEEDED or policy validation error" }, "429": { description: "A user, workspace, or source quota was exceeded" } } } },
      "/api/v1/workflows/{id}/kanban-policy": { get: { operationId: "getWorkflowPolicy", summary: "Read the active Definition of Workflow", responses: { "200": { description: "Active policy or null" } } } },
      "/api/v1/workflows/{id}/kanban-policies": { post: { operationId: "createKanbanPolicy", summary: "Create an immutable policy draft version", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/KanbanPolicyInput" } } } }, responses: { "201": { description: "Policy draft created" }, "409": { description: "IDEMPOTENCY_CONFLICT" } } } },
      "/api/v1/teams/{teamId}/kanban-board": { get: { operationId: "getKanbanBoard", summary: "Read bounded board lanes, canonical capacity, SLE state, and transition targets", parameters: [{ name: "stateId", in: "query", schema: { type: "string" }, description: "Repeat to request up to 20 workflow lanes." }, { name: "laneLimit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 100 } }, { name: "filter", in: "query", schema: { type: "string" }, description: "Serialized canonical issue saved-view filter; unsupported flow predicates are rejected." }, { name: "viewId", in: "query", schema: { type: "string", format: "uuid" }, description: "Authorized team-scoped saved view." }], responses: { "200": { description: "Server-authoritative board" } } } },
      "/api/v1/teams/{teamId}/flow-metrics": { get: { operationId: "getFlowMetrics", summary: "Read WIP, throughput, age, cycle time, data quality, and the deterministic metric dataset version", parameters: [{ name: "filter", in: "query", schema: { type: "string" }, description: "Serialized canonical issue saved-view filter." }], responses: { "200": { description: "Flow metrics", content: { "application/json": { schema: { $ref: "#/components/schemas/FlowMetricsResponse" } } } } } } },
      "/api/v1/kanban/forecasts": { post: { operationId: "requestFlowForecast", summary: "Queue a deterministic, checkpointed throughput forecast", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ForecastInput" } } } }, responses: { "202": { description: "Forecast accepted by the worker queue" }, "409": { description: "IDEMPOTENCY_CONFLICT" }, "422": { description: "INSUFFICIENT_FLOW_HISTORY" }, "429": { description: "The forecast exceeds its compute or caller quota" } } } },
      "/api/v1/kanban/forecasts/{id}": {
        get: { operationId: "getFlowForecastJob", summary: "Read a queued forecast job", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "200": { description: "Forecast job status, progress, checkpoint, and result" }, "404": { description: "Forecast job was not found" } } },
        delete: { operationId: "cancelFlowForecastJob", summary: "Request cooperative cancellation of a forecast job", parameters: [idempotencyParameter, { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "200": { description: "Cancellation state" }, "409": { description: "IDEMPOTENCY_CONFLICT" } } },
      },
      "/api/v1/imports/clickup/dry-run": { post: { operationId: "queueClickUpDryRun", summary: "Queue a bounded, resumable ClickUp manifest validation without importing data", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ClickUpManifest" } } } }, responses: { "202": { description: "Dry-run job accepted" }, "413": { description: "Manifest body exceeds the configured byte ceiling" }, "429": { description: "Caller quota exceeded" } } } },
      "/api/v1/imports/clickup/jobs/{id}": {
        get: { operationId: "getClickUpImportJob", summary: "Read ClickUp dry-run progress and bounded errors", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "200": { description: "Import dry-run job" }, "404": { description: "Job was not found" } } },
        delete: { operationId: "cancelClickUpImportJob", summary: "Request cooperative cancellation of a ClickUp dry-run job", parameters: [idempotencyParameter, { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }], responses: { "200": { description: "Cancellation state" }, "409": { description: "IDEMPOTENCY_CONFLICT" } } },
      },
      "/api/v1/kanban/notification-preferences": { get: { operationId: "listNotificationPreferences", summary: "List the authenticated user's scoped notification preferences" }, patch: { operationId: "setNotificationPreference", summary: "Upsert an idempotent user, team, or saved-view notification preference", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/NotificationPreferenceInput" } } } } } },
      "/api/v1/views": { get: { operationId: "listSavedViews", summary: "List authorized saved views" }, post: { operationId: "createSavedView", summary: "Create a versioned saved view" } },
      "/api/v1/views/{id}": { patch: { operationId: "updateSavedView", summary: "Update a saved view with optimistic concurrency" } },
      "/api/v1/views/{id}/scope": { get: { operationId: "getSavedViewScope", summary: "Resolve canonical authorized issue IDs, total, ordering, filter hash, and dataset version", responses: { "200": { description: "Canonical saved-view scope", content: { "application/json": { schema: { $ref: "#/components/schemas/SavedViewScope" } } } } } } },
      "/api/v1/views/{id}/export": { get: { operationId: "exportSavedViewScope", summary: "Export the canonical authorized saved-view scope as CSV", responses: { "200": { description: "CSV with the same ordered issue scope", content: { "text/csv": { schema: { type: "string" } } } } } } },
      "/api/v1/issues/{id}/agent-runs": { get: { operationId: "listAgentRuns", summary: "List agent runs for an issue" }, post: { operationId: "createAgentRun", summary: "Queue an isolated agent run" } },
      "/api/v1/agent/configuration": { get: { operationId: "getAgentConfiguration", summary: "Read safe governed agent configuration" }, post: { operationId: "createAgentConfiguration", summary: "Create a provider, environment, or execution-policy version", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/AgentConfigurationMutation" } } } }, responses: { "201": { description: "Configuration created" }, "409": { description: "Configuration name or idempotency conflict" } } } },
      "/api/v1/agent-runs/{id}": { get: { operationId: "getAgentRun", summary: "Read agent run status, events, approvals, and artifacts" }, patch: { operationId: "transitionAgentRun", summary: "Transition an agent run state" } },
      "/api/v1/agent-runs/{id}/approvals": { post: { operationId: "manageAgentApproval", summary: "Request or decide a scoped agent approval" } },
      "/api/v1/architecture/snapshots": { get: { operationId: "listArchitectureSnapshots", summary: "List versioned architecture snapshots" }, post: { operationId: "createArchitectureSnapshot", summary: "Create a deterministic architecture snapshot" } },
      "/api/v1/architecture/snapshots/{id}": { get: { operationId: "getArchitectureSnapshot", summary: "Read architecture components, relationships, and reviews" } },
      "/api/v1/architecture/snapshots/compare": { get: { operationId: "compareArchitectureSnapshots", summary: "Compare two authorized architecture snapshot revisions" } },
      "/api/v1/architecture/models/availability": { post: { operationId: "runAvailabilityModel", summary: "Calculate deterministic availability from explicit assumptions" } },
      "/api/v1/architecture/execution-traces": { get: { operationId: "listExecutionTraces", summary: "Read persisted execution threads, spans, and deterministic findings", parameters: [{ name: "correlationId", in: "query", schema: { type: "string" } }, { name: "traceId", in: "query", schema: { type: "string", format: "uuid" } }, { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } }] }, post: { operationId: "ingestExecutionTrace", summary: "Ingest trace spans and return deterministic thread findings" } },
      "/api/v1/architecture/snapshots/{id}/threat-findings": { get: { operationId: "listThreatFindings", summary: "List reviewable STRIDE candidates from architecture evidence" }, post: { operationId: "generateThreatFindings", summary: "Generate reviewable STRIDE candidates from architecture evidence" } },
      "/api/v1/architecture/snapshots/{id}/threat-findings/{findingId}": { patch: { operationId: "reviewThreatFinding", summary: "Review and persist a threat finding decision", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ThreatFindingReviewInput" } } } } } },
      "/api/v1/architecture/extract": { post: { operationId: "extractArchitectureSnapshot", summary: "Extract a deterministic graph from repository and deployment evidence" } },
      "/api/v1/architecture/snapshots/{id}/c4": { get: { operationId: "getC4View", summary: "Render an accessible C4 architecture view" } },
      "/api/v1/ui-evidence": { get: { operationId: "listUIEvidence", summary: "List redaction-aware UI evidence" }, post: { operationId: "createUIEvidence", summary: "Capture immutable UI evidence metadata", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/UIEvidenceInput" } } } } } },
      "/api/v1/ui-evidence/{id}": { patch: { operationId: "reviewUIEvidenceRedaction", summary: "Approve or reject UI evidence redaction before downstream use", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/UIEvidenceReviewInput" } } } } } },
      "/api/v1/reports": { get: { operationId: "listReportSnapshots", summary: "List authorized report snapshots" }, post: { operationId: "createReportSnapshot", summary: "Freeze source data or one canonical saved-view scope for a stakeholder report", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ReportSnapshotInput" } } } } } },
      "/api/v1/reports/{id}": { patch: { operationId: "decideOrDeliverReport", summary: "Approve a report or queue idempotent delivery" } },
      "/api/v1/reports/{id}/deliveries": { get: { operationId: "listReportDeliveries", summary: "List persisted report delivery attempts and provider status" } },
      "/api/v1/reports/{id}/deliveries/{deliveryId}/retry": { post: { operationId: "retryReportDelivery", summary: "Retry a failed or provider-blocked report delivery" } },
      "/api/v1/reports/{id}/preview": { get: { operationId: "previewReport", summary: "Render a deterministic, source-constrained HTML or PDF report preview", parameters: [{ name: "format", in: "query", schema: { type: "string", enum: ["html", "pdf"], default: "html" } }] } },
      "/api/v1/actions": { get: { operationId: "listActions", summary: "List actions available to the authenticated actor", parameters: [{ name: "teamId", in: "query", schema: { type: "string" } }, { name: "resourceId", in: "query", schema: { type: "string" } }] }, post: { operationId: "executeAction", summary: "Execute an authorized, idempotent workspace action" } },
      "/api/v1/actions/undo": { post: { operationId: "undoAction", summary: "Execute a single-use, optimistic-concurrency-protected compensation command" } },
      "/api/v1/projects": {
        get: { operationId: "listProjects", summary: "List authorized projects using bounded cursor pagination and the canonical filter query", parameters: [{ name: "page[size]", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } }, { name: "after", in: "query", schema: { type: "string", maxLength: 1024 } }, { name: "filter", in: "query", schema: { type: "string" } }] },
        post: { operationId: "createProject", summary: "Create a project in an authorized team", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ProjectCreateInput" } } } }, responses: { "201": { description: "Canonical persisted project" } } },
      },
      "/api/v1/projects/{id}": {
        get: {
          operationId: "getProject",
          summary: "Read a project, canonical rollup evidence, update history, and staleness",
          responses: {
            "200": {
              description: "Canonical project operating detail",
              content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/ProjectOperatingDetail" } } } } },
            },
          },
        },
        patch: { operationId: "updateProject", summary: "Update a project with optimistic concurrency", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ProjectPatchInput" } } } } },
      },
      "/api/v1/projects/{id}/updates": {
        post: {
          operationId: "createProjectUpdate",
          summary: "Freeze a structured project update from server-authoritative evidence",
          parameters: [idempotencyParameter],
          requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ProjectUpdateInput" } } } },
          responses: {
            "201": {
              description: "Structured update with immutable server-generated source snapshot",
              content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/ProjectUpdateRecord" } } } } },
            },
            "403": { description: "A team manager or workspace administrator is required" },
            "422": { description: "The input or owner scope is invalid" },
          },
        },
      },
      "/api/v1/initiatives": {
        get: { operationId: "listInitiatives", summary: "List team-visible initiatives using bounded cursor pagination and the canonical filter query", parameters: [{ name: "page[size]", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } }, { name: "after", in: "query", schema: { type: "string", maxLength: 1024 } }, { name: "filter", in: "query", schema: { type: "string" } }] },
        post: { operationId: "createInitiative", summary: "Create a workspace initiative", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/InitiativeCreateInput" } } } }, responses: { "201": { description: "Canonical persisted initiative" } } },
      },
      "/api/v1/initiatives/{id}": {
        get: {
          operationId: "getInitiative",
          summary: "Read a team-visible initiative with canonical project evidence",
          responses: {
            "200": {
              description: "Canonical initiative operating detail",
              content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/InitiativeOperatingDetail" } } } } },
            },
          },
        },
        patch: { operationId: "updateInitiative", summary: "Update an initiative with optimistic concurrency", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/InitiativePatchInput" } } } } },
      },
      "/api/v1/search": { get: { operationId: "searchWork", summary: "Search authorized persisted issues, projects, and initiatives with deterministic ranking and cursor pagination", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string", minLength: 1, maxLength: 200 } }, { name: "page[size]", in: "query", schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } }, { name: "after", in: "query", schema: { type: "string", maxLength: 1024 } }] } },
      "/api/v1/issues/{id}/architecture-links": { get: { operationId: "listIssueArchitectureLinks", summary: "List architecture components associated with an issue" }, post: { operationId: "linkIssueArchitecture", summary: "Associate an issue with an architecture component" } },
      "/api/v1/ui-evidence/{id}/annotations": { get: { operationId: "listUIEvidenceAnnotations", summary: "List authorized UI evidence annotations" }, post: { operationId: "annotateUIEvidence", summary: "Add a scoped UI evidence annotation" } },
      "/api/v1/ui-evidence/comparisons": { get: { operationId: "listUIComparisons", summary: "List authorized visual and accessibility comparisons", parameters: [{ name: "evidenceId", in: "query", schema: { type: "string", format: "uuid" } }] }, post: { operationId: "compareUIEvidence", summary: "Record a visual and accessibility comparison" } },
      "/api/v1/ui-evidence/comparisons/{id}": { patch: { operationId: "reviewUIComparison", summary: "Record manager acceptance or rejection of a visual comparison", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/UIComparisonReviewInput" } } } } } },
      "/api/v1/ui-evidence/{id}/issue-draft": { post: { operationId: "draftIssueFromUIEvidence", summary: "Draft or confirm an issue from approved UI evidence" } },
      "/api/v1/demand": { get: { operationId: "listDemand", summary: "List authorized demand inbox items" }, post: { operationId: "createDemand", summary: "Capture an append-only demand item" } },
      "/api/v1/demand/{id}": { get: { operationId: "getDemand", summary: "Read demand source and triage history" }, post: { operationId: "triageDemand", summary: "Record a governed demand triage decision" } },
      "/api/v1/customers": {
        get: { operationId: "listCustomers", summary: "List audited manager-scoped customer records" },
        post: { operationId: "createCustomer", summary: "Create a consent and retention-scoped customer record", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerInput" } } } } },
      },
      "/api/v1/customer-requests": {
        get: { operationId: "listCustomerRequests", summary: "List audited manager-scoped customer requests", parameters: [{ name: "customerId", in: "query", schema: { type: "string" } }] },
        post: { operationId: "createCustomerRequest", summary: "Capture a customer request with source, sensitivity, value, risk, and work links", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerRequestInput" } } } } },
      },
      "/api/v1/customer-evidence": {
        get: { operationId: "listCustomerEvidence", summary: "List audited manager-scoped evidence with retention redaction and typed links", parameters: [{ name: "customerId", in: "query", schema: { type: "string" } }] },
        post: { operationId: "createCustomerEvidence", summary: "Capture reviewable customer evidence with immutable provenance and typed links", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerEvidenceInput" } } } } },
      },
      "/api/v1/customer-evidence/{id}": {
        patch: { operationId: "reviewCustomerEvidence", summary: "Accept or reject a customer evidence record with a reason", parameters: [idempotencyParameter, { name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerEvidenceReviewInput" } } } } },
      },
      "/api/v1/customer-insights": {
        get: { operationId: "getCustomerInsights", summary: "Read privacy-filtered contextual evidence and accepted themes for one authorized target", parameters: [{ name: "projectId", in: "query", schema: { type: "string" } }, { name: "viewId", in: "query", schema: { type: "string" } }, { name: "issueId", in: "query", schema: { type: "string" } }, { name: "customerId", in: "query", schema: { type: "string" } }, { name: "theme", in: "query", schema: { type: "string", maxLength: 120 } }, { name: "segment", in: "query", schema: { type: "string", maxLength: 120 } }, { name: "includeInternal", in: "query", schema: { type: "boolean", default: false } }, { name: "pageSize", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 50 } }], responses: { "200": { description: "Privacy-safe contextual customer insight dataset", content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/CustomerInsightResponse" } } } } } }, "403": { description: "Manager or administrator access is required" } } },
      },
      "/api/v1/customer-insights/export": {
        get: { operationId: "exportCustomerInsights", summary: "Export the same contextual customer insight scope as a privacy-safe CSV", responses: { "200": { description: "CSV excluding internal, restricted, expired, and unaccepted quotes", content: { "text/csv": { schema: { type: "string" } } } } } },
      },
      "/api/v1/customer-insights/aggregate": {
        post: { operationId: "aggregateCustomerThemes", summary: "Create deterministic reviewable theme candidates from eligible evidence", parameters: [idempotencyParameter], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerInsightAggregationInput" } } } }, responses: { "201": { description: "Deterministic theme candidates and frozen provenance", content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/CustomerThemeAggregationResponse" } } } } } }, "422": { description: "No eligible evidence or invalid target scope" } } },
      },
      "/api/v1/customer-insights/{id}": {
        patch: { operationId: "reviewCustomerTheme", summary: "Accept or reject a generated customer theme with a human reason", parameters: [idempotencyParameter, { name: "id", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/CustomerThemeReviewInput" } } } }, responses: { "200": { description: "Reviewed theme", content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/CustomerThemeReviewResponse" } } } } } } } },
      },
      "/api/v1/bootstrap": { get: { operationId: "getWorkspaceBootstrap", summary: "Read the authorized workspace context and role capabilities" } },
      "/api/v1/integrations": { get: { operationId: "getIntegrationHealth", summary: "Read authorized integration and webhook health" } },
      "/api/v1/integrations/{id}/webhooks": { get: { operationId: "listIntegrationWebhooks", summary: "List authorized webhook receipts and processing status" } },
      "/api/v1/integrations/{id}/webhooks/{eventId}/replay": { post: { operationId: "replayIntegrationWebhook", summary: "Queue an audited manager-authorized webhook replay" } },
      "/api/webhooks/slack/actions": { post: { operationId: "handleSlackAction", summary: "Handle a signed Slack action through the canonical Curve action service" } },
    },
    components: {
      parameters: {
        IdempotencyKey: { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", minLength: 1, maxLength: 256, pattern: "^[a-zA-Z0-9_.:-]+$" }, description: "Client command key. The server binds its digest to the authenticated actor, workspace, action, resource, normalized payload, and response contract for 24 hours." },
      },
      schemas: {
      TransitionIssueInput: z.toJSONSchema(transitionIssueSchema, { unrepresentable: "any" }),
      KanbanPolicyInput: z.toJSONSchema(kanbanPolicyInputSchema, { unrepresentable: "any" }),
      KanbanBoardQuery: z.toJSONSchema(kanbanBoardQuerySchema, { unrepresentable: "any" }),
      ForecastInput: z.toJSONSchema(forecastSchema, { unrepresentable: "any" }),
      ClickUpManifest: z.toJSONSchema(clickUpManifestSchema, { unrepresentable: "any" }),
      FlowMetricsResponse: z.toJSONSchema(flowMetricsResponseSchema, { unrepresentable: "any" }),
      NotificationPreferenceInput: z.toJSONSchema(notificationPreferenceSchema, { unrepresentable: "any" }),
      SavedViewFilter: z.toJSONSchema(filterAstSchema, { unrepresentable: "any" }),
      SavedViewScope: z.toJSONSchema(savedViewScopeSchema, { unrepresentable: "any" }),
      ReportSnapshotInput: z.toJSONSchema(reportSnapshotSchema, { unrepresentable: "any" }),
      IssueListQuery: z.toJSONSchema(issueListQuerySchema, { unrepresentable: "any" }),
      ProjectListQuery: z.toJSONSchema(projectListQuerySchema, { unrepresentable: "any" }),
      InitiativeListQuery: z.toJSONSchema(initiativeListQuerySchema, { unrepresentable: "any" }),
      WorkspaceSearchQuery: z.toJSONSchema(workspaceSearchQuerySchema, { unrepresentable: "any" }),
      ProjectCreateInput: z.toJSONSchema(projectCreateSchema, { unrepresentable: "any" }),
      ProjectPatchInput: z.toJSONSchema(projectPatchSchema, { unrepresentable: "any" }),
      InitiativeCreateInput: z.toJSONSchema(initiativeCreateSchema, { unrepresentable: "any" }),
      InitiativePatchInput: z.toJSONSchema(initiativePatchSchema, { unrepresentable: "any" }),
      ProjectUpdateInput: z.toJSONSchema(projectUpdateSchema, { unrepresentable: "any" }),
      ProjectRollup: z.toJSONSchema(projectRollupSchema, { unrepresentable: "any" }),
      InitiativeRollup: z.toJSONSchema(initiativeRollupSchema, { unrepresentable: "any" }),
      ProjectUpdateSourceSnapshot: z.toJSONSchema(projectUpdateSourceSnapshotSchema, { unrepresentable: "any" }),
      ProjectUpdateStaleness: z.toJSONSchema(projectUpdateStalenessSchema, { unrepresentable: "any" }),
      ProjectUpdateRecord: z.toJSONSchema(projectUpdateRecordSchema, { unrepresentable: "any" }),
      ProjectOperatingDetail: z.toJSONSchema(projectOperatingDetailSchema, { unrepresentable: "any" }),
      InitiativeOperatingDetail: z.toJSONSchema(initiativeOperatingDetailSchema, { unrepresentable: "any" }),
      AgentRunInput: z.toJSONSchema(agentRunCreateSchema, { unrepresentable: "any" }),
      AgentConfigurationMutation: z.toJSONSchema(agentConfigurationMutationSchema, { unrepresentable: "any" }),
      AgentApprovalDecision: z.toJSONSchema(approvalDecisionSchema, { unrepresentable: "any" }),
      DemandCreateInput: z.toJSONSchema(demandCreateSchema, { unrepresentable: "any" }),
      DemandTriageInput: z.toJSONSchema(demandTriageSchema, { unrepresentable: "any" }),
      CustomerInput: z.toJSONSchema(customerSchema, { unrepresentable: "any" }),
      CustomerRequestInput: z.toJSONSchema(customerRequestSchema, { unrepresentable: "any" }),
      CustomerEvidenceInput: z.toJSONSchema(evidenceSchema, { unrepresentable: "any" }),
      CustomerEvidenceLinkInput: z.toJSONSchema(evidenceLinkInputSchema, { unrepresentable: "any" }),
      CustomerEvidenceReviewInput: z.toJSONSchema(evidenceReviewSchema, { unrepresentable: "any" }),
      CustomerInsightQuery: z.toJSONSchema(customerInsightQuerySchema, { unrepresentable: "any" }),
      CustomerInsightAggregationInput: z.toJSONSchema(customerInsightAggregationSchema, { unrepresentable: "any" }),
      CustomerInsightResponse: z.toJSONSchema(customerInsightResponseSchema, { unrepresentable: "any" }),
      CustomerThemeAggregationResponse: z.toJSONSchema(customerThemeAggregationResponseSchema, { unrepresentable: "any" }),
      CustomerThemeReviewInput: z.toJSONSchema(opportunityReviewSchema, { unrepresentable: "any" }),
      CustomerThemeReviewResponse: z.toJSONSchema(customerThemeReviewResponseSchema, { unrepresentable: "any" }),
      ThreatFindingReviewInput: z.toJSONSchema(threatFindingReviewSchema, { unrepresentable: "any" }),
      UIEvidenceReviewInput: z.toJSONSchema(uiEvidenceReviewSchema, { unrepresentable: "any" }),
      UIEvidenceInput: z.toJSONSchema(uiEvidenceSchema, { unrepresentable: "any" }),
      UIComparisonReviewInput: z.toJSONSchema(visualComparisonReviewSchema, { unrepresentable: "any" }),
      ApiError: { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message", "requestId"], properties: { code: { type: "string" }, message: { type: "string" }, requestId: { type: "string" }, details: {} } } } },
    } },
  };
}
