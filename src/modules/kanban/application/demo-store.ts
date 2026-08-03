import { developmentWorkflow, seedIssues, teams } from "@/modules/work/infrastructure/seed";
import type { FlowIssue, FlowMetricSample, FlowRun, KanbanExperiment, KanbanPolicy, KanbanReview } from "../domain/types";

const WORKSPACE_ID = "workspace-curve";
const now = Date.now();

const classPolicies = [
  { key: "standard" as const, name: "Standard", color: "#6366f1", description: "Queue-based service ordered by replenishment rank.", enabled: true, managerOnly: false },
  { key: "fixed_date" as const, name: "Fixed Date", color: "#f59e0b", description: "Date-sensitive work ordered by latest responsible start.", enabled: true, managerOnly: false },
  { key: "expedite" as const, name: "Expedite", color: "#dc2626", description: "Urgent work selected by a manager.", enabled: true, managerOnly: true },
  { key: "intangible" as const, name: "Intangible", color: "#0d9488", description: "Improvement work without a required date.", enabled: true, managerOnly: false },
];

function defaultPolicy(): KanbanPolicy {
  return {
    id: "kanban-policy-development-v1", workspaceId: WORKSPACE_ID, workflowId: developmentWorkflow.id, version: 1, status: "observing",
    unitOfValueName: "Issue", unitOfValueDescription: "A customer or product outcome represented by one issue.",
    commitmentStateId: "dev-scoping", deliveryStateId: "dev-done",
    workingAgreement: "Pull the oldest eligible item when capacity is available. Make blocked work visible and resolve it collaboratively.",
    states: developmentWorkflow.states,
    statePolicies: developmentWorkflow.states.map((state) => ({
      stateId: state.id, flowKind: state.category === "completed" ? "finished" : state.position < 2 ? "queue" : "active",
      entryPolicy: state.position < 2 ? "Demand is understood and owned." : "The previous state exit policy is satisfied.",
      exitPolicy: state.category === "completed" ? "Outcome is accepted and evidence is linked." : "State-specific work is complete.",
      pullPolicy: "Pull only when the destination has capacity and entry criteria are satisfied.",
      blockingPolicy: "Record category, owner, expected resolution, and escalation time.", completionPolicy: "Update evidence and notify affected collaborators.",
    })),
    limits: [
      { id: "limit-discovery", name: "Discovery", scope: "state_group", stateIds: ["dev-scoping", "dev-design"], maxItems: 3, allowOverride: true },
      { id: "limit-development", name: "Development", scope: "state", stateIds: ["dev-development"], maxItems: 2, allowOverride: true },
      { id: "limit-validation", name: "Validation", scope: "state_group", stateIds: ["dev-staging", "dev-monitoring"], maxItems: 2, allowOverride: true },
      { id: "limit-workflow", name: "Workflow", scope: "workflow", stateIds: [], maxItems: 6, allowOverride: true },
      { id: "limit-expedite", name: "Expedite", scope: "class_of_service", stateIds: [], maxItems: 1, classOfService: "expedite", allowOverride: false },
    ],
    serviceLevels: [{ id: "sle-default", probability: 85, targetSeconds: 8 * 86_400 }], classPolicies,
    createdAt: new Date(now - 7 * 86_400_000).toISOString(), effectiveAt: new Date(now - 6 * 86_400_000).toISOString(),
  };
}

function initialIssueState(): FlowIssue[] {
  return seedIssues.map((issue, index) => {
    const state = developmentWorkflow.states.find((candidate) => candidate.id === issue.stateId)!;
    const committed = state.position >= 2 && state.position < 7;
    return {
      id: issue.id, workspaceId: WORKSPACE_ID, teamId: issue.teamId, workflowId: developmentWorkflow.id,
      identifier: issue.identifier, title: issue.title, stateId: issue.stateId,
      blockedFromStateId: issue.stateId === "dev-blocked" ? "dev-development" : undefined,
      classOfService: index === 0 ? "fixed_date" : index === 3 ? "expedite" : index === 10 ? "intangible" : "standard",
      dueDate: issue.dueDate, version: 1, currentStateEnteredAt: issue.updatedAt,
      committedAt: committed || issue.stateId === "dev-blocked" ? new Date(new Date(issue.createdAt).getTime() + 86_400_000).toISOString() : undefined,
      deliveredAt: issue.stateId === "dev-done" ? issue.updatedAt : undefined,
      activeFlowRunId: committed || issue.stateId === "dev-blocked" ? `run-${issue.id}-1` : undefined, dataQuality: "estimated",
    };
  });
}

export interface KanbanAuditRecord { id: string; eventType: string; actorId: string; issueId?: string; payload: Record<string, unknown>; createdAt: string }
export interface KanbanOutboxRecord { id: string; eventType: string; aggregateId: string; payload: Record<string, unknown>; status: "pending" | "completed"; createdAt: string }

interface DemoStore {
  policies: KanbanPolicy[]; issues: FlowIssue[]; flowRuns: FlowRun[]; metricSamples: FlowMetricSample[];
  audits: KanbanAuditRecord[]; outbox: KanbanOutboxRecord[]; reviews: KanbanReview[]; experiments: KanbanExperiment[]; cadences: Array<Record<string, unknown>>;
  transitionResponses: Map<string, unknown>;
}

declare global { var __curveKanbanStore: DemoStore | undefined }

export const kanbanStore: DemoStore = globalThis.__curveKanbanStore ?? {
  policies: [defaultPolicy()], issues: initialIssueState(),
  flowRuns: [],
  metricSamples: Array.from({ length: 24 }, (_, index) => ({
    issueId: `historical-${index}`, teamId: teams[index % teams.length].id, workflowId: developmentWorkflow.id, classOfService: "standard" as const,
    committedAt: new Date(now - (40 - index) * 86_400_000).toISOString(), deliveredAt: new Date(now - (37 - index) * 86_400_000).toISOString(),
    blockedSeconds: index % 4 === 0 ? 7_200 : 0, activeSeconds: 2 * 86_400, dataQuality: "exact" as const,
  })),
  audits: [], outbox: [], reviews: [], experiments: [], cadences: [], transitionResponses: new Map(),
};

export const demoWorkflow = developmentWorkflow;
export const demoSeedIssues = seedIssues;

if (process.env.NODE_ENV !== "production") globalThis.__curveKanbanStore = kanbanStore;

export function resetKanbanStore() {
  kanbanStore.policies.splice(0, kanbanStore.policies.length, defaultPolicy());
  kanbanStore.issues.splice(0, kanbanStore.issues.length, ...initialIssueState());
  kanbanStore.flowRuns.splice(0); kanbanStore.audits.splice(0); kanbanStore.outbox.splice(0); kanbanStore.reviews.splice(0); kanbanStore.experiments.splice(0); kanbanStore.cadences.splice(0);
  kanbanStore.transitionResponses.clear();
}
