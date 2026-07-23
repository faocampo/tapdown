import { assertTransition } from "@/modules/work/domain/rules";
import { calculateFlowMetrics } from "../domain/metrics";
import { deterministicForecast } from "../domain/forecast";
import { capacitySnapshot, evaluateSle, evaluateTransition, KanbanError, recommendWipLimit, validatePolicy } from "../domain/policy";
import { rankReplenishment } from "../domain/replenishment";
import type { ForecastResult, FlowIssue, KanbanExperiment, KanbanPolicy, KanbanReview, ReplenishmentCandidate, TransitionActor, TransitionCommand } from "../domain/types";
import type { KanbanPolicyInput } from "./schemas";
import { demoSeedIssues, demoWorkflow, kanbanStore } from "./demo-store";

const locks = new Map<string, Promise<void>>();
async function serial<T>(key: string, operation: () => Promise<T> | T): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  locks.set(key, previous.then(() => current));
  await previous;
  try { return await operation(); }
  finally { release(); if (locks.get(key) === current) locks.delete(key); }
}

function activePolicy(workflowId: string) {
  return kanbanStore.policies.filter((policy) => policy.workflowId === workflowId && ["observing", "enforced"].includes(policy.status)).sort((a, b) => b.version - a.version)[0];
}

function assertManager(actor: TransitionActor) {
  if (actor.role !== "manager" && actor.role !== "admin") throw new KanbanError("FORBIDDEN", "A team manager or workspace administrator is required.");
}

function policyForTeam(teamId: string) {
  const issue = kanbanStore.issues.find((candidate) => candidate.teamId === teamId);
  return activePolicy(issue?.workflowId ?? demoWorkflow.id);
}

export class KanbanApplicationService {
  getPolicy(workflowId: string) { return activePolicy(workflowId) ?? null; }

  createPolicy(workflowId: string, input: KanbanPolicyInput, actor: TransitionActor) {
    assertManager(actor);
    const versions = kanbanStore.policies.filter((policy) => policy.workflowId === workflowId);
    const policy: KanbanPolicy = validatePolicy({
      ...input, id: crypto.randomUUID(), workspaceId: actor.workspaceId, workflowId,
      version: Math.max(0, ...versions.map((candidate) => candidate.version)) + 1, status: "draft",
      states: demoWorkflow.states, createdAt: new Date().toISOString(),
    });
    kanbanStore.policies.push(policy);
    kanbanStore.audits.push({ id: crypto.randomUUID(), eventType: "kanban.policy.created", actorId: actor.userId, payload: { policyId: policy.id, version: policy.version }, createdAt: new Date().toISOString() });
    return policy;
  }

  updatePolicy(policyId: string, input: Partial<KanbanPolicyInput>, actor: TransitionActor) {
    assertManager(actor);
    const index = kanbanStore.policies.findIndex((policy) => policy.id === policyId);
    if (index < 0) throw new KanbanError("KANBAN_POLICY_INVALID", "Kanban policy was not found.");
    const existing = kanbanStore.policies[index];
    if (existing.status !== "draft") throw new KanbanError("KANBAN_POLICY_INVALID", "Published policy content is immutable. Clone it to create a new version.");
    kanbanStore.policies[index] = validatePolicy({ ...existing, ...input });
    return kanbanStore.policies[index];
  }

  publishPolicy(policyId: string, actor: TransitionActor) {
    assertManager(actor);
    const policy = kanbanStore.policies.find((candidate) => candidate.id === policyId);
    if (!policy) throw new KanbanError("KANBAN_POLICY_INVALID", "Kanban policy was not found.");
    validatePolicy(policy);
    kanbanStore.policies.forEach((candidate) => { if (candidate.workflowId === policy.workflowId && candidate.id !== policy.id && ["observing", "enforced"].includes(candidate.status)) candidate.status = "retired"; });
    policy.status = "observing"; policy.effectiveAt = new Date().toISOString();
    kanbanStore.audits.push({ id: crypto.randomUUID(), eventType: "kanban.policy.published", actorId: actor.userId, payload: { policyId }, createdAt: new Date().toISOString() });
    return policy;
  }

  activateEnforcement(policyId: string, actor: TransitionActor) {
    assertManager(actor);
    const policy = kanbanStore.policies.find((candidate) => candidate.id === policyId);
    if (!policy) throw new KanbanError("KANBAN_POLICY_INVALID", "Kanban policy was not found.");
    validatePolicy(policy); policy.status = "enforced";
    kanbanStore.audits.push({ id: crypto.randomUUID(), eventType: "kanban.policy.enforced", actorId: actor.userId, payload: { policyId }, createdAt: new Date().toISOString() });
    return policy;
  }

