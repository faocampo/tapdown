import { describe, expect, it } from "vitest";
import { normalizeGitLabWebhook, normalizeSlackWebhook, slackActionValueSchema } from "./webhook-runtime";

describe("webhook normalization", () => {
  it("keeps GitLab metadata and issue identifiers without retaining raw text", () => {
    const normalized = normalizeGitLabWebhook({ object_kind: "merge_request", project: { id: 12, web_url: "https://gitlab.example/project" }, object_attributes: { iid: 4, title: "CUR-42 Improve flow", description: "See CUR-7", state: "opened", url: "https://gitlab.example/mr/4" }, commits: [{ id: "abc" }] });
    expect(normalized).toMatchObject({ event: "merge_request", projectId: "12", mergeRequestId: "4", issueIdentifiers: ["CUR-42", "CUR-7"] });
    expect(JSON.stringify(normalized)).not.toContain("Improve flow");
  });

  it("hashes Slack text and retains only routing metadata", () => {
    const normalized = normalizeSlackWebhook({ type: "event_callback", event_id: "evt-1", team_id: "T1", event: { type: "message", channel: "C1", thread_ts: "t1", user: "U1", text: "CUR-42" } });
    expect(normalized).toMatchObject({ eventId: "evt-1", eventType: "message", teamId: "T1", channelId: "C1", threadId: "t1", userId: "U1", issueIdentifiers: ["CUR-42"] });
    expect(normalized).not.toHaveProperty("text");
  });

  it("requires explicit confirmation and a concurrency version for Slack transitions", () => {
    expect(slackActionValueSchema.parse({ action: "issue.transition", issueId: "issue-1", toStateId: "state-2", expectedVersion: 4, confirmed: true })).toMatchObject({ action: "issue.transition", expectedVersion: 4 });
    expect(() => slackActionValueSchema.parse({ action: "issue.transition", issueId: "issue-1", toStateId: "state-2", expectedVersion: 4, confirmed: false })).toThrow();
  });
});
