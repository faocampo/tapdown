import { kanbanApplication } from "./service";
import { PostgresKanbanRepository } from "../infrastructure/postgres-repository";
import type { ClassOfService, TransitionActor, TransitionCommand } from "../domain/types";
import { KanbanError } from "../domain/policy";
import type { KanbanPolicyInput } from "./schemas";
import { assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";

const postgres = new PostgresKanbanRepository();
const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const flowEnabled = () => process.env.KANBAN_FLOW_ENABLED !== "false";

export const kanbanRuntime = {
  async findIssueByIdentifier(identifier: string, actor: TransitionActor) { const issue = isPostgresMode() ? await postgres.findIssueByIdentifier(identifier, actor) : (await import("./demo-store")).kanbanStore.issues.find((candidate) => candidate.identifier === identifier) ?? null; if (issue && issue.workspaceId !== actor.workspaceId) return null; return issue; },
  async getPolicy(workflowId: string, actor: TransitionActor) { if (!flowEnabled()) return null; const policy = isPostgresMode() ? await postgres.getPolicy(workflowId, actor) : kanbanApplication.getPolicy(workflowId); return policy?.workspaceId === actor.workspaceId ? policy : null; },
  async createPolicy(workflowId: string, input: KanbanPolicyInput, actor: TransitionActor) { return isPostgresMode() ? postgres.createPolicy(workflowId, input, actor) : kanbanApplication.createPolicy(workflowId, input, actor); },
  async updatePolicy(policyId: string, input: Partial<KanbanPolicyInput>, actor: TransitionActor) { return isPostgresMode() ? postgres.updatePolicy(policyId, input, actor) : kanbanApplication.updatePolicy(policyId, input, actor); },
  async publishPolicy(policyId: string, actor: TransitionActor) { return isPostgresMode() ? postgres.publishPolicy(policyId, actor) : kanbanApplication.publishPolicy(policyId, actor); },
  async activateEnforcement(policyId: string, actor: TransitionActor) { return isPostgresMode() ? postgres.activateEnforcement(policyId, actor) : kanbanApplication.activateEnforcement(policyId, actor); },
  async getBoard(teamId: string, actor: TransitionActor) { if (!flowEnabled()) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "Kanban flow is disabled for this deployment."); assertTeamAccess(actor, actor.workspaceId, teamId); const board = isPostgresMode() ? await postgres.getBoard(teamId, actor) : kanbanApplication.getBoard(teamId); const teamRole = effectiveTeamRole(actor, teamId); return { ...board, permissions: { canOverrideWip: teamRole === "manager" || teamRole === "admin", canManagePolicy: teamRole === "manager" || teamRole === "admin" } }; },
  async getMetrics(teamId: string, actor: TransitionActor, filters: { workflowId?: string; projectId?: string; classOfService?: ClassOfService; from?: Date; to?: Date } = {}) {
    assertTeamAccess(actor, actor.workspaceId, teamId);
    if (!isPostgresMode()) return kanbanApplication.getMetrics(teamId, filters);
    const to = filters.to ?? new Date(); const from = filters.from ?? new Date(to.getTime() - 30 * 86_400_000); const span = Math.max(1, to.getTime() - from.getTime());
    const [metrics, previous] = await Promise.all([postgres.getMetrics(teamId, actor, filters.classOfService, { from, to }, filters.projectId, filters.workflowId), postgres.getMetrics(teamId, actor, filters.classOfService, { from: new Date(from.getTime() - span), to: from }, filters.projectId, filters.workflowId)]);
    return { metrics, previous, filters: { ...filters, from, to }, generatedAt: new Date().toISOString(), definitions: { wip: "Committed and unfinished flow runs.", throughput: "Delivered flow runs in the selected interval.", age: "Elapsed calendar time since commitment.", cycleTime: "Elapsed calendar time from commitment through delivery." } };
  },
  async transition(command: TransitionCommand, actor: TransitionActor, requestId: string) { if (!flowEnabled()) return isPostgresMode() ? postgres.transitionLegacy(command, actor, requestId) : kanbanApplication.transitionLegacy(command, actor); return isPostgresMode() ? postgres.transition(command, actor, requestId) : kanbanApplication.transition(command, actor, requestId); },
  async pullNext(teamId: string, actor: TransitionActor, expectedVersion?: number) { assertTeamAccess(actor, actor.workspaceId, teamId, "issue.transition"); return isPostgresMode() ? postgres.pullNext(teamId, actor) : kanbanApplication.pullNext(teamId, actor, expectedVersion); },
  async listCadences(actor: TransitionActor) { return isPostgresMode() ? postgres.listCadences(actor) : kanbanApplication.listCadences(); },
  async createCadence(input: Record<string, unknown>, actor: TransitionActor) { return isPostgresMode() ? postgres.createCadence(input, actor) : kanbanApplication.createCadence(input, actor); },
  async updateCadence(id: string, input: Record<string, unknown>, actor: TransitionActor) { return isPostgresMode() ? postgres.updateCadence(id, input, actor) : kanbanApplication.updateCadence(id, input, actor); },
  async listReviews(actor: TransitionActor) { return isPostgresMode() ? postgres.listReviews(actor) : kanbanApplication.listReviews(); },
  async createReview(input: { cadenceId: string; title: string; scheduledAt: string }, actor: TransitionActor) { return isPostgresMode() ? postgres.createReview(input, actor) : kanbanApplication.createReview({ title: input.title, scheduledAt: input.scheduledAt }, actor); },
  async startReview(id: string, teamId: string, actor: TransitionActor) { return isPostgresMode() ? postgres.startReview(id, teamId, actor) : kanbanApplication.startReview(id, teamId, actor); },
  async completeReview(id: string, actor: TransitionActor) { return isPostgresMode() ? postgres.completeReview(id, actor) : kanbanApplication.completeReview(id, actor); },
  async listExperiments(actor: TransitionActor) { return isPostgresMode() ? postgres.listExperiments(actor) : kanbanApplication.listExperiments(); },
  async createExperiment(input: Record<string, unknown>, actor: TransitionActor) { return isPostgresMode() ? postgres.createExperiment(input, actor) : kanbanApplication.createExperiment(input as never, actor); },
  async updateExperiment(id: string, input: Record<string, unknown>, actor: TransitionActor) { return isPostgresMode() ? postgres.updateExperiment(id, input, actor) : kanbanApplication.updateExperiment(id, input, actor); },
  async forecast(input: { teamId: string; workflowId: string; classOfService?: ClassOfService; mode: "items_by_date" | "date_for_items"; historyDays: number; simulations: number; seed: number; horizonDays?: number; itemCount?: number }, actor: TransitionActor) { return isPostgresMode() ? postgres.forecast(input, actor) : kanbanApplication.forecast(input); },
  async demandCapability(actor: TransitionActor) { return isPostgresMode() ? postgres.demandCapability(actor) : kanbanApplication.demandCapability(); },
  async serviceNetwork(actor: TransitionActor) { return isPostgresMode() ? postgres.serviceNetwork(actor) : kanbanApplication.serviceNetwork(); },
  async createBlock(issueId: string, input: { category: string; reason: string; ownerId?: string; expectedResolutionAt?: string; escalationAt?: string; blockingIssueId?: string; externalUrl?: string }, actor: TransitionActor, idempotencyKey?: string) { if (!isPostgresMode()) throw new KanbanError("KANBAN_POLICY_INVALID", "Blocker persistence requires Postgres mode."); return postgres.createBlock(issueId, input, actor, idempotencyKey); },
  async listBlocks(issueId: string, actor: TransitionActor) { if (!isPostgresMode()) return []; return postgres.listBlocks(issueId, actor); },
  async resolveBlock(blockId: string, resolution: string, actor: TransitionActor, idempotencyKey?: string) { if (!isPostgresMode()) throw new KanbanError("KANBAN_POLICY_INVALID", "Blocker persistence requires Postgres mode."); return postgres.resolveBlock(blockId, resolution, actor, idempotencyKey); },
  async createRelationship(input: { sourceId: string; targetId: string; type: string }, actor: TransitionActor, idempotencyKey?: string) { if (!isPostgresMode()) throw new KanbanError("KANBAN_POLICY_INVALID", "Relationship persistence requires Postgres mode."); return postgres.createRelationship(input, actor, idempotencyKey); },
  async listNotifications(actor: TransitionActor) { return isPostgresMode() ? postgres.listNotifications(actor) : []; },
  persistenceMode() { return isPostgresMode() ? "postgres" as const : "demo" as const; },
};
