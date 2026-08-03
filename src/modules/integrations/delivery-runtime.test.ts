import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));

import { getPrisma } from "@/lib/db";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { deliverSlackOutboxJob, replayIntegrationDelivery } from "./delivery-runtime";

const getPrismaMock = vi.mocked(getPrisma);
const originalPersistenceMode = process.env.KANBAN_PERSISTENCE_MODE;
const originalSlackToken = process.env.SLACK_BOT_TOKEN;

function restoreEnvironment() {
  if (originalPersistenceMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
  else process.env.KANBAN_PERSISTENCE_MODE = originalPersistenceMode;
  if (originalSlackToken === undefined) delete process.env.SLACK_BOT_TOKEN;
  else process.env.SLACK_BOT_TOKEN = originalSlackToken;
}

function deliveryClient() {
  const client = {
    integration: {
      findFirst: vi.fn().mockResolvedValue({ id: "integration-1" }),
      update: vi.fn().mockResolvedValue({}),
    },
    integrationDeliveryReceipt: {
      upsert: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (input: unknown) => Array.isArray(input) ? Promise.all(input) : input),
  };
  return client;
}

describe("Slack delivery runtime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    getPrismaMock.mockReset();
    restoreEnvironment();
  });

  it("records accepted Slack delivery receipts without persisting message text", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    process.env.SLACK_BOT_TOKEN = "test-slack-bot-token";
    const client = deliveryClient();
    getPrismaMock.mockReturnValue(client as never);
    const send = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, ts: "123.456" }), { status: 200 }));

    const result = await deliverSlackOutboxJob({
      id: "outbox-1",
      attempt: 1,
      workspaceId: "workspace-1",
      payload: { channelId: "C1", text: "Release train is ready", outcome: "review_reminder" },
    }, 3, send);

    expect(result).toMatchObject({ outcome: "review_reminder", responseClass: "accepted", providerMessageId: "123.456" });
    expect(send).toHaveBeenCalledWith("https://slack.com/api/chat.postMessage", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ authorization: "Bearer test-slack-bot-token" }),
      body: expect.stringContaining("Release train is ready"),
    }));
    expect(client.integrationDeliveryReceipt.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { outboxEventId: "outbox-1" },
      create: expect.objectContaining({ status: "processing", outcome: "review_reminder" }),
    }));
    expect(client.integrationDeliveryReceipt.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { outboxEventId: "outbox-1" },
      data: expect.objectContaining({ status: "delivered", responseClass: "accepted", providerMessageId: "123.456" }),
    }));
    expect(JSON.stringify(client.integrationDeliveryReceipt.upsert.mock.calls)).not.toContain("Release train is ready");
    expect(JSON.stringify(client.integrationDeliveryReceipt.update.mock.calls)).not.toContain("Release train is ready");
  });

  it("classifies Slack rate limits as retryable delivery failures", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    process.env.SLACK_BOT_TOKEN = "test-slack-bot-token";
    const client = deliveryClient();
    getPrismaMock.mockReturnValue(client as never);
    const send = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "ratelimited" }), { status: 429, headers: { "retry-after": "2" } }));

    await expect(deliverSlackOutboxJob({
      id: "outbox-rate-limited",
      attempt: 1,
      workspaceId: "workspace-1",
      payload: { channelId: "C1", text: "Capacity warning", outcome: "wip_violation" },
    }, 3, send)).rejects.toMatchObject({ errorClass: "rate_limited", retryable: true, retryAfterSeconds: 2 });

    expect(client.integrationDeliveryReceipt.upsert).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { outboxEventId: "outbox-rate-limited" },
      update: expect.objectContaining({ status: "failed", responseClass: "rate_limited", attempts: 1, lastErrorClass: "rate_limited" }),
    }));
  });
});

describe("integration delivery replay", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    getPrismaMock.mockReset();
    restoreEnvironment();
  });

  const manager: TransitionActor = { userId: "user-1", workspaceId: "workspace-1", role: "manager", teamIds: ["team-1"] };

  it("requires manager authorization before replaying delivery receipts", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    await expect(replayIntegrationDelivery({ ...manager, role: "member" }, "integration-1", "delivery-1", "request-1", "key-1")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getPrismaMock).not.toHaveBeenCalled();
  });

  it("queues failed delivery replay through the outbox with audit evidence", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      idempotencyKey: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
      },
      integrationDeliveryReceipt: {
        findFirst: vi.fn().mockResolvedValue({ id: "delivery-1", status: "failed", attempts: 3, outboxEventId: "outbox-original" }),
      },
      outboxEvent: {
        findFirst: vi.fn().mockResolvedValue({ aggregateType: "kanban_notification", aggregateId: "notification-1", payload: { channelId: "C1", text: "Retry me", outcome: "review_reminder" } }),
        upsert: vi.fn().mockResolvedValue({ id: "outbox-replay" }),
      },
      activity: { create: vi.fn().mockResolvedValue({}) },
      auditEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    getPrismaMock.mockReturnValue({ $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) } as never);

    const result = await replayIntegrationDelivery(manager, "integration-1", "delivery-1", "request-1", "key-1");

    expect(result).toEqual({ status: "queued", deliveryId: "delivery-1", replayOutboxEventId: "outbox-replay" });
    expect(tx.integrationDeliveryReceipt.findFirst).toHaveBeenCalledWith({
      where: { id: "delivery-1", integrationId: "integration-1", workspaceId: "workspace-1" },
      select: { id: true, status: true, attempts: true, outboxEventId: true },
    });
    expect(tx.outboxEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { deduplicationKey: "delivery-replay:delivery-1:4" },
      create: expect.objectContaining({ eventType: "slack.delivery", deduplicationKey: "delivery-replay:delivery-1:4" }),
    }));
    expect(tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "integration.delivery.replayed", resourceId: "delivery-1", requestId: "request-1" }),
    }));
    expect(tx.idempotencyKey.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ workspaceId: "workspace-1", actorId: "user-1", keyHash: "key-1", responseStatus: 202 }),
    }));
  });
});
