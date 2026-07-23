import { afterEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db";
import { normalizeGitLabWebhook, normalizeSlackWebhook, persistWebhookEvent, slackActionValueSchema } from "./webhook-runtime";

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
      $queryRaw: vi.fn().mockResolvedValue([{ allowed: true, remaining: 100, retryAfterSeconds: 30 }]),
      integration: { findFirst: vi.fn().mockResolvedValue({ id: "integration-1" }) },
      webhookEvent: { findUnique: vi.fn().mockResolvedValue({ id: "event-1", payloadHash: "different" }) },
    };
    getPrismaMock.mockReturnValue({ $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) } as never);
    await expect(persistWebhookEvent({ provider: "slack", workspaceId: "workspace-1", providerEventId: "evt-1", payload: { event_id: "evt-1", text: "one" }, normalized: { eventType: "message" }, requestId: "request-1" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
