import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));

import { getPrisma } from "@/lib/db";
import { assertActiveWorkspaceMembers, PostgresKanbanRepository } from "./postgres-repository";

describe("tenant-scoped Kanban references", () => {
  it("accepts only active members from the requested workspace", async () => {
    const client = { membership: { findMany: vi.fn().mockResolvedValue([{ userId: "user-a" }, { userId: "user-b" }]) } };
    await expect(assertActiveWorkspaceMembers(client, "workspace-a", ["user-a", "user-b", "user-a"], "Cadence participants")).resolves.toBeUndefined();
    expect(client.membership.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "workspace-a", userId: { in: ["user-a", "user-b"] }, status: "active" },
      select: { userId: true },
    });
  });

  it("rejects a participant or owner outside the workspace", async () => {
    const client = { membership: { findMany: vi.fn().mockResolvedValue([{ userId: "user-a" }]) } };
    await expect(assertActiveWorkspaceMembers(client, "workspace-a", ["user-a", "user-b"], "Experiment owner")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("Kanban query budgets", () => {
  const actor = { userId: "user-a", workspaceId: "workspace-a", role: "admin" as const, teamIds: ["team-a"] };

  it("rejects an oversized board before loading every issue row", async () => {
    const client = {
      team: { findFirst: vi.fn().mockResolvedValue({ id: "team-a", workspaceId: "workspace-a", workflowId: "workflow-a" }) },
      kanbanPolicy: { findFirst: vi.fn().mockResolvedValue({ id: "policy-a", workspaceId: "workspace-a", workflowId: "workflow-a", version: 1, status: "observing", unitOfValueName: "Issue", unitOfValueDescription: "", workingAgreement: "Pull deliberately.", commitmentStateId: "state-a", deliveryStateId: "state-d", createdAt: new Date(), workflow: { states: [{ id: "state-a", name: "Doing", position: 1, category: "started", color: "#000" }, { id: "state-d", name: "Done", position: 2, category: "completed", color: "#000" }] }, statePolicies: [], limits: [], sles: [{ id: "sle-a", targetProbability: 85, targetSeconds: 691_200, classOfService: null }], classPolicies: [] }) },
      issue: { count: vi.fn().mockResolvedValue(10_001), findMany: vi.fn() },
    };
    vi.mocked(getPrisma).mockReturnValue(client as never);
    await expect(new PostgresKanbanRepository().getBoard("team-a", actor)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(client.issue.findMany).not.toHaveBeenCalled();
  });

  it("rejects an oversized metric interval before loading flow runs", async () => {
    const client = {
      team: { findFirst: vi.fn().mockResolvedValue({ id: "team-a", workflowId: "workflow-a" }) },
      issueFlowRun: { count: vi.fn().mockResolvedValue(50_001), findMany: vi.fn() },
      issue: { findMany: vi.fn() },
    };
    vi.mocked(getPrisma).mockReturnValue(client as never);
    await expect(new PostgresKanbanRepository().getMetrics("team-a", actor)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(client.issueFlowRun.findMany).not.toHaveBeenCalled();
  });

  it("records legacy transitions in the ledger, activity, and outbox atomically", async () => {
    const issue = {
      id: "issue-a", workspaceId: "workspace-a", teamId: "team-a", stateId: "state-a", identifier: "ENG-1", title: "Legacy issue",
      classOfService: "standard", dueDate: null, version: 4, archivedAt: null, currentStateEnteredAt: new Date("2026-07-20T00:00:00Z"),
      committedAt: null, deliveredAt: null, activeFlowRunId: null, blockedFromStateId: null, team: { workflowId: "workflow-a" },
    };
    const updated = { ...issue, stateId: "state-b", version: 5, currentStateEnteredAt: new Date("2026-07-22T00:00:00Z") };
    const client = {
      $transaction: vi.fn(async (callback: (tx: typeof client) => Promise<unknown>) => callback(client)),
      $queryRaw: vi.fn().mockResolvedValue([]),
      issue: { findFirst: vi.fn().mockResolvedValue(issue), update: vi.fn().mockResolvedValue(updated) },
      workflowTransition: { findUnique: vi.fn().mockResolvedValue({ id: "transition-a" }) },
      issueStateTransition: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      activity: { create: vi.fn().mockResolvedValue({}) },
      auditEvent: { create: vi.fn().mockResolvedValue({}) },
      outboxEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.mocked(getPrisma).mockReturnValue(client as never);
    const result = await new PostgresKanbanRepository().transitionLegacy({ issueId: issue.id, toStateId: "state-b", expectedVersion: 4, reason: "Keep legacy mode auditable." }, actor, "request-legacy");
    expect(result.issue.stateId).toBe("state-b");
    expect(client.issue.findFirst).toHaveBeenCalledWith({
      where: { id: issue.id, workspaceId: actor.workspaceId },
      include: { team: { select: { workflowId: true } } },
    });
    expect(String(client.$queryRaw.mock.calls[0]?.[0])).toContain("workspace_id");
    expect(client.issueStateTransition.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ flowRunId: null, requestId: "request-legacy", fromStateId: "state-a", toStateId: "state-b" }) }));
    expect(client.activity.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "issue.transitioned.legacy", requestId: "request-legacy" }) }));
    expect(client.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "issue.transitioned.legacy", resourceId: issue.id, requestId: "request-legacy" }) }));
    expect(client.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "kanban.issue.transitioned", deduplicationKey: "transition:request-legacy", payload: expect.objectContaining({ correlationId: "request-legacy", requestId: "request-legacy", actorId: actor.userId, issueId: issue.id, teamId: issue.teamId, workflowId: "workflow-a" }) }) }));
    client.issueStateTransition.findUnique.mockResolvedValueOnce({ issue: updated });
    await expect(new PostgresKanbanRepository().transitionLegacy({ issueId: issue.id, toStateId: "state-b", expectedVersion: 4 }, actor, "request-legacy")).resolves.toMatchObject({ idempotentReplay: true, issue: { stateId: "state-b" } });
  });

  it("keeps the canonical transition boundary auditable when no policy is published", async () => {
    const issue = {
      id: "issue-b", workspaceId: "workspace-a", teamId: "team-a", stateId: "state-a", identifier: "ENG-2", title: "Unconfigured flow issue",
      classOfService: "standard", dueDate: null, version: 1, archivedAt: null, currentStateEnteredAt: new Date("2026-07-20T00:00:00Z"),
      committedAt: null, deliveredAt: null, activeFlowRunId: null, blockedFromStateId: null, team: { workflowId: "workflow-a" },
    };
    const updated = { ...issue, stateId: "state-b", version: 2, currentStateEnteredAt: new Date("2026-07-22T00:00:00Z") };
    const client = {
      $transaction: vi.fn(async (callback: (tx: typeof client) => Promise<unknown>) => callback(client)),
      $queryRaw: vi.fn().mockResolvedValue([]),
      issue: { findFirst: vi.fn().mockResolvedValue(issue), update: vi.fn().mockResolvedValue(updated) },
      workflowTransition: { findUnique: vi.fn().mockResolvedValue({ id: "transition-b" }) },
      kanbanPolicy: { findFirst: vi.fn().mockResolvedValue(null) },
      issueStateTransition: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      activity: { create: vi.fn().mockResolvedValue({}) },
      auditEvent: { create: vi.fn().mockResolvedValue({}) },
      outboxEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.mocked(getPrisma).mockReturnValue(client as never);
    const result = await new PostgresKanbanRepository().transition({ issueId: issue.id, toStateId: "state-b", expectedVersion: 1, reason: "Record the unconfigured transition." }, actor, "request-no-policy");
    expect(result.issue.stateId).toBe("state-b");
    expect(client.issue.findFirst).toHaveBeenCalledWith({
      where: { id: issue.id, workspaceId: actor.workspaceId },
      include: { team: { select: { workflowId: true } } },
    });
    expect(String(client.$queryRaw.mock.calls[0]?.[0])).toContain("workspace_id");
    expect(client.issueStateTransition.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ flowRunId: null, requestId: "request-no-policy" }) }));
    expect(client.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "issue.transitioned.legacy", resourceId: issue.id, requestId: "request-no-policy" }) }));
    expect(client.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ deduplicationKey: "transition:request-no-policy", payload: expect.objectContaining({ correlationId: "request-no-policy", requestId: "request-no-policy", actorId: actor.userId, issueId: issue.id, teamId: issue.teamId, workflowId: "workflow-a" }) }) }));
  });

  it("aborts the command before delivery and replay evidence when audit persistence fails", async () => {
    const issue = {
      id: "issue-c", workspaceId: "workspace-a", teamId: "team-a", stateId: "state-a", identifier: "ENG-3", title: "Atomic issue",
      classOfService: "standard", dueDate: null, version: 1, archivedAt: null, currentStateEnteredAt: new Date("2026-07-20T00:00:00Z"),
      committedAt: null, deliveredAt: null, activeFlowRunId: null, blockedFromStateId: null, team: { workflowId: "workflow-a" },
    };
    const client = {
      $transaction: vi.fn(async (callback: (tx: typeof client) => Promise<unknown>) => callback(client)),
      $queryRaw: vi.fn().mockResolvedValue([]),
      issue: { findFirst: vi.fn().mockResolvedValue(issue), update: vi.fn().mockResolvedValue({ ...issue, stateId: "state-b", version: 2 }) },
      workflowTransition: { findUnique: vi.fn().mockResolvedValue({ id: "transition-c" }) },
      issueStateTransition: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      activity: { create: vi.fn().mockResolvedValue({}) },
      auditEvent: { create: vi.fn().mockRejectedValue(new Error("audit storage unavailable")) },
      outboxEvent: { create: vi.fn().mockResolvedValue({}) },
      idempotencyKey: { create: vi.fn().mockResolvedValue({}) },
    };
    vi.mocked(getPrisma).mockReturnValue(client as never);
    await expect(new PostgresKanbanRepository().transitionLegacy({
      issueId: issue.id,
      toStateId: "state-b",
      expectedVersion: 1,
    }, actor, "request-audit-failure")).rejects.toThrow("audit storage unavailable");
    expect(client.outboxEvent.create).not.toHaveBeenCalled();
    expect(client.idempotencyKey.create).not.toHaveBeenCalled();
  });

  it("fails closed before loading a transition target from another workspace", async () => {
    const client = {
      $transaction: vi.fn(async (callback: (tx: typeof client) => Promise<unknown>) => callback(client)),
      $queryRaw: vi.fn().mockResolvedValue([]),
      issue: { findFirst: vi.fn().mockResolvedValue(null) },
      issueStateTransition: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    vi.mocked(getPrisma).mockReturnValue(client as never);
    await expect(new PostgresKanbanRepository().transition({
      issueId: "issue-in-another-workspace",
      toStateId: "state-b",
      expectedVersion: 1,
    }, actor, "request-cross-workspace")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(client.issue.findFirst).toHaveBeenCalledWith({
      where: { id: "issue-in-another-workspace", workspaceId: actor.workspaceId },
      include: { team: { select: { workflowId: true } } },
    });
  });
});
