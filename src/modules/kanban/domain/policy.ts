import type {
  CapacityLimitSnapshot, CapacitySnapshot, ClassOfService, FlowIssue, KanbanPolicy, KanbanSle, KanbanWipLimit,
  SleEvaluation, TransitionActor, TransitionDecision, WipOverrideRequest,
} from "./types";

export class KanbanError extends Error {
  constructor(
    public readonly code:
      | "WIP_LIMIT_EXCEEDED"
      | "KANBAN_POLICY_INVALID"
      | "KANBAN_POLICY_NOT_ACTIVE"
      | "OVERRIDE_REASON_REQUIRED"
      | "FLOW_VERSION_CONFLICT"
      | "SLE_NOT_CONFIGURED"
      | "INSUFFICIENT_FLOW_HISTORY"
      | "RATE_LIMITED"
      | "CONFLICT"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "VALIDATION_FAILED",
    message: string,
    public readonly details?: Record<string, unknown>,
  ) { super(message); }
}

const isActivePolicy = (policy: KanbanPolicy) => policy.status === "observing" || policy.status === "enforced";

export function effectiveStateId(issue: FlowIssue) {
  return issue.blockedFromStateId ?? issue.stateId;
}

export function isCommitted(policy: KanbanPolicy, issue: FlowIssue) {
  const commitment = policy.states.find((state) => state.id === policy.commitmentStateId);
  const delivery = policy.states.find((state) => state.id === policy.deliveryStateId);
  const current = policy.states.find((state) => state.id === effectiveStateId(issue));
  return Boolean(commitment && delivery && current && current.position >= commitment.position && current.position < delivery.position && !issue.archivedAt);
}

export function validatePolicy(policy: KanbanPolicy) {
  const errors: string[] = [];
  const stateIds = new Set(policy.states.map((state) => state.id));
  const commitment = policy.states.find((state) => state.id === policy.commitmentStateId);
  const delivery = policy.states.find((state) => state.id === policy.deliveryStateId);
  if (!policy.unitOfValueName.trim()) errors.push("Unit of value is required.");
  if (!commitment) errors.push("Commitment state must belong to the workflow.");
  if (!delivery) errors.push("Delivery state must belong to the workflow.");
  if (commitment && delivery && commitment.position >= delivery.position) errors.push("Commitment must precede delivery.");
  if (!policy.workingAgreement.trim()) errors.push("A working agreement is required.");
  if (!policy.serviceLevels.some((sle) => !sle.classOfService)) errors.push("A default service level is required.");
  if (!policy.limits.length) errors.push("At least one WIP limit is required.");
  if (policy.statePolicies.length !== policy.states.length) errors.push("Every workflow state requires an explicit state policy.");
  for (const limit of policy.limits) {
    if (!Number.isInteger(limit.maxItems) || limit.maxItems < 1) errors.push(`${limit.name || "WIP limit"} must be at least one.`);
    if (!limit.stateIds.length && limit.scope !== "workflow" && limit.scope !== "class_of_service") errors.push(`${limit.name || "WIP limit"} requires states.`);
    if (limit.stateIds.some((id) => !stateIds.has(id))) errors.push(`${limit.name || "WIP limit"} references an unknown state.`);
  }
  for (const sle of policy.serviceLevels) {
    if (!Number.isInteger(sle.probability) || sle.probability < 1 || sle.probability > 100) errors.push("SLE probability must be between 1 and 100.");
    if (!Number.isInteger(sle.targetSeconds) || sle.targetSeconds < 1) errors.push("SLE target must be positive elapsed time.");
  }
  if (errors.length) throw new KanbanError("KANBAN_POLICY_INVALID", "Kanban policy validation failed.", { errors });
  return policy;
}

export function issueCountsForLimit(policy: KanbanPolicy, issue: FlowIssue, limit: KanbanWipLimit) {
  if (!isCommitted(policy, issue)) return false;
  if (limit.classOfService && issue.classOfService !== limit.classOfService) return false;
  if (limit.scope === "workflow" || (limit.scope === "class_of_service" && !limit.stateIds.length)) return true;
  return limit.stateIds.includes(effectiveStateId(issue));
}

export function capacitySnapshot(policy: KanbanPolicy, issues: FlowIssue[]): CapacitySnapshot {
  if (!isActivePolicy(policy)) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The workflow has no active Kanban policy.");
  const activeIssues = issues.filter((issue) => issue.workspaceId === policy.workspaceId && issue.workflowId === policy.workflowId && !issue.archivedAt);
  const limits = policy.limits.map<CapacityLimitSnapshot>((limit) => {
    const currentItems = activeIssues.filter((issue) => issueCountsForLimit(policy, issue, limit)).length;
    return { ...limit, currentItems, remaining: Math.max(0, limit.maxItems - currentItems), violated: currentItems > limit.maxItems, observing: policy.status === "observing" };
  });
  return { policyId: policy.id, policyVersion: policy.version, policyStatus: policy.status, wip: activeIssues.filter((issue) => isCommitted(policy, issue)).length, limits };
}