  getBoard(teamId: string) {
    const policy = policyForTeam(teamId);
    if (!policy) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The workflow has no active Kanban policy.");
    const issues = kanbanStore.issues.filter((issue) => issue.teamId === teamId);
    const capacity = capacitySnapshot(policy, issues);
    const source = new Map(demoSeedIssues.map((issue) => [issue.id, issue]));
    const columns = policy.states.map((state) => ({
      state,
      items: issues.filter((issue) => issue.stateId === state.id).map((issue) => {
        const sle = evaluateSle(policy, issue); const latestResponsibleStart = issue.classOfService === "fixed_date" && issue.dueDate && sle.targetSeconds ? new Date(new Date(issue.dueDate).getTime() - sle.targetSeconds * 1000).toISOString() : undefined;
        return { ...source.get(issue.id), ...issue, allowedStateIds: demoWorkflow.transitions.filter((transition) => transition.from === issue.stateId).map((transition) => transition.to), sle, latestResponsibleStart, fixedDateRisk: Boolean(latestResponsibleStart && new Date() >= new Date(latestResponsibleStart)) };
      }),
    }));
    const defaultSle = policy.serviceLevels.find((sle) => !sle.classOfService)!;
    return {
      policy: { id: policy.id, version: policy.version, status: policy.status, commitmentStateId: policy.commitmentStateId, deliveryStateId: policy.deliveryStateId, sle: defaultSle },
      limits: capacity.limits.map((limit) => ({ ...limit, recommendedMaxItems: recommendWipLimit(limit.currentItems, []) })), columns, oldestItemSeconds: Math.max(0, ...columns.flatMap((column) => column.items.map((issue) => issue.sle.ageSeconds ?? 0))),
      generatedAt: new Date().toISOString(),
    };
  }

  transition(command: TransitionCommand, actor: TransitionActor, requestId = crypto.randomUUID()) {
    return serial(command.issueId, () => {
      const duplicate = kanbanStore.transitionResponses.get(requestId);
      if (duplicate) return duplicate;
      const issue = kanbanStore.issues.find((candidate) => candidate.id === command.issueId);
      if (!issue) throw new KanbanError("KANBAN_POLICY_INVALID", "Issue was not found.");
      if (issue.version !== command.expectedVersion) throw new KanbanError("FLOW_VERSION_CONFLICT", "The issue changed after this board was loaded.", { expectedVersion: command.expectedVersion, currentVersion: issue.version });
      assertTransition(demoWorkflow, issue.stateId, command.toStateId, actor.role);
      const policy = activePolicy(issue.workflowId);
      if (!policy) return this.legacyTransition(issue, command.toStateId);
      const teamIssues = kanbanStore.issues.filter((candidate) => candidate.teamId === issue.teamId);
      const decision = evaluateTransition({ policy, issue, allIssues: teamIssues, toStateId: command.toStateId, actor, override: command.override });
      const now = new Date();
      const fromStateId = issue.stateId;
      const destination = policy.states.find((state) => state.id === command.toStateId)!;
      const commitment = policy.states.find((state) => state.id === policy.commitmentStateId)!;
      const delivery = policy.states.find((state) => state.id === policy.deliveryStateId)!;
      const destinationIsCommitted = destination.position >= commitment.position && destination.position < delivery.position;
      if (destinationIsCommitted && issue.classOfService === "fixed_date" && !issue.dueDate) throw new KanbanError("KANBAN_POLICY_INVALID", "Fixed Date work requires a due date before commitment.");
      if (destinationIsCommitted && issue.classOfService === "expedite" && actor.role === "member") throw new KanbanError("FORBIDDEN", "A manager or administrator must authorize Expedite work.");
      const entersCommitment = !issue.committedAt && destination.position >= commitment.position && destination.position < delivery.position;
      const reopensDelivery = Boolean(issue.deliveredAt && destination.position < delivery.position);
      if (entersCommitment || reopensDelivery) {
        const sequence = kanbanStore.flowRuns.filter((run) => run.issueId === issue.id).length + 1;
        const run = { id: crypto.randomUUID(), issueId: issue.id, workflowId: issue.workflowId, policyId: policy.id, sequence, committedAt: now.toISOString(), isRework: reopensDelivery, classOfService: issue.classOfService, blockedSeconds: 0, dataQuality: "exact" as const };
        kanbanStore.flowRuns.push(run); issue.activeFlowRunId = run.id; issue.committedAt = run.committedAt; issue.deliveredAt = undefined; issue.dataQuality = "exact";
      }
      if (destination.position >= delivery.position && issue.committedAt) {
        issue.deliveredAt = now.toISOString();
        const run = kanbanStore.flowRuns.find((candidate) => candidate.id === issue.activeFlowRunId);
        if (run) run.deliveredAt = issue.deliveredAt;
        issue.activeFlowRunId = undefined;
      }
      if (destination.category === "cancelled" && issue.activeFlowRunId) {
        const run = kanbanStore.flowRuns.find((candidate) => candidate.id === issue.activeFlowRunId);
        if (run) run.cancelledAt = now.toISOString();
        issue.activeFlowRunId = undefined;
      }
      issue.stateId = command.toStateId; issue.blockedFromStateId = undefined; issue.currentStateEnteredAt = now.toISOString(); issue.version += 1;
      const auditPayload = { requestId, issueId: issue.id, fromStateId, toStateId: issue.stateId, policyId: policy.id, policyVersion: policy.version, observedViolation: decision.observedViolation, override: decision.overrideApplied, reason: command.reason ?? command.override?.reason };
      kanbanStore.audits.push({ id: crypto.randomUUID(), eventType: decision.overrideApplied ? "kanban.wip.override" : "kanban.issue.transitioned", actorId: actor.userId, issueId: issue.id, payload: auditPayload, createdAt: now.toISOString() });
      kanbanStore.outbox.push({ id: crypto.randomUUID(), eventType: "kanban.issue.transitioned", aggregateId: issue.id, payload: auditPayload, status: "pending", createdAt: now.toISOString() });
      const result = { issue: { ...issue }, decision, capacity: capacitySnapshot(policy, teamIssues) };
      kanbanStore.transitionResponses.set(requestId, result);
      return result;
    });
  }

