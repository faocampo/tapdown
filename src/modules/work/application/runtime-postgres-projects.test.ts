import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";

const database = vi.hoisted(() => {
  const tx = {
    team: { findFirst: vi.fn() },
    initiative: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    project: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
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
});
