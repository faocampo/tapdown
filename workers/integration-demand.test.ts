import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db";
import { ingestIntegrationDemandSignal } from "@/modules/integrations/demand-ingestion";
import { processJob } from "./index";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));
vi.mock("@/modules/integrations/demand-ingestion", () => ({ ingestIntegrationDemandSignal: vi.fn() }));

const getPrismaMock = vi.mocked(getPrisma);
const ingestDemandMock = vi.mocked(ingestIntegrationDemandSignal);
const originalPersistenceMode = process.env.KANBAN_PERSISTENCE_MODE;

describe("integration demand worker", () => {
  beforeEach(() => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    getPrismaMock.mockReset();
    ingestDemandMock.mockReset();
  });

  afterEach(() => {
    if (originalPersistenceMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
    else process.env.KANBAN_PERSISTENCE_MODE = originalPersistenceMode;
  });

  it("completes the webhook only after linking and demand ingestion succeed", async () => {
    const order: string[] = [];
    const completedEvent = vi.fn().mockImplementation(async () => {
      order.push("completed");
      return { id: "webhook-1" };
    });
    const tx = {
      webhookEvent: {
        findFirst: vi.fn().mockResolvedValue({
          id: "webhook-1",
          providerEventId: "provider-event-1",
          payloadHash: "payload-hash",
          integration: { id: "integration-1", provider: "slack", config: {}, ownerId: null },
        }),
        update: completedEvent,
      },
      membership: { findFirst: vi.fn().mockResolvedValue({ userId: "admin-1" }) },
      issue: { findMany: vi.fn() },
      externalLink: { upsert: vi.fn() },
      slackThreadAssociation: { upsert: vi.fn().mockResolvedValue({ id: "thread-1" }) },
      activity: { create: vi.fn() },
    };
    const prisma = {
      webhookEvent: {
        findFirst: vi.fn().mockResolvedValue({ id: "webhook-1", integrationId: "integration-1", providerEventId: "provider-event-1" }),
        update: vi.fn().mockResolvedValue({ id: "webhook-1" }),
      },
      integration: { update: vi.fn().mockResolvedValue({ id: "integration-1" }) },
      $transaction: vi.fn().mockImplementation(async (callback) => callback(tx)),
    };
    getPrismaMock.mockReturnValue(prisma as never);
    ingestDemandMock.mockImplementation(async () => {
      order.push("demand");
      return { status: "created", created: true, demandItemId: "demand-1", sourceId: "source-1", teamId: null };
    });
    const log = vi.fn();
    const markCompleted = vi.fn().mockResolvedValue(undefined);
    const markFailed = vi.fn().mockResolvedValue(undefined);

    await processJob({
      id: "job-1",
      type: "integration.webhook.received",
      attempt: 1,
      workspaceId: "workspace-1",
      payload: {
        webhookEventId: "webhook-1",
        provider: "slack",
        normalized: { eventType: "message", channelId: "C1", threadId: "T1", textHash: "a".repeat(64), demandTitle: "Improve onboarding" },
        requestId: "request-1",
      },
    }, { log, markCompleted, markFailed });

    expect(ingestDemandMock).toHaveBeenCalledWith(tx, expect.objectContaining({
      workspaceId: "workspace-1",
      provider: "slack",
      providerEventId: "provider-event-1",
      webhookEventId: "webhook-1",
      eventPayloadHash: "payload-hash",
      fallbackActorId: "admin-1",
    }));
    expect(order).toEqual(["demand", "completed"]);
    expect(completedEvent).toHaveBeenCalledWith({
      where: { id: "webhook-1" },
      data: { status: "completed", processedAt: expect.any(Date), failureClass: null, errorMessage: null },
    });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      event: "integration_webhook_processing_completed",
      linked_count: 0,
      demand_count: 1,
      demand_status: "created",
    }));
    expect(markCompleted).toHaveBeenCalledWith("job-1");
    expect(markFailed).not.toHaveBeenCalled();
  });

  it("preserves GitLab merge-request and commit issue linking", async () => {
    const order: string[] = [];
    const upsertLink = vi.fn().mockImplementation(async () => {
      order.push("link");
      return { id: "link-1" };
    });
    const completedEvent = vi.fn().mockImplementation(async () => {
      order.push("completed");
      return { id: "webhook-2" };
    });
    const tx = {
      webhookEvent: {
        findFirst: vi.fn().mockResolvedValue({
          id: "webhook-2",
          providerEventId: "provider-event-2",
          payloadHash: "payload-hash-2",
          integration: { id: "integration-2", provider: "gitlab", config: {}, ownerId: null },
        }),
        update: completedEvent,
      },
      membership: { findFirst: vi.fn().mockResolvedValue({ userId: "admin-1" }) },
      issue: { findMany: vi.fn().mockResolvedValue([{ id: "issue-1", identifier: "CUR-42", teamId: "team-1" }]) },
      externalLink: { upsert: upsertLink },
      activity: { create: vi.fn().mockImplementation(async () => {
        order.push("activity");
        return { id: "activity-1" };
      }) },
    };
    const prisma = {
      webhookEvent: {
        findFirst: vi.fn().mockResolvedValue({ id: "webhook-2", integrationId: "integration-2", providerEventId: "provider-event-2" }),
        update: vi.fn().mockResolvedValue({ id: "webhook-2" }),
      },
      integration: { update: vi.fn().mockResolvedValue({ id: "integration-2" }) },
      $transaction: vi.fn().mockImplementation(async (callback) => callback(tx)),
    };
    getPrismaMock.mockReturnValue(prisma as never);
    ingestDemandMock.mockImplementation(async () => {
      order.push("demand");
      return { status: "no_signal", created: false };
    });
    const markCompleted = vi.fn().mockResolvedValue(undefined);
    const markFailed = vi.fn().mockResolvedValue(undefined);

    await processJob({
      id: "job-2",
      type: "integration.webhook.received",
      attempt: 1,
      workspaceId: "workspace-1",
      payload: {
        webhookEventId: "webhook-2",
        provider: "gitlab",
        normalized: {
          event: "merge_request",
          issueIdentifiers: ["CUR-42"],
          projectUrl: "https://gitlab.example/project",
          mergeRequestId: "7",
          mergeRequestUrl: "https://gitlab.example/project/-/merge_requests/7",
          commitIds: ["abcdef123456"],
        },
        requestId: "request-2",
      },
    }, { log: vi.fn(), markCompleted, markFailed });

    expect(tx.issue.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "workspace-1", identifier: { in: ["CUR-42"] }, archivedAt: null },
      select: { id: true, identifier: true, teamId: true },
    });
    expect(upsertLink).toHaveBeenCalledTimes(2);
    expect(upsertLink.mock.calls[0]?.[0]).toMatchObject({
      create: {
        workspaceId: "workspace-1",
        issueId: "issue-1",
        type: "merge_request",
        provider: "gitlab",
        externalId: "merge-request:7:CUR-42",
      },
    });
    expect(upsertLink.mock.calls[1]?.[0]).toMatchObject({
      create: {
        workspaceId: "workspace-1",
        issueId: "issue-1",
        type: "commit",
        provider: "gitlab",
        externalId: "commit:abcdef123456:CUR-42",
      },
    });
    expect(order.slice(0, 3)).toEqual(["link", "link", "demand"]);
    expect(tx.activity.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventType: "integration.issue_links.created" }),
    }));
    expect(order.at(-2)).toBe("activity");
    expect(order.at(-1)).toBe("completed");
    expect(markCompleted).toHaveBeenCalledWith("job-2");
    expect(markFailed).not.toHaveBeenCalled();
  });

  it("marks an exhausted webhook as a terminal dead letter with a safe failure class", async () => {
    const updateEvent = vi.fn().mockResolvedValue({ id: "webhook-terminal" });
    const updateIntegration = vi.fn().mockResolvedValue({ id: "integration-terminal" });
    const tx = {
      webhookEvent: {
        findFirst: vi.fn().mockRejectedValue(new Error("provider token=secret-value")),
      },
    };
    const prisma = {
      webhookEvent: {
        findFirst: vi.fn().mockResolvedValue({ id: "webhook-terminal", integrationId: "integration-terminal", providerEventId: "provider-terminal" }),
        update: updateEvent,
      },
      integration: { update: updateIntegration },
      $transaction: vi.fn().mockImplementation(async (input) => typeof input === "function" ? input(tx) : Promise.all(input)),
    };
    getPrismaMock.mockReturnValue(prisma as never);
    const markFailed = vi.fn().mockResolvedValue(undefined);

    await processJob({
      id: "job-terminal",
      type: "integration.webhook.received",
      attempt: 8,
      workspaceId: "workspace-1",
      payload: { webhookEventId: "webhook-terminal", provider: "slack", normalized: {} },
    }, { log: vi.fn(), markCompleted: vi.fn(), markFailed, maxAttempts: 8 });

    expect(updateEvent).toHaveBeenNthCalledWith(1, {
      where: { id: "webhook-terminal" },
      data: { status: "processing", processedAt: null, failureClass: null, errorMessage: null, attempts: { increment: 1 } },
    });
    expect(updateEvent).toHaveBeenNthCalledWith(2, {
      where: { id: "webhook-terminal" },
      data: {
        status: "dead_letter",
        processedAt: expect.any(Date),
        failureClass: "processing_error",
        errorMessage: "provider token=[redacted]",
      },
    });
    expect(updateIntegration).toHaveBeenCalledWith({
      where: { id: "integration-terminal" },
      data: { lastFailureAt: expect.any(Date), lastErrorClass: "processing_error" },
    });
    expect(markFailed).toHaveBeenCalledWith("job-terminal", "provider token=[redacted]", undefined);
  });
});