  transitionLegacy(command: TransitionCommand, actor: TransitionActor) {
    const issue = kanbanStore.issues.find((candidate) => candidate.id === command.issueId);
    if (!issue) throw new KanbanError("KANBAN_POLICY_INVALID", "Issue was not found.");
    if (issue.workspaceId !== actor.workspaceId || (actor.role !== "admin" && !actor.teamIds.includes(issue.teamId))) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
    if (issue.version !== command.expectedVersion) throw new KanbanError("FLOW_VERSION_CONFLICT", "The issue changed after this board was loaded.");
    assertTransition(demoWorkflow, issue.stateId, command.toStateId, actor.role);
    return this.legacyTransition(issue, command.toStateId);
  }

  private legacyTransition(issue: FlowIssue, toStateId: string) { issue.stateId = toStateId; issue.version += 1; issue.currentStateEnteredAt = new Date().toISOString(); return { issue, decision: null, capacity: null }; }

  getMetrics(teamId: string, filters: { workflowId?: string; projectId?: string; classOfService?: string; from?: Date; to?: Date } = {}) {
    const issues = kanbanStore.issues.filter((issue) => issue.teamId === teamId && (!filters.projectId || (issue as FlowIssue & { projectId?: string }).projectId === filters.projectId) && (!filters.classOfService || issue.classOfService === filters.classOfService));
    const samples = kanbanStore.metricSamples.filter((sample) => sample.teamId === teamId && (!filters.classOfService || sample.classOfService === filters.classOfService));
    const metrics = calculateFlowMetrics(samples, issues);
    const previous = calculateFlowMetrics(samples.slice(0, Math.floor(samples.length / 2)), []);
    return { metrics, previous, filters, generatedAt: new Date().toISOString(), definitions: { wip: "Committed and unfinished flow runs.", throughput: "Delivered flow runs in the selected interval.", age: "Elapsed calendar time since commitment.", cycleTime: "Elapsed calendar time from commitment through delivery." } };
  }

  pullNext(teamId: string, actor: TransitionActor, expectedVersion?: number) {
    const policy = policyForTeam(teamId);
    if (!policy) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The workflow has no active Kanban policy.");
    const candidates = rankReplenishment(kanbanStore.issues.filter((issue) => issue.teamId === teamId && policy.states.find((state) => state.id === issue.stateId)!.position < policy.states.find((state) => state.id === policy.commitmentStateId)!.position).map((issue, index) => ({ ...issue, replenishmentRank: index + 1, dependencyReady: true } as ReplenishmentCandidate)));
    const candidate = candidates[0];
    if (!candidate) return null;
    return this.transition({ issueId: candidate.id, toStateId: policy.commitmentStateId, expectedVersion: expectedVersion ?? candidate.version, reason: "Pulled from replenishment queue." }, actor);
  }

  forecast(input: Omit<Parameters<typeof deterministicForecast>[0], "history"> & { historyDays?: number }): ForecastResult {
    const historyDays = input.historyDays ?? 90;
    const history = Array.from({ length: historyDays }, (_, index) => ({
      date: new Date(Date.now() - (historyDays - index) * 86_400_000).toISOString().slice(0, 10),
      delivered: [0, 1, 1, 2, 1, 0, 2][index % 7],
    }));
    return deterministicForecast({ ...input, history });
  }