export type CapacityProjection = { effectiveStateId: string; classOfService: ClassOfService; count: number };

function stateIsCommitted(policy: KanbanPolicy, stateId: string) {
  const commitment = policy.states.find((state) => state.id === policy.commitmentStateId);
  const delivery = policy.states.find((state) => state.id === policy.deliveryStateId);
  const state = policy.states.find((candidate) => candidate.id === stateId);
  return Boolean(commitment && delivery && state && state.position >= commitment.position && state.position < delivery.position);
}

export function capacitySnapshotFromProjection(policy: KanbanPolicy, projection: CapacityProjection[]): CapacitySnapshot {
  if (!isActivePolicy(policy)) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The workflow has no active Kanban policy.");
  const limits = policy.limits.map<CapacityLimitSnapshot>((limit) => {
    const currentItems = projection.reduce((total, item) => {
      if (!stateIsCommitted(policy, item.effectiveStateId)) return total;
      if (limit.classOfService && limit.classOfService !== item.classOfService) return total;
      if (limit.scope !== "workflow" && limit.scope !== "class_of_service" && !limit.stateIds.includes(item.effectiveStateId)) return total;
      if (limit.scope === "class_of_service" && limit.stateIds.length && !limit.stateIds.includes(item.effectiveStateId)) return total;
      return total + item.count;
    }, 0);
    return { ...limit, currentItems, remaining: Math.max(0, limit.maxItems - currentItems), violated: currentItems > limit.maxItems, observing: policy.status === "observing" };
  });
  return { policyId: policy.id, policyVersion: policy.version, policyStatus: policy.status, wip: projection.reduce((total, item) => total + (stateIsCommitted(policy, item.effectiveStateId) ? item.count : 0), 0), limits };
}

export function evaluateTransitionFromProjection(input: {
  policy: KanbanPolicy;
  issue: FlowIssue;
  projection: CapacityProjection[];
  toStateId: string;
  actor: TransitionActor;
  override?: WipOverrideRequest;
}): TransitionDecision & { capacity: CapacitySnapshot } {
  const { policy, issue, projection, toStateId, actor, override } = input;
  if (issue.workspaceId !== actor.workspaceId || (actor.role !== "admin" && !actor.teamIds.includes(issue.teamId))) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
  if (!isActivePolicy(policy)) return { allowed: true, observedViolation: false, applicableLimits: [], violatedLimits: [], overrideApplied: false, capacity: capacitySnapshotFromProjection(policy, projection) };
  const before = capacitySnapshotFromProjection(policy, projection);
  const projected = projection.map((entry) => ({ ...entry }));
  const currentStateId = effectiveStateId(issue);
  const subtract = projected.find((entry) => entry.effectiveStateId === currentStateId && entry.classOfService === issue.classOfService);
  if (subtract) subtract.count = Math.max(0, subtract.count - 1);
  const destinationIssue = projectedIssue(issue, toStateId);
  const destinationStateId = effectiveStateId(destinationIssue);
  const add = projected.find((entry) => entry.effectiveStateId === destinationStateId && entry.classOfService === issue.classOfService);
  if (add) add.count += 1; else projected.push({ effectiveStateId: destinationStateId, classOfService: issue.classOfService, count: 1 });
  const after = capacitySnapshotFromProjection(policy, projected);
  const applicableLimits = after.limits.filter((limit) => {
    const beforeIssue = issueCountsForLimit(policy, issue, limit);
    const afterIssue = issueCountsForLimit(policy, destinationIssue, limit);
    return !beforeIssue && afterIssue;
  });
  const violatedLimits = applicableLimits.filter((afterLimit) => {
    const beforeLimit = before.limits.find((candidate) => candidate.id === afterLimit.id);
    return afterLimit.currentItems > afterLimit.maxItems && (beforeLimit?.currentItems ?? 0) <= afterLimit.maxItems;
  });
  if (!violatedLimits.length) return { allowed: true, observedViolation: false, applicableLimits, violatedLimits, overrideApplied: false, capacity: after };
  if (policy.status === "observing") return { allowed: true, observedViolation: true, applicableLimits, violatedLimits, overrideApplied: false, capacity: after };
  const requestedIds = new Set(override?.limitIds ?? []);
  const canOverride = (actor.role === "manager" || actor.role === "admin") && violatedLimits.every((limit) => limit.allowOverride && requestedIds.has(limit.id));
  if (canOverride && !override?.reason.trim()) throw new KanbanError("OVERRIDE_REASON_REQUIRED", "A reason is required to override WIP limits.");
  if (canOverride) return { allowed: true, observedViolation: true, applicableLimits, violatedLimits, overrideApplied: true, capacity: after };
  throw new KanbanError("WIP_LIMIT_EXCEEDED", "The destination has no available WIP capacity.", { limits: violatedLimits });
}

