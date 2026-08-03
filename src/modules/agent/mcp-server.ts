import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { kanbanRuntime } from "@/modules/kanban/application/runtime";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { workRuntime } from "@/modules/work/application/runtime";
import { workspaceSearchQuerySchema } from "@/modules/work/application/schemas";
import { getDemand, listDemand } from "@/modules/demand/application/runtime";
import { type ActionContext } from "@/modules/actions/registry";
import { executeCanonicalAction } from "@/modules/actions/adapters";
import { assertAuthorized } from "@/lib/auth/authorization";
import { normalizedPayloadHash, scopedIdempotencyKey } from "@/lib/api";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";

const content = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
export const MCP_SCOPES = ["work:read", "work:write"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export class McpScopeError extends Error {
  readonly code = "FORBIDDEN" as const;
  constructor(scope: McpScope) { super(`MCP scope ${scope} is required for this tool.`); this.name = "McpScopeError"; }
}

export function assertMcpScope(scopes: readonly string[], required: McpScope) {
  if (!scopes.includes(required)) throw new McpScopeError(required);
}

export function assertMcpWorkspace(actor: TransitionActor, workspace: string) {
  const workspaceId = workspace === "curve" && actor.workspaceId === "workspace-curve" ? actor.workspaceId : workspace;
  assertAuthorized(actor, "workspace.read", { workspaceId });
}

export const searchWorkToolInputSchema = z.object({
  workspace: z.string().min(1),
  query: workspaceSearchQuerySchema.shape.query,
  limit: workspaceSearchQuerySchema.shape.pageSize,
  after: workspaceSearchQuerySchema.shape.after,
});

export function createCurveMcpServer(actor: TransitionActor, scopes: readonly string[] = ["work:read"]) {
  const server = new McpServer({ name: "curve", version: "1.0.0" });
  const assertWorkspace = (workspace: string) => assertMcpWorkspace(actor, workspace);

  server.registerTool("search_work", {
    title: "Search Curve work", description: "Search permitted workspace issues, projects, and initiatives. This tool is read-only.",
    inputSchema: searchWorkToolInputSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, query, limit, after }) => {
    assertWorkspace(workspace);
    const page = await workRuntime.search(actor, { query, pageSize: limit, after });
    return content({ results: page.records, nextCursor: page.nextCursor });
  });

  server.registerTool("get_issue", {
    title: "Get Curve issue", description: "Read a permitted issue by human identifier. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1), identifier: z.string().regex(/^[A-Z][A-Z0-9]{1,9}-\d+$/) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, identifier }) => { assertWorkspace(workspace); return content(await workRuntime.findIssue(actor, identifier) ?? { error: "NOT_FOUND" }); });

  server.registerTool("list_my_work", {
    title: "List my Curve work", description: "List issues assigned to the authenticated caller. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace }) => { assertWorkspace(workspace); const page = await workRuntime.listIssues(actor, { size: 100 }); return content({ issues: page.records.filter((issue) => issue.assignees.some((person) => person.id === actor.userId)) }); });

  server.registerTool("get_dashboard", {
    title: "Get Curve dashboard", description: "Read permitted workspace delivery metrics. This tool is read-only.",
    inputSchema: z.object({ workspace: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace }) => { assertWorkspace(workspace); return content(await workRuntime.dashboard(actor)); });

  server.registerTool("get_saved_view_scope", {
    title: "Get Curve saved-view scope", description: "Read the canonical, authorized issue IDs, total, ordering, filter hash, and dataset version for a saved view.",
    inputSchema: z.object({ workspace: z.string().min(1), viewId: z.string().uuid() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, viewId }) => { assertWorkspace(workspace); return content(await queryIssueViewScope(actor, viewId)); });

  server.registerTool("get_workflow_policy", {
    title: "Get Kanban workflow policy", description: "Read the active Definition of Workflow, WIP controls, state policies, service levels, and classes of service.",
    inputSchema: z.object({ workspace: z.string().min(1), workflowId: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, workflowId }) => { assertWorkspace(workspace); return content(await kanbanRuntime.getPolicy(workflowId, actor) ?? { error: "KANBAN_POLICY_NOT_ACTIVE" }); });

  server.registerTool("get_flow_metrics", {
    title: "Get Kanban flow metrics", description: "Read persisted WIP, throughput, work-item age, cycle time, percentiles, and data-quality counts.",
    inputSchema: z.object({ workspace: z.string().min(1), teamId: z.string().min(1), classOfService: z.enum(["standard", "fixed_date", "expedite", "intangible"]).optional() }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, teamId, classOfService }) => { assertWorkspace(workspace); return content(await kanbanRuntime.getMetrics(teamId, actor, { classOfService })); });

  server.registerTool("get_kanban_review", {
    title: "Get Kanban review", description: "Read a review session, its frozen metric snapshot, agenda, and decisions.",
    inputSchema: z.object({ workspace: z.string().min(1), reviewId: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, reviewId }) => { assertWorkspace(workspace); return content((await kanbanRuntime.listReviews(actor)).find((review) => review.id === reviewId) ?? { error: "NOT_FOUND" }); });

  server.registerTool("get_flow_forecast", {
    title: "Get flow forecast", description: "Run a deterministic throughput forecast with visible history and simulation assumptions.",
    inputSchema: z.object({ workspace: z.string().min(1), teamId: z.string().min(1), workflowId: z.string().min(1), classOfService: z.enum(["standard", "fixed_date", "expedite", "intangible"]).optional(), mode: z.enum(["items_by_date", "date_for_items"]), horizonDays: z.number().int().positive().optional(), itemCount: z.number().int().positive().optional(), seed: z.number().int().default(42) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, teamId, workflowId, classOfService, mode, horizonDays, itemCount, seed }) => {
    assertWorkspace(workspace);
    const input = { teamId, workflowId, classOfService, mode, horizonDays, itemCount, seed, historyDays: 90, simulations: 10_000 };
    const requestId = crypto.randomUUID();
    const commandKey = scopedIdempotencyKey(`mcp-forecast-${normalizedPayloadHash(input)}`, {
      actorId: actor.userId,
      workspaceId: actor.workspaceId,
      action: "kanban.forecast.request",
      resourceId: `${teamId}:${workflowId}`,
      payload: input,
      responseStatus: 202,
    });
    return content(await kanbanRuntime.requestForecast(input, actor, requestId, commandKey));
  });

  server.registerTool("get_demand_capability", {
    title: "Get demand and capability", description: "Read arrival, delivery, cancellation, and capability signals.",
    inputSchema: z.object({ workspace: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace }) => { assertWorkspace(workspace); return content(await kanbanRuntime.demandCapability(actor)); });

  server.registerTool("get_service_network", {
    title: "Get service network", description: "Read authorized team workflows, cross-team relationships, and aggregate flow signals.",
    inputSchema: z.object({ workspace: z.string().min(1) }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace }) => { assertWorkspace(workspace); return content(await kanbanRuntime.serviceNetwork(actor)); });

  server.registerTool("get_demand_inbox", {
    title: "Get demand inbox", description: "Read authorized incoming demand and its current triage state.",
    inputSchema: z.object({ workspace: z.string().min(1), teamId: z.string().min(1).optional(), status: z.enum(["new", "accepted", "duplicate", "declined", "snoozed", "deferred"]).optional(), demandId: z.string().uuid().optional() }), annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ workspace, teamId, status, demandId }) => { assertWorkspace(workspace); return content(demandId ? await getDemand(actor, demandId) : await listDemand(actor, teamId, status)); });

  server.registerTool("create_issue_draft", {
    title: "Draft a Curve issue", description: "Validate and return an issue proposal. This tool does not persist any record.",
    inputSchema: z.object({ workspace: z.string().min(1), teamKey: z.string().min(2), title: z.string().min(1).max(240), description: z.string().default(""), priority: z.enum(["urgent", "high", "medium", "low", "none"]).default("none") }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, (draft) => { assertWorkspace(draft.workspace); return content({ proposal: { type: "issue.create", ...draft }, requiresConfirmation: true }); });

  server.registerTool("apply_issue_change", {
    title: "Apply a Curve issue change", description: "Persist the supplied issue patch. This mutates workspace data and requires confirmed=true.",
    inputSchema: z.object({ workspace: z.string().min(1), identifier: z.string(), patch: z.record(z.string(), z.unknown()), expectedVersion: z.number().int().positive(), confirmed: z.literal(true), overrideReason: z.string().trim().min(1).optional() }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ workspace, identifier, patch, expectedVersion, confirmed, overrideReason }) => {
    assertWorkspace(workspace);
    assertMcpScope(scopes, "work:write");
    const issue = await kanbanRuntime.findIssueByIdentifier(identifier, actor);
    if (!issue) return content({ error: "NOT_FOUND" });
    const requestId = crypto.randomUUID();
    if (typeof patch.stateId === "string") {
      try {
        const board = overrideReason ? await kanbanRuntime.getBoard(issue.teamId, actor) : null;
        const input = { issueId: issue.id, toStateId: patch.stateId, expectedVersion, reason: "Confirmed MCP issue change.", override: overrideReason ? { limitIds: board?.limits.filter((limit) => limit.remaining === 0).map((limit) => limit.id) ?? [], reason: overrideReason } : undefined };
        const commandKey = scopedIdempotencyKey(crypto.randomUUID(), { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.transition", resourceId: issue.id, payload: input });
        const context: ActionContext = { actor, resource: { workspaceId: actor.workspaceId, teamId: issue.teamId, id: issue.id }, requestId, idempotencyKey: commandKey };
        const result = await executeCanonicalAction("issue.transition", input, context);
        return content({ applied: confirmed, identifier, result, undoId: context.undoId, auditEvent: "mcp.issue.transitioned" });
      } catch (error) { return content({ error: error && typeof error === "object" && "code" in error ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Transition failed.", requiresAuthorizedOverrideReason: true }); }
    }
    const allowed = Object.keys(patch).every((field) => ["title", "description", "priority", "dueDate"].includes(field));
    if (!allowed) return content({ error: "VALIDATION_FAILED", message: "Only title, description, priority, dueDate, and stateId changes are supported." });
    try {
      const input = { identifier, expectedVersion, patch };
      const commandKey = scopedIdempotencyKey(crypto.randomUUID(), { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.update", resourceId: issue.id, payload: input });
      const context: ActionContext = { actor, resource: { workspaceId: actor.workspaceId, teamId: issue.teamId, id: issue.id }, requestId, idempotencyKey: commandKey };
      const result = await executeCanonicalAction("issue.update", input, context);
      return content({ applied: confirmed, identifier, result, undoId: context.undoId, auditEvent: "mcp.issue.updated" });
    } catch (error) { return content({ error: error && typeof error === "object" && "code" in error ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Issue update failed." }); }
  });

  server.registerTool("add_comment", {
    title: "Add a Curve comment", description: "Persist a comment on an issue. This mutates workspace data and requires confirmed=true.",
    inputSchema: z.object({ workspace: z.string().min(1), identifier: z.string(), body: z.string().min(1).max(100_000), confirmed: z.literal(true) }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, async ({ workspace, identifier, body, confirmed }) => { assertWorkspace(workspace); assertMcpScope(scopes, "work:write"); try { const issue = await kanbanRuntime.findIssueByIdentifier(identifier, actor); if (!issue) return content({ error: "NOT_FOUND" }); const requestId = crypto.randomUUID(); const input = { identifier, body }; const commandKey = scopedIdempotencyKey(crypto.randomUUID(), { actorId: actor.userId, workspaceId: actor.workspaceId, action: "issue.comment", resourceId: issue.id, payload: input }); const comment = await executeCanonicalAction("issue.comment", input, { actor, resource: { workspaceId: actor.workspaceId, teamId: issue.teamId, id: issue.id }, requestId, idempotencyKey: commandKey }); return content({ added: confirmed, identifier, comment, auditEvent: "mcp.comment.added" }); } catch (error) { return content({ error: error && typeof error === "object" && "code" in error ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Comment creation failed." }); } });

  return server;
}