  listCadences() { return kanbanStore.cadences; }
  createCadence(input: Record<string, unknown>, actor: TransitionActor) { assertManager(actor); const cadence = { ...input, id: crypto.randomUUID(), workspaceId: actor.workspaceId, createdAt: new Date().toISOString() }; kanbanStore.cadences.push(cadence); return cadence; }
  updateCadence(id: string, input: Record<string, unknown>, actor: TransitionActor) { assertManager(actor); const cadence = kanbanStore.cadences.find((candidate) => candidate.id === id); if (!cadence) throw new KanbanError("KANBAN_POLICY_INVALID", "Cadence was not found."); Object.assign(cadence, input, { updatedAt: new Date().toISOString() }); return cadence; }

  listReviews() { return kanbanStore.reviews; }
  createReview(input: Pick<KanbanReview, "title" | "scheduledAt"> & Partial<KanbanReview>, actor: TransitionActor) {
    assertManager(actor); const review: KanbanReview = { id: crypto.randomUUID(), type: input.type ?? "team_kanban", title: input.title, scheduledAt: input.scheduledAt, teamId: input.teamId, workflowId: input.workflowId, agenda: input.agenda ?? [], decisions: [] }; kanbanStore.reviews.push(review); return review;
  }
  startReview(id: string, teamId: string, actor: TransitionActor) { assertManager(actor); const review = kanbanStore.reviews.find((candidate) => candidate.id === id); if (!review) throw new KanbanError("KANBAN_POLICY_INVALID", "Review was not found."); review.startedAt = new Date().toISOString(); review.metricSnapshot = Object.freeze(structuredClone(this.getMetrics(teamId).metrics)); return review; }
  completeReview(id: string, actor: TransitionActor) { assertManager(actor); const review = kanbanStore.reviews.find((candidate) => candidate.id === id); if (!review) throw new KanbanError("KANBAN_POLICY_INVALID", "Review was not found."); review.completedAt = new Date().toISOString(); return review; }
  createReviewDecision(reviewId: string, input: { text: string; ownerId: string; dueAt?: string }, actor: TransitionActor) { assertManager(actor); const review = kanbanStore.reviews.find((candidate) => candidate.id === reviewId); if (!review?.startedAt || review.completedAt) throw new KanbanError("KANBAN_POLICY_INVALID", "Decisions can only be recorded during an active review."); const decision = { id: crypto.randomUUID(), summary: input.text, ownerId: input.ownerId, dueAt: input.dueAt }; review.decisions.push(decision); return decision; }
  updateReviewDecision(reviewId: string, decisionId: string, completed: boolean, actor: TransitionActor) { const review = kanbanStore.reviews.find((candidate) => candidate.id === reviewId); const decision = review?.decisions.find((candidate) => candidate.id === decisionId); if (!decision) throw new KanbanError("KANBAN_POLICY_INVALID", "Review decision was not found."); if (decision.ownerId !== actor.userId) assertManager(actor); decision.completedAt = completed ? new Date().toISOString() : undefined; return decision; }
  listExperiments() { return kanbanStore.experiments; }
  createExperiment(input: Omit<KanbanExperiment, "id" | "status">, actor: TransitionActor) { assertManager(actor); const experiment = { ...input, id: crypto.randomUUID(), status: "draft" as const }; kanbanStore.experiments.push(experiment); return experiment; }
  updateExperiment(id: string, input: Partial<KanbanExperiment>, actor: TransitionActor) { assertManager(actor); const experiment = kanbanStore.experiments.find((candidate) => candidate.id === id); if (!experiment) throw new KanbanError("KANBAN_POLICY_INVALID", "Experiment was not found."); Object.assign(experiment, input); return experiment; }

  demandCapability() {
    const metrics = calculateFlowMetrics(kanbanStore.metricSamples, kanbanStore.issues);
    return { arrivals: kanbanStore.issues.length, deliveries: metrics.throughput, cancellations: kanbanStore.flowRuns.filter((run) => run.cancelledAt).length, capability: metrics, risk: kanbanStore.issues.length > metrics.throughput ? "demand_exceeds_capability" : "balanced" };
  }
  serviceNetwork() { return { workflows: [{ id: demoWorkflow.id, name: demoWorkflow.name, teams: [...new Set(kanbanStore.issues.map((issue) => issue.teamId))], wip: calculateFlowMetrics(kanbanStore.metricSamples, kanbanStore.issues).wip }], relationships: [] }; }
}

export const kanbanApplication = new KanbanApplicationService();