function projectedIssue(issue: FlowIssue, toStateId: string): FlowIssue {
  return { ...issue, stateId: toStateId, blockedFromStateId: undefined };
}

export function evaluateTransition(input: {
  policy: KanbanPolicy;
  issue: FlowIssue;
  allIssues: FlowIssue[];
  toStateId: string;
  actor: TransitionActor;
  override?: WipOverrideRequest;
}): TransitionDecision {
  const { policy, issue, allIssues, toStateId, actor, override } = input;
  if (issue.workspaceId !== actor.workspaceId || (actor.role !== "admin" && !actor.teamIds.includes(issue.teamId))) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
  if (!isActivePolicy(policy)) return { allowed: true, observedViolation: false, applicableLimits: [], violatedLimits: [], overrideApplied: false };
  const before = capacitySnapshot(policy, allIssues);
  const projected = allIssues.map((candidate) => candidate.id === issue.id ? projectedIssue(candidate, toStateId) : candidate);
  const after = capacitySnapshot(policy, projected);
  const applicableLimits = after.limits.filter((limit) => {
    const beforeIssue = issueCountsForLimit(policy, issue, limit);
    const afterIssue = issueCountsForLimit(policy, projectedIssue(issue, toStateId), limit);
    return !beforeIssue && afterIssue;
  });
  const violatedLimits = applicableLimits.filter((afterLimit) => {
    const beforeLimit = before.limits.find((candidate) => candidate.id === afterLimit.id);
    return afterLimit.currentItems > afterLimit.maxItems && (beforeLimit?.currentItems ?? 0) <= afterLimit.currentItems;
  });
  if (!violatedLimits.length) return { allowed: true, observedViolation: false, applicableLimits, violatedLimits, overrideApplied: false };
  if (policy.status === "observing") return { allowed: true, observedViolation: true, applicableLimits, violatedLimits, overrideApplied: false };
  const requestedIds = new Set(override?.limitIds ?? []);
  const canOverride = (actor.role === "manager" || actor.role === "admin") && violatedLimits.every((limit) => limit.allowOverride && requestedIds.has(limit.id));
  if (canOverride && !override?.reason.trim()) throw new KanbanError("OVERRIDE_REASON_REQUIRED", "A reason is required to override WIP limits.");
  if (canOverride) return { allowed: true, observedViolation: true, applicableLimits, violatedLimits, overrideApplied: true };
  throw new KanbanError("WIP_LIMIT_EXCEEDED", "The destination has no available WIP capacity.", { limits: violatedLimits });
}

export function resolveSle(policy: KanbanPolicy, issue: Pick<FlowIssue, "classOfService">): KanbanSle {
  const sle = policy.serviceLevels.find((candidate) => candidate.classOfService === issue.classOfService) ?? policy.serviceLevels.find((candidate) => !candidate.classOfService);
  if (!sle) throw new KanbanError("SLE_NOT_CONFIGURED", "The workflow has no applicable service level expectation.");
  return sle;
}

export function evaluateSle(policy: KanbanPolicy, issue: FlowIssue, now = new Date()): SleEvaluation {
  if (!issue.committedAt || issue.deliveredAt) return { status: "unavailable", dataQuality: issue.dataQuality };
  const sle = resolveSle(policy, issue);
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - new Date(issue.committedAt).getTime()) / 1000));
  const progress = ageSeconds / sle.targetSeconds;
  return { status: progress >= 1 ? "breached" : progress >= 0.7 ? "warning" : "normal", ageSeconds, targetSeconds: sle.targetSeconds, probability: sle.probability, progress, dataQuality: issue.dataQuality };
}

export function recommendWipLimit(currentWip: number, dailyWip: number[]) {
  if (!dailyWip.length) return Math.max(1, currentWip);
  const sorted = [...dailyWip].sort((a, b) => a - b);
  const p85 = sorted[Math.max(0, Math.ceil(sorted.length * 0.85) - 1)];
  return Math.max(1, currentWip, p85);
}
