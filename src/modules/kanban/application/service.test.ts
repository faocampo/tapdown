import { beforeEach, describe, expect, it } from "vitest";
import { kanbanStore, resetKanbanStore } from "./demo-store";
import { KanbanApplicationService } from "./service";
import type { FlowIssue, TransitionActor } from "../domain/types";

const actor: TransitionActor = { userId: "manager", workspaceId: "workspace-curve", role: "manager", teamIds: ["team-web"] };

describe("Kanban application service", () => {
  beforeEach(() => resetKanbanStore());

  it("permits one of ten concurrent entries for one remaining slot", async () => {
    const service = new KanbanApplicationService();
    service.activateEnforcement("kanban-policy-development-v1", actor);
    const policy = kanbanStore.policies[0];
    const discovery = policy.limits.find((limit) => limit.id === "limit-discovery")!;
    discovery.maxItems = 1;
    const candidates: FlowIssue[] = Array.from({ length: 10 }, (_, index) => ({
      id: `candidate-${index}`, workspaceId: "workspace-curve", teamId: "team-web", workflowId: "wf-development", identifier: `WEB-${400 + index}`,
      title: `Candidate ${index}`, stateId: "dev-ready", classOfService: "standard", version: 1, currentStateEnteredAt: new Date().toISOString(), dataQuality: "exact",
    }));
    kanbanStore.issues.push(...candidates);
    const results = await Promise.allSettled(candidates.map((issue, index) => service.transition({ issueId: issue.id, toStateId: "dev-scoping", expectedVersion: 1 }, actor, `concurrency-${index}`)));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected" && result.reason.code === "WIP_LIMIT_EXCEEDED")).toHaveLength(9);
  });

  it("returns the original response for an idempotent retry", async () => {
    const service = new KanbanApplicationService();
    const first = await service.transition({ issueId: "issue-6", toStateId: "dev-scoping", expectedVersion: 1 }, actor, "same-request");
    const retry = await service.transition({ issueId: "issue-6", toStateId: "dev-scoping", expectedVersion: 1 }, actor, "same-request");
    expect(retry).toEqual(first);
    expect(kanbanStore.audits.filter((audit) => audit.payload.requestId === "same-request")).toHaveLength(1);
  });

  it("freezes a review metric snapshot when the review starts", () => {
    const service = new KanbanApplicationService();
    const review = service.createReview({ title: "Team review", scheduledAt: new Date().toISOString() }, actor);
    const started = service.startReview(review.id, "team-web", actor);
    expect(started.metricSnapshot).toBeDefined();
    expect(Object.isFrozen(started.metricSnapshot)).toBe(true);
    expect(started.startedAt).toBeTruthy();
  });
});
