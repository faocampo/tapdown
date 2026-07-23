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
});
