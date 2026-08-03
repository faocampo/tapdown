import { beforeEach, describe, expect, it, vi } from "vitest";

const ids = {
  workspace: "11111111-1111-4111-8111-111111111111",
  actor: "22222222-2222-4222-8222-222222222222",
  team: "33333333-3333-4333-8333-333333333333",
  workflow: "44444444-4444-4444-8444-444444444444",
  demand: "55555555-5555-4555-8555-555555555555",
  issue: "66666666-6666-4666-8666-666666666666",
  state: "77777777-7777-4777-8777-777777777777",
  commitment: "88888888-8888-4888-8888-888888888888",
  decision: "99999999-9999-4999-8999-999999999999",
};

const database = vi.hoisted(() => {
  let replay: Record<string, unknown> | null = null;
  const tx = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    demandItem: { findFirst: vi.fn(), aggregate: vi.fn(), update: vi.fn() },
    team: { findFirst: vi.fn() },
    kanbanPolicy: { findFirst: vi.fn() },
    issue: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    triageDecision: { create: vi.fn(), findMany: vi.fn() },
    demandSource: { findFirst: vi.fn() },
    user: { findMany: vi.fn() },
    activity: { create: vi.fn() },
    outboxEvent: { create: vi.fn() },
    idempotencyKey: {
      findUnique: vi.fn(() => replay),
      findFirst: vi.fn(() => replay),
      deleteMany: vi.fn(),
      create: vi.fn((args: { data: Record<string, unknown> }) => {
        replay = { id: "replay", ...args.data };
        return replay;
      }),
    },
  };
  const prisma = { $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
  return { tx, prisma, reset: () => { replay = null; } };
});

vi.mock("@/lib/db", () => ({ getPrisma: () => database.prisma }));

import { triageDemand } from "./runtime";

describe("persistent demand acceptance", () => {
  beforeEach(() => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    database.reset();
    vi.clearAllMocks();
    database.tx.$queryRaw.mockReset();
    database.tx.$executeRaw.mockReset().mockResolvedValue(0);
    database.tx.$queryRaw
      .mockResolvedValueOnce([{ id: ids.demand }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ next_number: 42 }])
      .mockResolvedValueOnce([{ id: ids.demand }]);
    const demand = {
      id: ids.demand,
      workspaceId: ids.workspace,
      teamId: ids.team,
      sourceId: null,
      issueId: null,
      projectId: null,
      title: "Accepted request",
      description: "Customer evidence",
      status: "new",
      classOfService: "standard",
      dueDate: null,
      expectedValue: 80,
      risk: 20,
      rank: null,
    };
    database.tx.demandItem.findFirst.mockResolvedValue(demand);
    database.tx.demandItem.aggregate.mockResolvedValue({ _max: { rank: null } });
    database.tx.demandItem.update.mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ ...demand, ...data }));
    database.tx.team.findFirst.mockResolvedValue({
      id: ids.team,
      key: "APP",
      workflowId: ids.workflow,
      workflow: {
        states: [
          { id: ids.state, position: 0, category: "backlog" },
          { id: ids.commitment, position: 1, category: "started" },
        ],
      },
    });
    database.tx.kanbanPolicy.findFirst.mockResolvedValue({ commitmentStateId: ids.commitment });
    database.tx.issue.create.mockResolvedValue({ id: ids.issue, identifier: "APP-42", stateId: ids.state, committedAt: null });
    database.tx.triageDecision.create.mockResolvedValue({ id: ids.decision, demandItemId: ids.demand, decision: "accepted" });
    database.tx.activity.create.mockResolvedValue({});
    database.tx.outboxEvent.create.mockResolvedValue({});
  });

  it("creates one pre-commitment candidate and replays idempotently", async () => {
    const actor = { userId: ids.actor, workspaceId: ids.workspace, role: "admin" as const, teamIds: [] };
    const command = { decision: "accepted" as const, reason: "Fits the product objective" };
    const first = await triageDemand(actor, ids.demand, command, "request-1", "accept-key");
    const replay = await triageDemand(actor, ids.demand, command, "request-2", "accept-key");

    expect(first.linkedIssue).toEqual(expect.objectContaining({ id: ids.issue, identifier: "APP-42", committedAt: null }));
    expect(replay).toEqual(JSON.parse(JSON.stringify(first)));
    expect(database.tx.issue.create).toHaveBeenCalledTimes(1);
    expect(database.tx.issue.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ stateId: ids.state, replenishmentRank: 1, classOfService: "standard" }),
    }));
    expect(database.tx.triageDecision.create).toHaveBeenCalledTimes(1);
    expect(database.tx.demandItem.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ issueId: ids.issue, status: "accepted", rank: 1 }),
    }));
  });

  it("rejects a manager outside the demand team before writing", async () => {
    const actor = { userId: ids.actor, workspaceId: ids.workspace, role: "manager" as const, teamIds: [], teamRoles: {} };
    await expect(triageDemand(actor, ids.demand, { decision: "accepted", reason: "Unauthorized" }, "request-1", "accept-key")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(database.tx.issue.create).not.toHaveBeenCalled();
    expect(database.tx.demandItem.update).not.toHaveBeenCalled();
  });
});
