import type { FlowIssue, KanbanPolicy } from "./types";

export const kanbanStates = [
  { id: "backlog", name: "Backlog", position: 0, category: "backlog" as const, color: "#8a8f98" },
  { id: "ready", name: "Ready", position: 1, category: "unstarted" as const, color: "#a78bfa" },
  { id: "development", name: "Development", position: 2, category: "started" as const, color: "#6366f1" },
  { id: "staging", name: "Staging", position: 3, category: "started" as const, color: "#f59e0b" },
  { id: "done", name: "Done", position: 4, category: "completed" as const, color: "#22c55e" },
];

export const kanbanPolicy: KanbanPolicy = {
  id: "policy-1", workspaceId: "workspace-1", workflowId: "workflow-1", version: 1, status: "enforced",
  unitOfValueName: "Issue", unitOfValueDescription: "A product delivery issue", workingAgreement: "Pull only when capacity exists.",
  commitmentStateId: "development", deliveryStateId: "done", states: kanbanStates,
  statePolicies: kanbanStates.map((state) => ({ stateId: state.id, flowKind: state.id === "done" ? "finished" : state.id === "backlog" || state.id === "ready" ? "queue" : "active", entryPolicy: "Ready to enter", exitPolicy: "Exit criteria met", pullPolicy: "Capacity exists", blockingPolicy: "Record a blocker", completionPolicy: "Reviewed" })),
  limits: [
    { id: "development-limit", name: "Development", scope: "state", stateIds: ["development"], maxItems: 2, allowOverride: true },
    { id: "delivery-system-limit", name: "Delivery system", scope: "state_group", stateIds: ["development", "staging"], maxItems: 3, allowOverride: true },
    { id: "expedite-limit", name: "Expedite", scope: "class_of_service", stateIds: ["development", "staging"], maxItems: 1, classOfService: "expedite", allowOverride: false },
  ],
  serviceLevels: [{ id: "default-sle", probability: 85, targetSeconds: 8 * 86_400 }, { id: "expedite-sle", probability: 90, targetSeconds: 2 * 86_400, classOfService: "expedite" }],
  classPolicies: [
    { key: "standard", name: "Standard", color: "#6366f1", description: "Normal delivery", enabled: true, managerOnly: false },
    { key: "fixed_date", name: "Fixed Date", color: "#f59e0b", description: "Date-sensitive", enabled: true, managerOnly: false },
    { key: "expedite", name: "Expedite", color: "#ef4444", description: "Immediate service", enabled: true, managerOnly: true },
    { key: "intangible", name: "Intangible", color: "#8b5cf6", description: "Improvement", enabled: true, managerOnly: false },
  ],
  createdAt: "2026-07-01T00:00:00.000Z", effectiveAt: "2026-07-02T00:00:00.000Z",
};

export function flowIssue(overrides: Partial<FlowIssue> = {}): FlowIssue {
  return {
    id: "issue-1", workspaceId: "workspace-1", teamId: "team-1", workflowId: "workflow-1", identifier: "WEB-1", title: "Issue",
    stateId: "ready", classOfService: "standard", version: 1, currentStateEnteredAt: "2026-07-01T00:00:00.000Z", dataQuality: "exact", ...overrides,
  };
}
