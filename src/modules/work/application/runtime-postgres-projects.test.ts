import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";

const database = vi.hoisted(() => {
  const tx = {
    team: { findFirst: vi.fn() },
    membership: { findMany: vi.fn() },
    initiative: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    project: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    projectMilestone: { findMany: vi.fn() },
    projectRisk: { findMany: vi.fn() },
    projectDecision: { findMany: vi.fn() },
    projectUpdate: { create: vi.fn() },
    activity: { create: vi.fn() },
    auditEvent: { create: vi.fn() },
    outboxEvent: { create: vi.fn() },
    idempotencyKey: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const client = {
    ...tx,
    $transaction: vi.fn(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  return { client, tx };
});

vi.mock("@/lib/db", () => ({ getPrisma: () => database.client }));
vi.mock("@/lib/idempotency", () => ({
  findValidIdempotencyReplay: vi.fn().mockResolvedValue(null),
  idempotencyRetentionUntil: () => new Date("2026-07-24T00:00:00.000Z"),
}));

import { workRuntime } from "./runtime";

const member: TransitionActor = {
  userId: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  role: "member",
  teamIds: ["33333333-3333-4333-8333-333333333333"],
};

const manager: TransitionActor = {
  ...member,
  role: "manager",
  teamRoles: { "33333333-3333-4333-8333-333333333333": "manager" },
};

const admin: TransitionActor = {
  ...member,
  role: "admin",
};

const projectRow = {
  id: "44444444-4444-4444-8444-444444444444",
  version: 1,
  teamId: "33333333-3333-4333-8333-333333333333",
  initiativeId: null,
  name: "Canonical project",
  description: { text: "Persisted description" },
  state: "active",
  health: "on_track",
  startDate: new Date("2026-07-01T00:00:00.000Z"),
  targetDate: new Date("2026-09-01T00:00:00.000Z"),
  progressMode: "automatic",
  manualProgress: null,
  computedProgress: 12,
  updatedAt: new Date("2026-07-23T00:00:00.000Z"),
};

describe("persistent project and initiative runtime", () => {
  beforeEach(() => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    vi.clearAllMocks();
    database.client.$transaction.mockImplementation(async (callback: (value: typeof database.tx) => Promise<unknown>) => callback(database.tx));
    database.tx.project.findMany.mockResolvedValue([]);
    database.tx.initiative.findMany.mockResolvedValue([]);
    database.tx.membership.findMany.mockResolvedValue([]);
    database.tx.projectMilestone.findMany.mockResolvedValue([]);
    database.tx.projectRisk.findMany.mockResolvedValue([]);
    database.tx.projectDecision.findMany.mockResolvedValue([]);
    database.tx.activity.create.mockResolvedValue({});
    database.tx.auditEvent.create.mockResolvedValue({});
    database.tx.outboxEvent.create.mockResolvedValue({});
    database.tx.idempotencyKey.create.mockResolvedValue({});
  });

  it("scopes project and initiative list queries to the actor workspace and teams", async () => {
    await workRuntime.listProjects(member, { pageSize: 25 });
    expect(database.tx.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId: member.workspaceId,
        archivedAt: null,
        teamId: { in: member.teamIds },
      },
      take: 26,
    }));

    await workRuntime.listInitiatives(member, { pageSize: 25 });
    expect(database.tx.initiative.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId: member.workspaceId,
        archivedAt: null,
        projects: {
          some: {
            workspaceId: member.workspaceId,
            archivedAt: null,
            teamId: { in: member.teamIds },
          },
        },
      },
      take: 26,
    }));
  });

  it("returns a canonical project and writes activity, audit, outbox, and replay evidence atomically", async () => {
    database.tx.team.findFirst.mockResolvedValue({ id: manager.teamIds[0] });
    database.tx.project.create.mockResolvedValue(projectRow);

    const result = await workRuntime.createProject(manager, {
      teamId: manager.teamIds[0],
      workflowId: "55555555-5555-4555-8555-555555555555",
      name: "Canonical project",
      description: "Persisted description",
      state: "active",
      startDate: "2026-07-01",
      targetDate: "2026-09-01",
    }, "request-project", "scoped-key");

    expect(result).toMatchObject({
      id: projectRow.id,
      version: 1,
      summary: "Persisted description",
      progress: 12,
      startDate: "2026-07-01",
      targetDate: "2026-09-01",
    });
    expect(database.tx.project.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        startDate: new Date("2026-07-01T00:00:00.000Z"),
        targetDate: new Date("2026-09-01T00:00:00.000Z"),
      }),
    }));
    expect(database.tx.activity.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "project.created", requestId: "request-project" }) }));
    expect(database.tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "project.created", resourceId: projectRow.id, requestId: "request-project" }) }));
    expect(database.tx.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "project.created", aggregateId: projectRow.id }) }));
    expect(database.tx.idempotencyKey.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ keyHash: "scoped-key", response: expect.objectContaining({ id: projectRow.id, summary: "Persisted description" }) }) }));
  });

  it("does not enqueue or persist replay evidence after audit storage fails", async () => {
    database.tx.team.findFirst.mockResolvedValue({ id: manager.teamIds[0] });
    database.tx.project.create.mockResolvedValue(projectRow);
    database.tx.auditEvent.create.mockRejectedValueOnce(new Error("audit unavailable"));

    await expect(workRuntime.createProject(manager, {
      teamId: manager.teamIds[0],
      workflowId: "55555555-5555-4555-8555-555555555555",
      name: "Canonical project",
    }, "request-failure", "scoped-failure")).rejects.toThrow("audit unavailable");

    expect(database.tx.outboxEvent.create).not.toHaveBeenCalled();
    expect(database.tx.idempotencyKey.create).not.toHaveBeenCalled();
  });

  it("fails closed for an unauthorized project without writing side effects", async () => {
    database.tx.project.findFirst.mockResolvedValue(null);

    await expect(workRuntime.updateProject(member, projectRow.id, 1, { name: "Hidden change" }, "request-hidden")).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(database.tx.project.update).not.toHaveBeenCalled();
    expect(database.tx.activity.create).not.toHaveBeenCalled();
    expect(database.tx.auditEvent.create).not.toHaveBeenCalled();
    expect(database.tx.outboxEvent.create).not.toHaveBeenCalled();
    expect(database.tx.idempotencyKey.create).not.toHaveBeenCalled();
    expect(database.tx.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: projectRow.id,
        workspaceId: member.workspaceId,
        teamId: { in: member.teamIds },
      }),
    }));
  });

  it("rejects an unavailable initiative relationship before creating a project", async () => {
    database.tx.team.findFirst.mockResolvedValue({ id: manager.teamIds[0] });
    database.tx.initiative.findFirst.mockResolvedValue(null);

    await expect(workRuntime.createProject(manager, {
      teamId: manager.teamIds[0],
      workflowId: "55555555-5555-4555-8555-555555555555",
      initiativeId: "66666666-6666-4666-8666-666666666666",
      name: "Invalid relationship",
    }, "request-invalid-relationship")).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(database.tx.project.create).not.toHaveBeenCalled();
    expect(database.tx.auditEvent.create).not.toHaveBeenCalled();
    expect(database.tx.outboxEvent.create).not.toHaveBeenCalled();
  });

  it("restores an archived project and rejects unrelated updates while archived", async () => {
    database.tx.project.findFirst.mockResolvedValue({ ...projectRow, version: 2, archivedAt: new Date("2026-07-22T00:00:00.000Z") });

    await expect(workRuntime.updateProject(manager, projectRow.id, 2, { name: "Hidden change" }, "request-archived-project")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(database.tx.project.update).not.toHaveBeenCalled();

    database.tx.project.update.mockResolvedValue({ ...projectRow, version: 3 });
    const restored = await workRuntime.updateProject(manager, projectRow.id, 2, { archived: false }, "request-restore-project");
    expect(restored.version).toBe(3);
    expect(database.tx.project.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ archivedAt: null, version: { increment: 1 } }),
    }));
  });

  it("restores an archived initiative and rejects unrelated updates while archived", async () => {
    const initiativeRow = {
      id: "77777777-7777-4777-8777-777777777777",
      version: 2,
      name: "Archived initiative",
      description: { text: "Archived" },
      state: "planned",
      startDate: null,
      targetDate: null,
      progressMode: "automatic",
      manualProgress: null,
      computedProgress: 0,
      updatedAt: new Date("2026-07-23T00:00:00.000Z"),
      archivedAt: new Date("2026-07-22T00:00:00.000Z"),
      projects: [],
    };
    database.tx.initiative.findFirst.mockResolvedValue(initiativeRow);

    await expect(workRuntime.updateInitiative(admin, initiativeRow.id, 2, { name: "Hidden change" }, "request-archived-initiative")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(database.tx.initiative.update).not.toHaveBeenCalled();

    database.tx.initiative.update.mockResolvedValue({ ...initiativeRow, version: 3, archivedAt: null });
    const restored = await workRuntime.updateInitiative(admin, initiativeRow.id, 2, { archived: false }, "request-restore-initiative");
    expect(restored.version).toBe(3);
    expect(database.tx.initiative.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ archivedAt: null, version: { increment: 1 } }),
    }));
  });

  it("requires workspace administration for initiative mutations", async () => {
    await expect(workRuntime.createInitiative(manager, { name: "Workspace initiative" }, "request-manager")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(workRuntime.updateInitiative(manager, "initiative-a", 1, { name: "Changed" }, "request-manager")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("persists initiative date-only fields as canonical dates", async () => {
    const initiativeRow = {
      id: "77777777-7777-4777-8777-777777777777",
      version: 1,
      name: "Canonical initiative",
      description: { text: "Date-only initiative" },
      state: "active",
      startDate: new Date("2026-07-01T00:00:00.000Z"),
      targetDate: new Date("2026-09-01T00:00:00.000Z"),
      progressMode: "automatic",
      manualProgress: null,
      computedProgress: 20,
      updatedAt: new Date("2026-07-23T00:00:00.000Z"),
      projects: [],
    };
    database.tx.initiative.create.mockResolvedValue(initiativeRow);

    const result = await workRuntime.createInitiative(admin, {
      name: "Canonical initiative",
      description: "Date-only initiative",
      state: "active",
      startDate: "2026-07-01",
      targetDate: "2026-09-01",
    }, "request-initiative", "initiative-key");

    expect(result).toMatchObject({ startDate: "2026-07-01", targetDate: "2026-09-01" });
    expect(database.tx.initiative.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        startDate: new Date("2026-07-01T00:00:00.000Z"),
        targetDate: new Date("2026-09-01T00:00:00.000Z"),
      }),
    }));
  });

  it("freezes a canonical project update and its health transition atomically", async () => {
    const ownerId = "88888888-8888-4888-8888-888888888888";
    database.tx.project.findFirst.mockResolvedValue({
      ...projectRow,
      issues: [{
        id: "99999999-9999-4999-8999-999999999999",
        stateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        version: 3,
        updatedAt: new Date("2026-07-23T10:00:00.000Z"),
        blockedFromStateId: null,
        state: { category: "completed" },
      }],
    });
    database.tx.membership.findMany.mockResolvedValue([{ userId: ownerId }]);
    database.tx.projectMilestone.findMany.mockResolvedValue([{ id: "milestone-1", name: "Beta", status: "planned" }]);
    database.tx.projectRisk.findMany.mockResolvedValue([{ id: "risk-1", title: "Capacity", status: "open" }]);
    database.tx.projectDecision.findMany.mockResolvedValue([{ id: "decision-1", text: "Keep scope" }]);
    database.tx.project.update.mockResolvedValue({
      id: projectRow.id,
      version: 2,
      state: "active",
      health: "at_risk",
      updatedAt: new Date("2026-07-23T12:00:00.000Z"),
    });
    database.tx.projectUpdate.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      ...data,
      createdAt: new Date("2026-07-23T12:00:00.000Z"),
    }));

    const update = await workRuntime.createProjectUpdate(manager, projectRow.id, {
      health: "at_risk",
      changeSummary: "Capacity risk increased.",
      confidence: 60,
      decisionsNeeded: ["Reduce scope"],
      ownerIds: [ownerId],
    }, "request-project-update", "project-update-key");

    expect(update).toMatchObject({
      projectId: projectRow.id,
      healthTransition: { from: "on_track", to: "at_risk" },
      sourceSnapshot: {
        schemaVersion: 1,
        project: { id: projectRow.id, version: 2, state: "active", health: "at_risk" },
        rollup: { projectId: projectRow.id, progressSource: "issues", progress: 100, totalIssues: 1, completedIssues: 1 },
        milestones: [expect.objectContaining({ id: "milestone-1" })],
        risks: [expect.objectContaining({ id: "risk-1" })],
        decisions: [expect.objectContaining({ id: "decision-1" })],
      },
    });
    expect(database.tx.project.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: projectRow.id },
      data: expect.objectContaining({ health: "at_risk", computedProgress: 100, version: { increment: 1 } }),
    }));
    expect(database.tx.projectUpdate.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        projectId: projectRow.id,
        sourceSnapshot: expect.objectContaining({ schemaVersion: 1, datasetVersion: expect.stringMatching(/^[a-f0-9]{64}$/) }),
      }),
    }));
    expect(database.tx.activity.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "project.update.created", requestId: "request-project-update" }) }));
    expect(database.tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ metadata: expect.objectContaining({ healthTransition: { from: "on_track", to: "at_risk" } }) }) }));
    expect(database.tx.outboxEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ payload: expect.objectContaining({ datasetVersion: update.sourceSnapshot.datasetVersion }) }) }));
    expect(database.tx.idempotencyKey.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ keyHash: "project-update-key", response: expect.objectContaining({ sourceSnapshot: expect.objectContaining({ datasetVersion: update.sourceSnapshot.datasetVersion }) }) }) }));
    expect(database.client.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
  });

  it("rejects inactive or cross-workspace update owners without persisting a snapshot", async () => {
    database.tx.project.findFirst.mockResolvedValue({ ...projectRow, issues: [] });
    database.tx.membership.findMany.mockResolvedValue([]);

    await expect(workRuntime.createProjectUpdate(manager, projectRow.id, {
      health: "on_track",
      changeSummary: "Owner scope test.",
      confidence: 90,
      decisionsNeeded: [],
      ownerIds: ["88888888-8888-4888-8888-888888888888"],
    }, "request-invalid-owner")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    expect(database.tx.project.update).not.toHaveBeenCalled();
    expect(database.tx.projectUpdate.create).not.toHaveBeenCalled();
    expect(database.tx.activity.create).not.toHaveBeenCalled();
  });

  it("fails closed when a member attempts to publish a project update", async () => {
    database.tx.project.findFirst.mockResolvedValue({ ...projectRow, issues: [] });

    await expect(workRuntime.createProjectUpdate(member, projectRow.id, {
      health: "on_track",
      changeSummary: "Unauthorized.",
      confidence: 90,
      decisionsNeeded: [],
      ownerIds: [],
    }, "request-member-update")).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(database.tx.project.update).not.toHaveBeenCalled();
    expect(database.tx.projectUpdate.create).not.toHaveBeenCalled();
  });
});
