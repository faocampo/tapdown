import { afterEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db";
import { listIntegrationHealth, normalizeGitLabWebhook, normalizeSlackWebhook, persistWebhookEvent, slackActionValueSchema } from "./webhook-runtime";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));
const getPrismaMock = vi.mocked(getPrisma);
const originalPersistenceMode = process.env.KANBAN_PERSISTENCE_MODE;

describe("webhook normalization", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    getPrismaMock.mockReset();
    if (originalPersistenceMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
    else process.env.KANBAN_PERSISTENCE_MODE = originalPersistenceMode;
  });
  it("keeps GitLab metadata and issue identifiers without retaining raw text", () => {
    const normalized = normalizeGitLabWebhook({ object_kind: "merge_request", project: { id: 12, web_url: "https://gitlab.example/project" }, object_attributes: { iid: 4, title: "CUR-42 Improve flow", description: "See CUR-7", state: "opened", url: "https://gitlab.example/mr/4" }, commits: [{ id: "abc" }] });
    expect(normalized).toMatchObject({ event: "merge_request", projectId: "12", mergeRequestId: "4", issueIdentifiers: ["CUR-42", "CUR-7"] });
    expect(JSON.stringify(normalized)).not.toContain("Improve flow");
  });

  it("normalizes opened GitLab issues as bounded demand without retaining descriptions", () => {
    const normalized = normalizeGitLabWebhook({ object_kind: "issue", project: { id: 12, web_url: "https://gitlab.example/project" }, user: { id: 8 }, object_attributes: { iid: 4, action: "open", title: `Customer export ${"x".repeat(300)}`, description: "Private customer context CUR-7", url: "https://gitlab.example/issues/4" } });
    expect(normalized).toMatchObject({ event: "issue", projectId: "12", issueId: "4", issueAction: "open", userId: "8", issueIdentifiers: ["CUR-7"], issueUrl: "https://gitlab.example/issues/4" });
    expect(normalized.demandTitle).toHaveLength(240);
    expect(normalized).not.toHaveProperty("mergeRequestId");
    expect(JSON.stringify(normalized)).not.toContain("Private customer context");
  });

  it("hashes ordinary Slack text and retains only routing metadata", () => {
    const normalized = normalizeSlackWebhook({ type: "event_callback", event_id: "evt-1", team_id: "T1", event: { type: "message", channel: "C1", thread_ts: "t1", user: "U1", text: "CUR-42" } });
    expect(normalized).toMatchObject({ eventId: "evt-1", eventType: "message", teamId: "T1", channelId: "C1", threadId: "t1", userId: "U1", issueIdentifiers: ["CUR-42"] });
    expect(normalized).not.toHaveProperty("text");
    expect(normalized).not.toHaveProperty("demandTitle");
    const privateConversation = normalizeSlackWebhook({ event_id: "evt-private", event: { type: "message", channel: "C1", ts: "t-private", text: "Private product discussion without an explicit command" } });
    expect(JSON.stringify(privateConversation)).not.toContain("Private product discussion");
  });

  it("retains only the bounded title from an explicit Slack demand command", () => {
    const normalized = normalizeSlackWebhook({ type: "event_callback", event_id: "evt-2", team_id: "T1", event: { type: "message", channel: "C1", ts: "t2", user: "U1", text: "Curve demand: Improve mobile onboarding" } });
    expect(normalized).toMatchObject({ eventId: "evt-2", channelId: "C1", threadId: "t2", demandTitle: "Improve mobile onboarding" });
    expect(normalized).not.toHaveProperty("text");
    expect(JSON.stringify(normalized)).not.toContain("Curve demand:");
  });

  it("requires explicit confirmation and a concurrency version for Slack transitions", () => {
    expect(slackActionValueSchema.parse({ action: "issue.transition", issueId: "issue-1", toStateId: "state-2", expectedVersion: 4, confirmed: true })).toMatchObject({ action: "issue.transition", expectedVersion: 4 });
    expect(() => slackActionValueSchema.parse({ action: "issue.transition", issueId: "issue-1", toStateId: "state-2", expectedVersion: 4, confirmed: false })).toThrow();
  });

  it("rejects a provider event replay with a different payload hash", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([{ allowed: true, remaining: 100, retryAfterSeconds: 30 }]),
      integration: { findFirst: vi.fn().mockResolvedValue({ id: "integration-1" }) },
      webhookEvent: { findUnique: vi.fn().mockResolvedValue({ id: "event-1", payloadHash: "different" }) },
    };
    getPrismaMock.mockReturnValue({ $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) } as never);
    await expect(persistWebhookEvent({ provider: "slack", workspaceId: "workspace-1", providerEventId: "evt-1", payload: { event_id: "evt-1", text: "one" }, normalized: { eventType: "message" }, requestId: "request-1" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("treats equivalent provider payload objects as the same durable receipt", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([{ allowed: true, remaining: 100, retryAfterSeconds: 30 }]),
      integration: { findFirst: vi.fn().mockResolvedValue({ id: "integration-1" }) },
      webhookEvent: {
        findUnique: vi.fn()
          .mockResolvedValueOnce(null)
          .mockImplementation(async () => ({ id: "event-1", payloadHash: createdHash })),
        create: vi.fn().mockImplementation(async ({ data }) => {
          createdHash = data.payloadHash;
          return { id: "event-1" };
        }),
      },
      outboxEvent: { create: vi.fn().mockResolvedValue({ id: "outbox-1" }) },
    };
    let createdHash = "";
    getPrismaMock.mockReturnValue({ $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) } as never);
    const normalized = { eventType: "message", textHash: "a".repeat(64) };
    const first = await persistWebhookEvent({ provider: "slack", workspaceId: "workspace-1", providerEventId: "evt-1", payload: { b: 2, a: { z: 3, y: 1 } }, normalized, requestId: "request-1" });
    const duplicate = await persistWebhookEvent({ provider: "slack", workspaceId: "workspace-1", providerEventId: "evt-1", payload: { a: { y: 1, z: 3 }, b: 2 }, normalized, requestId: "request-2" });
    expect(first).toMatchObject({ status: "accepted", webhookEventId: "event-1" });
    expect(duplicate).toMatchObject({ status: "duplicate", webhookEventId: "event-1" });
    expect(tx.webhookEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.outboxEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it("reports processing, terminal failure, and overdue rotation without exposing error text", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    const now = new Date();
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "integration-processing", provider: "slack", status: "active", encryptedCredentialRef: "vault:slack", ownerId: "user-1", scopes: ["chat:write"],
        lastSuccessAt: null, lastFailureAt: null, lastErrorClass: null, cursor: null, secretRotationDueAt: null,
        webhookEvents: [{ id: "event-processing", providerEventId: "evt-processing", status: "processing", attempts: 1, receivedAt: now, processedAt: null, verificationResult: "verified", verifiedAt: now, failureClass: null, errorMessage: null }],
      },
      {
        id: "integration-failed", provider: "gitlab", status: "active", encryptedCredentialRef: "vault:gitlab", ownerId: "user-1", scopes: ["api"],
        lastSuccessAt: null, lastFailureAt: now, lastErrorClass: "PROVIDER_FAILURE", cursor: null, secretRotationDueAt: null,
        webhookEvents: [{ id: "event-failed", providerEventId: "evt-failed", status: "dead_letter", attempts: 8, receivedAt: now, processedAt: now, verificationResult: "verified", verifiedAt: now, failureClass: "PROVIDER_FAILURE", errorMessage: "token=must-not-leak" }],
      },
      {
        id: "integration-rotation", provider: "figma", status: "active", encryptedCredentialRef: "vault:figma", ownerId: "user-1", scopes: [],
        lastSuccessAt: now, lastFailureAt: null, lastErrorClass: null, cursor: "cursor", secretRotationDueAt: new Date(now.getTime() - 1_000),
        webhookEvents: [],
      },
    ]);
    const deliveryFindMany = vi.fn().mockResolvedValue([
      {
        id: "delivery-failed",
        integrationId: "integration-processing",
        provider: "slack",
        outcome: "review_reminder",
        status: "failed",
        responseClass: "rate_limited",
        providerMessageId: null,
        attempts: 2,
        retryAt: now,
        deliveredAt: null,
        deadLetterAt: null,
        lastErrorClass: "rate_limited",
        updatedAt: now,
      },
    ]);
    getPrismaMock.mockReturnValue({ integration: { findMany }, integrationDeliveryReceipt: { findMany: deliveryFindMany } } as never);
    const health = await listIntegrationHealth({ userId: "user-1", workspaceId: "workspace-1", role: "admin", teamIds: [] });
    expect(health.map((item) => ({ id: item.id, health: item.health, rotationOverdue: item.rotationOverdue }))).toEqual([
      { id: "integration-processing", health: "processing", rotationOverdue: false },
      { id: "integration-failed", health: "degraded", rotationOverdue: false },
      { id: "integration-rotation", health: "degraded", rotationOverdue: true },
    ]);
    expect(health[1]?.recentWebhooks[0]).toMatchObject({ replayAvailable: true, failureClass: "PROVIDER_FAILURE" });
    expect(health[0]?.recentDeliveries[0]).toMatchObject({ id: "delivery-failed", replayAvailable: true, responseClass: "rate_limited" });
    expect(JSON.stringify(health)).not.toContain("must-not-leak");
  });
});
