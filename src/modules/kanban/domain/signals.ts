import type { ClassOfService } from "./types";

export interface SignalPolicy {
  id: string;
  version: number;
  commitmentStateId: string;
  deliveryStateId: string;
  states: Array<{ id: string; position: number }>;
  limits: Array<{ id: string; name: string; scope: "state" | "state_group" | "workflow" | "class_of_service"; maxItems: number; classOfService?: ClassOfService | null; stateIds: string[] }>;
  serviceLevels: Array<{ targetSeconds: number; classOfService?: ClassOfService | null }>;
}

export interface SignalIssue {
  id: string;
  teamId: string;
  identifier: string;
  stateId: string;
  blockedFromStateId?: string | null;
  classOfService: ClassOfService;
  dueDate?: Date | string | null;
  committedAt?: Date | string | null;
  deliveredAt?: Date | string | null;
  archivedAt?: Date | string | null;
}

export interface FlowSignal {
  teamId: string;
  issueId?: string;
  outcome: "wip_violation" | "fixed_date_risk" | "bottleneck";
  type: "wip_violation" | "fixed_date_risk" | "bottleneck";
  title: string;
  body: string;
  actionUrl: string;
  deduplicationKey: string;
}

function effectiveStateId(issue: SignalIssue) {
  return issue.blockedFromStateId ?? issue.stateId;
}

function isCommitted(policy: SignalPolicy, issue: SignalIssue) {
  if (issue.archivedAt || !issue.committedAt || issue.deliveredAt) return false;
  const commitment = policy.states.find((state) => state.id === policy.commitmentStateId);
  const delivery = policy.states.find((state) => state.id === policy.deliveryStateId);
  const current = policy.states.find((state) => state.id === effectiveStateId(issue));
  return Boolean(commitment && delivery && current && current.position >= commitment.position && current.position < delivery.position);
}

function appliesToLimit(policy: SignalPolicy, issue: SignalIssue, limit: SignalPolicy["limits"][number]) {
  if (!isCommitted(policy, issue)) return false;
  if (limit.classOfService && limit.classOfService !== issue.classOfService) return false;
  if (limit.scope === "workflow" || (limit.scope === "class_of_service" && !limit.stateIds.length)) return true;
  return limit.stateIds.includes(effectiveStateId(issue));
}

export function flowSignalWindow(now: Date) {
  const start = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  return start.toISOString();
}

export function evaluateAdditionalFlowSignals(input: { policy: SignalPolicy; issues: SignalIssue[]; now?: Date; windowKey?: string }): FlowSignal[] {
  const now = input.now ?? new Date();
  const windowKey = input.windowKey ?? flowSignalWindow(now);
  const { policy } = input;
  const signals: FlowSignal[] = [];
  const activeIssues = input.issues.filter((issue) => isCommitted(policy, issue));
  const unfinishedIssues = input.issues.filter((issue) => !issue.archivedAt && !issue.deliveredAt);

  for (const limit of policy.limits) {
    const matching = activeIssues.filter((issue) => appliesToLimit(policy, issue, limit));
    if (matching.length > limit.maxItems) {
      const issue = matching[0];
      signals.push({
        teamId: issue.teamId,
        issueId: issue.id,
        outcome: "wip_violation",
        type: "wip_violation",
        title: `${limit.name} WIP limit exceeded`,
        body: `${matching.length} items are counted against a limit of ${limit.maxItems}.`,
        actionUrl: `/w/curve/issues?selected=${issue.id}`,
        deduplicationKey: `hourly:wip:${policy.id}:${limit.id}:${windowKey}`,
      });
    } else if (matching.length === limit.maxItems && matching.length > 0 && limit.scope !== "workflow") {
      const issue = matching[0];
      signals.push({
        teamId: issue.teamId,
        issueId: issue.id,
        outcome: "bottleneck",
        type: "bottleneck",
        title: `${limit.name} is at capacity`,
        body: `The controlled area is at its ${limit.maxItems}-item capacity and may be a bottleneck.`,
        actionUrl: `/w/curve/issues?selected=${issue.id}`,
        deduplicationKey: `hourly:bottleneck:${policy.id}:${limit.id}:${windowKey}`,
      });
    }
  }

  const defaultSle = policy.serviceLevels.find((sle) => !sle.classOfService);
  for (const issue of unfinishedIssues) {
    if (issue.classOfService !== "fixed_date" || !issue.dueDate) continue;
    const sle = policy.serviceLevels.find((candidate) => candidate.classOfService === issue.classOfService) ?? defaultSle;
    if (!sle) continue;
    const latestResponsibleStart = new Date(new Date(issue.dueDate).getTime() - sle.targetSeconds * 1_000);
    if (now < latestResponsibleStart) continue;
    signals.push({
      teamId: issue.teamId,
      issueId: issue.id,
      outcome: "fixed_date_risk",
      type: "fixed_date_risk",
      title: `${issue.identifier} has reached its latest responsible start`,
      body: `The Fixed-Date SLE window started ${latestResponsibleStart.toISOString()}; delivery is due ${new Date(issue.dueDate).toISOString()}.`,
      actionUrl: `/w/curve/issues?selected=${issue.id}`,
      deduplicationKey: `hourly:fixed-date:${issue.id}:${policy.version}:${windowKey}`,
    });
  }
  return signals;
}
