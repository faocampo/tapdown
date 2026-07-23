import { describe, expect, it, vi } from "vitest";
import { processJob, resolveNotificationRecipients, supportedJobTypes } from "./index";

describe("Kanban worker", () => {
  it("supports the Kanban outbox event family", () => {
    expect(supportedJobTypes).toEqual(expect.arrayContaining(["issue.created", "kanban.issue.transitioned", "kanban.block.created", "kanban.block.resolved", "kanban.metric.rebuild", "kanban.alert.evaluate", "kanban.review.reminder", "kanban.forecast.run", "kanban.forecast.invalidate", "saved_view.updated"]));
  });
  it("creates one Slack delivery request for a review reminder", async () => {
    const enqueue = vi.fn(async () => undefined); const markCompleted = vi.fn(async () => undefined);
    await processJob({
      id: "review:1:window",
      type: "kanban.review.reminder",
      attempt: 1,
      workspaceId: "workspace",
      payload: { cadenceId: "cadence-1", slackChannelId: "C123", cadenceName: "Service Delivery Review", scheduledAt: "2026-07-23T20:00:00.000Z" },
    }, { log: vi.fn(), markCompleted, markFailed: vi.fn(), enqueue });
    expect(enqueue).toHaveBeenCalledTimes(1); expect(markCompleted).toHaveBeenCalledWith("review:1:window");
  });
  it("applies team preferences before user preferences and defaults to enabled", () => {
    expect(resolveNotificationRecipients({ userIds: ["u1", "u2", "u3"], teamId: "team-web", preferences: [{ userId: "u1", scopeKey: "user", enabled: false }, { userId: "u1", scopeKey: "team:team-web", enabled: true }, { userId: "u2", scopeKey: "team:team-web", enabled: false }] })).toEqual(["u1", "u3"]);
  });
});
