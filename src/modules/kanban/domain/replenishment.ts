import type { ReplenishmentCandidate } from "./types";

const classOrder = { expedite: 0, fixed_date: 1, standard: 2, intangible: 3 } as const;

export function compareReplenishmentCandidates(left: ReplenishmentCandidate, right: ReplenishmentCandidate, now = new Date()) {
  const classDifference = classOrder[left.classOfService] - classOrder[right.classOfService];
  if (classDifference) return classDifference;
  if (left.classOfService === "fixed_date") {
    const leftDue = left.dueDate ? new Date(left.dueDate).getTime() : Number.POSITIVE_INFINITY;
    const rightDue = right.dueDate ? new Date(right.dueDate).getTime() : Number.POSITIVE_INFINITY;
    if (leftDue !== rightDue) return leftDue - rightDue;
  }
  if (left.dependencyReady !== right.dependencyReady) return left.dependencyReady ? -1 : 1;
  if (left.replenishmentRank !== right.replenishmentRank) return left.replenishmentRank - right.replenishmentRank;
  const leftAge = now.getTime() - new Date(left.currentStateEnteredAt).getTime();
  const rightAge = now.getTime() - new Date(right.currentStateEnteredAt).getTime();
  return rightAge - leftAge;
}

export function rankReplenishment(candidates: ReplenishmentCandidate[], now = new Date()) {
  return [...candidates].sort((left, right) => compareReplenishmentCandidates(left, right, now));
}
