import type { StateCategory, WorkspaceRole } from "@/modules/work/domain/types";

export const KANBAN_POLICY_STATUSES = ["draft", "observing", "enforced", "retired"] as const;
export const KANBAN_FLOW_KINDS = ["queue", "active", "finished"] as const;
export const KANBAN_LIMIT_SCOPES = ["state", "state_group", "workflow", "class_of_service"] as const;
export const CLASSES_OF_SERVICE = ["standard", "fixed_date", "expedite", "intangible"] as const;

export type KanbanPolicyStatus = (typeof KANBAN_POLICY_STATUSES)[number];
export type KanbanFlowKind = (typeof KANBAN_FLOW_KINDS)[number];
export type KanbanLimitScope = (typeof KANBAN_LIMIT_SCOPES)[number];
export type ClassOfService = (typeof CLASSES_OF_SERVICE)[number];
export type SleStatus = "normal" | "warning" | "breached" | "unavailable";
export type DataQuality = "exact" | "estimated" | "unavailable";

export interface KanbanWorkflowState {
  id: string;
  name: string;
  position: number;
  category: StateCategory;
  color: string;
}

export interface KanbanStatePolicy {
  stateId: string;
  flowKind: KanbanFlowKind;
  entryPolicy: string;
  exitPolicy: string;
  pullPolicy: string;
  blockingPolicy: string;
  completionPolicy: string;
}

export interface KanbanWipLimit {
  id: string;
  name: string;
  scope: KanbanLimitScope;
  stateIds: string[];
  maxItems: number;
  classOfService?: ClassOfService;
  allowOverride: boolean;
}

export interface KanbanSle {
  id: string;
  probability: number;
  targetSeconds: number;
  classOfService?: ClassOfService;
}

export interface KanbanClassPolicy {
  key: ClassOfService;
  name: string;
  color: string;
  description: string;
  enabled: boolean;
  managerOnly: boolean;
  requiresDueDate?: boolean;
  inactivityThresholdSeconds?: number;
}

export interface KanbanPolicy {
  id: string;
  workspaceId: string;
  workflowId: string;
  version: number;
  status: KanbanPolicyStatus;
  unitOfValueName: string;
  unitOfValueDescription: string;
  workingAgreement: string;
  commitmentStateId: string;
  deliveryStateId: string;
  states: KanbanWorkflowState[];
  statePolicies: KanbanStatePolicy[];
  limits: KanbanWipLimit[];
  serviceLevels: KanbanSle[];
  classPolicies: KanbanClassPolicy[];
  createdAt: string;
  effectiveAt?: string;
}

export interface FlowIssue {
  id: string;
  workspaceId: string;
  teamId: string;
  workflowId: string;
  identifier: string;
  title: string;
  stateId: string;
  blockedFromStateId?: string;
  classOfService: ClassOfService;
  dueDate?: string;
  version: number;
  archivedAt?: string;
  currentStateEnteredAt: string;
  committedAt?: string;
  deliveredAt?: string;
  activeFlowRunId?: string;
  dataQuality: DataQuality;
}

export interface FlowRun {
  id: string;
  issueId: string;
  workflowId: string;
  policyId: string;
  sequence: number;
  committedAt: string;
  deliveredAt?: string;
  cancelledAt?: string;
  isRework: boolean;
  classOfService: ClassOfService;
  blockedSeconds: number;
  dataQuality: DataQuality;
}

export interface CapacityLimitSnapshot extends KanbanWipLimit {
  currentItems: number;
  remaining: number;
  violated: boolean;
  observing: boolean;
}

export interface CapacitySnapshot {
  policyId: string;
  policyVersion: number;
  policyStatus: KanbanPolicyStatus;
  wip: number;
  limits: CapacityLimitSnapshot[];
}

export interface WipOverrideRequest {
  limitIds: string[];
  reason: string;
}

export interface TransitionCommand {
  issueId: string;
  toStateId: string;
  expectedVersion: number;
  reason?: string;
  override?: WipOverrideRequest;
  /** Server-derived metadata used only by the governed replenishment pull. */
  replenishment?: { rank: number };
}

export interface TransitionActor {
  userId: string;
  workspaceId: string;
  role: WorkspaceRole;
  teamIds: string[];
  teamRoles?: Record<string, WorkspaceRole>;
}

export interface TransitionDecision {
  allowed: boolean;
  observedViolation: boolean;
  applicableLimits: CapacityLimitSnapshot[];
  violatedLimits: CapacityLimitSnapshot[];
  overrideApplied: boolean;
}

export interface SleEvaluation {
  status: SleStatus;
  ageSeconds?: number;
  targetSeconds?: number;
  probability?: number;
  progress?: number;
  dataQuality: DataQuality;
}

export interface FlowMetricSample {
  issueId: string;
  teamId: string;
  workflowId: string;
  classOfService: ClassOfService;
  committedAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  blockedSeconds: number;
  activeSeconds: number;
  dataQuality: DataQuality;
}

export interface FlowMetrics {
  wip: number;
  throughput: number;
  workItemAgesSeconds: number[];
  cycleTimesSeconds: number[];
  blockedSeconds: number;
  activeSeconds: number;
  flowEfficiency: number | null;
  percentiles: Record<"p50" | "p70" | "p85" | "p95", number | null>;
  dataQuality: { exact: number; estimated: number; unavailable: number };
  daily: DailyFlowMetric[];
  cumulativeFlow: CumulativeFlowMetric[];
}

export interface FlowMetricExclusions {
  estimatedHistory: number;
  unavailableHistory: number;
  cancelledRuns: number;
  cycleTimePolicy: string;
  forecastPolicy: string;
}

export interface FlowMetricSource {
  datasetVersion: string;
  sourceWatermark: string | null;
  exclusions: FlowMetricExclusions;
}

export interface DailyFlowMetric {
  date: string;
  wip: number;
  arrivals: number;
  commitments: number;
  deliveries: number;
  cancellations: number;
  blockedItems: number;
  blockedSeconds: number;
  dataQuality: DataQuality;
}

export interface CumulativeFlowMetric {
  date: string;
  states: Array<{ stateId: string; wip: number }>;
  totalWip: number;
  dataQuality: DataQuality;
}

export interface DailyThroughput {
  date: string;
  delivered: number;
}

export interface ForecastResult {
  mode: "items_by_date" | "date_for_items";
  sampleSize: number;
  simulations: number;
  historyDays: number;
  percentiles: Record<"p50" | "p70" | "p85" | "p95", number | string>;
  generatedAt: string;
  seed: number;
}

export interface ReplenishmentCandidate extends FlowIssue {
  replenishmentRank: number;
  expectedValue?: number;
  risk?: number;
  dependencyReady: boolean;
}

export interface KanbanReview {
  id: string;
  type: "team_kanban" | "replenishment" | "delivery_planning" | "service_delivery" | "operations" | "risk";
  teamId?: string;
  workflowId?: string;
  title: string;
  scheduledAt: string;
  startedAt?: string;
  completedAt?: string;
  agenda: string[];
  metricSnapshot?: FlowMetrics;
  decisions: KanbanDecision[];
}

export interface KanbanDecision {
  id: string;
  summary: string;
  ownerId: string;
  dueAt?: string;
  completedAt?: string;
}

export interface KanbanExperiment {
  id: string;
  title: string;
  problem: string;
  hypothesis: string;
  baseline: Record<string, number>;
  target: Record<string, number>;
  status: "draft" | "running" | "concluded" | "adopted" | "reverted";
  ownerId: string;
  startAt?: string;
  reviewAt: string;
  conclusion?: string;
  policyId?: string;
}
