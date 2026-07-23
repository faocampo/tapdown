import { PostgresKanbanRepository } from "../infrastructure/postgres-repository";
import type { ClassOfService, TransitionActor, TransitionCommand } from "../domain/types";
import { KanbanError } from "../domain/policy";
import type { ForecastInput, KanbanPolicyInput } from "./schemas";
import { assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import { flowMetricDatasetVersion } from "../domain/metrics";

const postgres = new PostgresKanbanRepository();
const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const flowEnabled = () => process.env.KANBAN_FLOW_ENABLED !== "false";
const demoNotificationPreferences = new Map<string, Record<string, unknown>>();
async function demoApplication() { return (await import("./service")).kanbanApplication; }

export const kanbanRuntime = {
  async findIssueByIdentifier(identifier: string, actor: TransitionActor) { const issue = isPostgresMode() ? await postgres.findIssueByIdentifier(identifier, actor) : (await import("./demo-store")).kanbanStore.issues.find((candidate) => candidate.identifier === identifier) ?? null; if (issue && issue.workspaceId !== actor.workspaceId) return null; return issue; },
  async getPolicy(workflowId: string, actor: TransitionActor) { if (!flowEnabled()) return null; const policy = isPostgresMode() ? await postgres.getPolicy(workflowId, actor) : (await demoApplication()).getPolicy(workflowId); return policy?.workspaceId === actor.workspaceId ? policy : null; },
  async createPolicy(workflowId: string, input: KanbanPolicyInput, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.createPolicy(workflowId, input, actor, requestId, idempotencyKey) : (await demoApplication()).createPolicy(workflowId, input, actor); },
  async updatePolicy(policyId: string, input: Partial<KanbanPolicyInput>, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.updatePolicy(policyId, input, actor, requestId, idempotencyKey) : (await demoApplication()).updatePolicy(policyId, input, actor); },
  async publishPolicy(policyId: string, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.publishPolicy(policyId, actor, requestId, idempotencyKey) : (await demoApplication()).publishPolicy(policyId, actor); },
  async activateEnforcement(policyId: string, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.activateEnforcement(policyId, actor, requestId, idempotencyKey) : (await demoApplication()).activateEnforcement(policyId, actor); },
  async getBoard(teamId: string, actor: TransitionActor, query?: { stateIds: string[]; laneLimit: number }) { if (!flowEnabled()) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "Kanban flow is disabled for this deployment."); assertTeamAccess(actor, actor.workspaceId, teamId); const board = isPostgresMode() ? await postgres.getBoard(teamId, actor, query) : (await demoApplication()).getBoard(teamId); const teamRole = effectiveTeamRole(actor, teamId); return { ...board, permissions: { canOverrideWip: teamRole === "manager" || teamRole === "admin", canManagePolicy: teamRole === "manager" || teamRole === "admin" } }; },
  async getMetrics(teamId: string, actor: TransitionActor, filters: { workflowId?: string; projectId?: string; classOfService?: ClassOfService; from?: Date; to?: Date } = {}) {
    assertTeamAccess(actor, actor.workspaceId, teamId);
    if (!isPostgresMode()) {
      const response = await (await demoApplication()).getMetrics(teamId, filters);
      const generatedAt = new Date().toISOString();
      return {
        ...response,
        datasetVersion: flowMetricDatasetVersion({
          current: { ...response.metrics, workItemAgesSeconds: [] },
          previous: { ...response.previous, workItemAgesSeconds: [] },
        }),
        sourceWatermark: generatedAt,
        exclusions: {
          estimatedHistory: response.metrics.dataQuality.estimated,
          unavailableHistory: response.metrics.dataQuality.unavailable,
          cancelledRuns: 0,
          cycleTimePolicy: "Cycle-time percentiles include exact delivered flow runs and exclude estimated, unavailable, and cancelled history.",
          forecastPolicy: "Forecasts include exact delivered flow runs and exclude estimated, unavailable, cancelled, and incomplete history.",
        },
        dataQuality: response.metrics.dataQuality,
        generatedAt,
      };
    }
    const to = filters.to ?? new Date(); const from = filters.from ?? new Date(to.getTime() - 30 * 86_400_000); const span = Math.max(1, to.getTime() - from.getTime());
    const [currentResult, previousResult] = await Promise.all([postgres.getMetrics(teamId, actor, filters.classOfService, { from, to }, filters.projectId, filters.workflowId), postgres.getMetrics(teamId, actor, filters.classOfService, { from: new Date(from.getTime() - span), to: from }, filters.projectId, filters.workflowId)]);
    const { metrics } = currentResult;
    const previous = previousResult.metrics;
    const responseFilters = { ...filters, from, to };
    const sourceWatermarks = [currentResult.source.sourceWatermark, previousResult.source.sourceWatermark].filter((value): value is string => Boolean(value));
    return {
      metrics,
      previous,
      filters: responseFilters,
      datasetVersion: flowMetricDatasetVersion({ current: currentResult.source.datasetVersion, previous: previousResult.source.datasetVersion }),
      sourceWatermark: sourceWatermarks.length ? sourceWatermarks.sort().at(-1)! : null,
      exclusions: currentResult.source.exclusions,
      dataQuality: metrics.dataQuality,
      generatedAt: new Date().toISOString(),
      definitions: { wip: "Committed and unfinished flow runs.", throughput: "Delivered flow runs in the selected interval.", age: "Elapsed calendar time since commitment.", cycleTime: "Elapsed calendar time from commitment through delivery." },
    };
  },
  async transition(command: TransitionCommand, actor: TransitionActor, requestId: string, idempotencyKey?: string) { if (!flowEnabled()) return isPostgresMode() ? postgres.transitionLegacy(command, actor, requestId, idempotencyKey) : (await demoApplication()).transitionLegacy(command, actor); return isPostgresMode() ? postgres.transition(command, actor, requestId, idempotencyKey) : (await demoApplication()).transition(command, actor, requestId); },
  async pullNext(teamId: string, actor: TransitionActor, expectedVersion: number | undefined, requestId: string, idempotencyKey: string) { assertTeamAccess(actor, actor.workspaceId, teamId, "issue.transition"); return isPostgresMode() ? postgres.pullNext(teamId, actor, expectedVersion, requestId, idempotencyKey) : (await demoApplication()).pullNext(teamId, actor, expectedVersion); },
  async listCadences(actor: TransitionActor) { return isPostgresMode() ? postgres.listCadences(actor) : (await demoApplication()).listCadences(); },
  async createCadence(input: Record<string, unknown>, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.createCadence(input, actor, requestId, idempotencyKey) : (await demoApplication()).createCadence(input, actor); },
  async updateCadence(id: string, input: Record<string, unknown>, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.updateCadence(id, input, actor, requestId, idempotencyKey) : (await demoApplication()).updateCadence(id, input, actor); },
  async listReviews(actor: TransitionActor) { return isPostgresMode() ? postgres.listReviews(actor) : (await demoApplication()).listReviews(); },
  async createReview(input: { cadenceId: string; title: string; scheduledAt: string }, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.createReview(input, actor, requestId, idempotencyKey) : (await demoApplication()).createReview({ title: input.title, scheduledAt: input.scheduledAt }, actor); },
  async startReview(id: string, teamId: string, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.startReview(id, teamId, actor, requestId, idempotencyKey) : (await demoApplication()).startReview(id, teamId, actor); },
  async completeReview(id: string, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.completeReview(id, actor, requestId, idempotencyKey) : (await demoApplication()).completeReview(id, actor); },
  async createReviewDecision(id: string, input: { text: string; ownerId: string; dueAt?: string; links: Array<{ targetType: string; targetId: string }> }, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.createReviewDecision(id, input, actor, requestId, idempotencyKey) : (await demoApplication()).createReviewDecision(id, input, actor); },
  async updateReviewDecision(id: string, decisionId: string, completed: boolean, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.updateReviewDecision(id, decisionId, completed, actor, requestId, idempotencyKey) : (await demoApplication()).updateReviewDecision(id, decisionId, completed, actor); },
  async listReplenishmentDecisions(teamId: string, actor: TransitionActor) { return isPostgresMode() ? postgres.listReplenishmentDecisions(teamId, actor) : []; },
  async listExperiments(actor: TransitionActor) { return isPostgresMode() ? postgres.listExperiments(actor) : (await demoApplication()).listExperiments(); },
  async createExperiment(input: Record<string, unknown>, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.createExperiment(input, actor, requestId, idempotencyKey) : (await demoApplication()).createExperiment(input as never, actor); },
  async updateExperiment(id: string, input: Record<string, unknown>, actor: TransitionActor, requestId: string, idempotencyKey: string) { return isPostgresMode() ? postgres.updateExperiment(id, input, actor, requestId, idempotencyKey) : (await demoApplication()).updateExperiment(id, input, actor); },
  async forecast(input: ForecastInput, actor: TransitionActor) { return isPostgresMode() ? postgres.forecast(input, actor) : (await demoApplication()).forecast(input); },
  async requestForecast(input: ForecastInput, actor: TransitionActor, requestId: string, idempotencyKey: string) {
    if (isPostgresMode()) return postgres.requestForecast(input, actor, requestId, idempotencyKey);
    return { status: "completed" as const, result: (await demoApplication()).forecast(input), operations: input.simulations * (input.mode === "items_by_date" ? input.horizonDays! : input.itemCount!) };
  },
  async getForecastJob(id: string, actor: TransitionActor) { if (!isPostgresMode()) throw new KanbanError("NOT_FOUND", "The forecast job was not found."); return postgres.getForecastJob(id, actor); },
  async cancelForecastJob(id: string, actor: TransitionActor, requestId: string, idempotencyKey: string) { if (!isPostgresMode()) throw new KanbanError("NOT_FOUND", "The forecast job was not found."); return postgres.cancelForecastJob(id, actor, requestId, idempotencyKey); },
  async demandCapability(actor: TransitionActor) { return isPostgresMode() ? postgres.demandCapability(actor) : (await demoApplication()).demandCapability(); },
  async serviceNetwork(actor: TransitionActor) { return isPostgresMode() ? postgres.serviceNetwork(actor) : (await demoApplication()).serviceNetwork(); },
  async createBlock(issueId: string, input: { category: string; reason: string; ownerId?: string; expectedResolutionAt?: string; escalationAt?: string; blockingIssueId?: string; externalUrl?: string }, actor: TransitionActor, idempotencyKey?: string) { if (!isPostgresMode()) throw new KanbanError("KANBAN_POLICY_INVALID", "Blocker persistence requires Postgres mode."); return postgres.createBlock(issueId, input, actor, idempotencyKey); },
  async listBlocks(issueId: string, actor: TransitionActor) { if (!isPostgresMode()) return []; return postgres.listBlocks(issueId, actor); },
  async resolveBlock(blockId: string, resolution: string, actor: TransitionActor, idempotencyKey?: string) { if (!isPostgresMode()) throw new KanbanError("KANBAN_POLICY_INVALID", "Blocker persistence requires Postgres mode."); return postgres.resolveBlock(blockId, resolution, actor, idempotencyKey); },
  async createRelationship(input: { sourceId: string; targetId: string; type: string }, actor: TransitionActor, idempotencyKey?: string) { if (!isPostgresMode()) throw new KanbanError("KANBAN_POLICY_INVALID", "Relationship persistence requires Postgres mode."); return postgres.createRelationship(input, actor, idempotencyKey); },
  async listNotifications(actor: TransitionActor) { return isPostgresMode() ? postgres.listNotifications(actor) : []; },
  async listNotificationPreferences(actor: TransitionActor) {
    if (isPostgresMode()) return postgres.listNotificationPreferences(actor);
    return [...demoNotificationPreferences.values()].filter((preference) => preference.workspaceId === actor.workspaceId && preference.userId === actor.userId);
  },
  async setNotificationPreference(input: unknown, actor: TransitionActor, requestId: string, idempotencyKey?: string) {
    if (isPostgresMode()) return postgres.setNotificationPreference(input, actor, requestId, idempotencyKey);
    const value = input as Record<string, unknown>;
    const scopeType = String(value.scopeType ?? "user"); const scopeId = typeof value.scopeId === "string" ? value.scopeId : undefined;
    const key = `${actor.workspaceId}:${actor.userId}:${scopeType}:${scopeId ?? "user"}:${String(value.outcome)}:${String(value.channel)}`;
    const preference = { id: demoNotificationPreferences.get(key)?.id ?? crypto.randomUUID(), workspaceId: actor.workspaceId, userId: actor.userId, scopeType, scopeId, scopeKey: `${scopeType}:${scopeId ?? "user"}`, outcome: value.outcome, channel: value.channel, enabled: Boolean(value.enabled), updatedAt: new Date().toISOString() };
    demoNotificationPreferences.set(key, preference);
    return preference;
  },
  async markNotificationRead(id: string, actor: TransitionActor, idempotencyKey?: string) { return isPostgresMode() ? postgres.markNotificationRead(id, actor, idempotencyKey) : { id, readAt: new Date().toISOString() }; },
  persistenceMode() { return isPostgresMode() ? "postgres" as const : "demo" as const; },
};
