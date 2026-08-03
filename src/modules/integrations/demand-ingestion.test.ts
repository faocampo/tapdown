import { describe, expect, it, vi } from "vitest";
import { ingestIntegrationDemandSignal } from "./demand-ingestion";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const teamId = "22222222-2222-4222-8222-222222222222";
const mappedUserId = "33333333-3333-4333-8333-333333333333";
const ownerId = "44444444-4444-4444-8444-444444444444";
const fallbackActorId = "55555555-5555-4555-8555-555555555555";

function transaction(options: { teamExists?: boolean } = {}) {
  let source: { id: string; workspaceId: string; provider: string; externalId: string; teamId?: string | null } | null = null;
  let item: { id: string; sourceId: string; teamId: string | null } | null = null;
  const tx = {
    membership: {
      findMany: vi.fn().mockResolvedValue([{ userId: mappedUserId }, { userId: ownerId }]),
    },
    team: {
      findFirst: vi.fn().mockImplementation(async () => options.teamExists === false ? null : { id: teamId }),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    demandSource: {
      findUnique: vi.fn().mockImplementation(async () => source),
      create: vi.fn().mockImplementation(async ({ data }) => {
        source = { id: "source-1", ...data };
        return source;
      }),
    },
    demandItem: {
      findUnique: vi.fn().mockImplementation(async () => item),
      create: vi.fn().mockImplementation(async ({ data }) => {
        item = { id: "demand-1", sourceId: data.sourceId, teamId: data.teamId };
        return item;
      }),
    },
    activity: { create: vi.fn().mockResolvedValue({ id: "activity-1" }) },
    outboxEvent: { create: vi.fn().mockResolvedValue({ id: "outbox-1" }) },
  };
  return tx;
}

function slackInput() {
  return {
    workspaceId,
    provider: "slack" as const,
    providerEventId: "event-1",
    webhookEventId: "webhook-1",
    eventPayloadHash: "payload-hash",
    normalized: {
      eventId: "event-1",
      eventType: "message",
      channelId: "C1",
      threadId: "T1",
      userId: "U1",
      demandTitle: "Improve onboarding",
    },
    integration: {
      ownerId,
      config: {
        demandTeamByChannel: { C1: teamId },
        userMappings: { U1: mappedUserId },
      },
    },
    fallbackActorId,
    requestId: "job-1",
  };
}

describe("integration demand ingestion", () => {
  it("creates one routed demand item and remains idempotent across replay", async () => {
    const tx = transaction();
    const first = await ingestIntegrationDemandSignal(tx as never, slackInput());
    const replay = await ingestIntegrationDemandSignal(tx as never, { ...slackInput(), webhookEventId: "webhook-replay" });

    expect(first).toMatchObject({ status: "created", created: true, demandItemId: "demand-1", sourceId: "source-1", teamId });
    expect(replay).toMatchObject({ status: "existing", created: false, demandItemId: "demand-1", sourceId: "source-1", teamId });
    expect(tx.demandSource.create).toHaveBeenCalledTimes(1);
    expect(tx.demandItem.create).toHaveBeenCalledTimes(1);
    expect(tx.activity.create).toHaveBeenCalledTimes(1);
    expect(tx.outboxEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.demandSource.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        workspaceId,
        provider: "slack",
        externalId: "thread:C1:T1",
        sourceUrl: "slack://C1/T1",
        payloadHash: "payload-hash",
        createdBy: mappedUserId,
        payload: {
          title: "Improve onboarding",
          channelId: "C1",
          threadId: "T1",
          providerEventId: "event-1",
          webhookEventId: "webhook-1",
        },
      },
    });
    expect(JSON.stringify(tx.demandSource.create.mock.calls[0]?.[0])).not.toContain("Curve demand:");
    expect(tx.team.findFirst).toHaveBeenCalledWith({
      where: { id: teamId, workspaceId, isArchived: false },
      select: { id: true },
    });
  });

  it("keeps demand workspace-level when configured team routing is unresolved", async () => {
    const tx = transaction({ teamExists: false });
    const result = await ingestIntegrationDemandSignal(tx as never, slackInput());
    expect(result).toMatchObject({ status: "created", teamId: null });
    expect(tx.demandItem.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        teamId: null,
        metadata: expect.objectContaining({
          routing: { scope: "workspace", configuredTeamId: teamId },
        }),
      }),
    }));
  });

  it("ignores ordinary provider events before resolving identities or routing", async () => {
    const tx = transaction();
    const result = await ingestIntegrationDemandSignal(tx as never, {
      ...slackInput(),
      normalized: { eventType: "message", channelId: "C1", threadId: "T1", userId: "U1" },
    });
    expect(result).toEqual({ status: "no_signal", created: false });
    expect(tx.membership.findMany).not.toHaveBeenCalled();
    expect(tx.team.findFirst).not.toHaveBeenCalled();
    expect(tx.demandSource.create).not.toHaveBeenCalled();
  });

  it("fails closed when no active creator identity is available", async () => {
    const tx = transaction();
    tx.membership.findMany.mockResolvedValue([]);
    const input = slackInput();
    await expect(ingestIntegrationDemandSignal(tx as never, {
      ...input,
      fallbackActorId: undefined,
      integration: { ownerId: null, config: { demandTeamId: teamId } },
    })).rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    expect(tx.demandSource.create).not.toHaveBeenCalled();
    expect(tx.demandItem.create).not.toHaveBeenCalled();
  });
});
