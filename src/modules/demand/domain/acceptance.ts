export type AcceptanceWorkflowState = {
  id: string;
  position: number;
  category: "backlog" | "unstarted" | "started" | "completed" | "cancelled";
};

export function selectAcceptanceState(states: AcceptanceWorkflowState[], commitmentStateId?: string | null) {
  const ordered = [...states].sort((left, right) => left.position - right.position);
  const commitment = commitmentStateId ? ordered.find((state) => state.id === commitmentStateId) : undefined;
  if (commitmentStateId && !commitment) throw Object.assign(new Error("The workflow commitment state is unavailable."), { code: "KANBAN_POLICY_INVALID" });
  const candidates = ordered.filter((state) =>
    (state.category === "backlog" || state.category === "unstarted")
    && (!commitment || state.position < commitment.position)
  );
  const selected = candidates[0];
  if (!selected) throw Object.assign(new Error("The workflow has no pre-commitment state for accepted demand."), { code: "KANBAN_POLICY_INVALID" });
  return selected;
}

export function assertPreCommitmentState(states: AcceptanceWorkflowState[], stateId: string, commitmentStateId?: string | null) {
  const state = states.find((candidate) => candidate.id === stateId);
  if (!state) throw Object.assign(new Error("The linked issue state is unavailable in the demand workflow."), { code: "KANBAN_POLICY_INVALID" });
  const commitment = commitmentStateId ? states.find((candidate) => candidate.id === commitmentStateId) : undefined;
  if (commitmentStateId && !commitment) throw Object.assign(new Error("The workflow commitment state is unavailable."), { code: "KANBAN_POLICY_INVALID" });
  if (commitment && state.position >= commitment.position) throw Object.assign(new Error("Accepted demand can only link to pre-commitment work."), { code: "KANBAN_POLICY_INVALID" });
  return state;
}
