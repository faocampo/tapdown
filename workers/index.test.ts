import { describe, expect, it, vi } from "vitest";
import { processJob, supportedJobTypes } from "./index";

describe("Kanban worker", () => {
  it("supports the Kanban outbox event family", () => {
    expect(supportedJobTypes).toEqual(expect.arrayContaining(["kanban.issue.transitioned", "kanban.alert.evaluate", "kanban.review.reminder", "kanban.forecast.invalidate"]));
  });
  it("creates one Slack delivery request for a review reminder", async () => {
    const enqueue = vi.fn(async () => undefined); const markCompleted = vi.fn(async () => undefined);
    await processJob({ id: "review:1:window", type: "kanban.review.reminder", attempt: 1, workspaceId: "workspace", payload: { reviewId: "1" } }, { log: vi.fn(), markCompleted, markFailed: vi.fn(), enqueue });
    expect(enqueue).toHaveBeenCalledTimes(1); expect(markCompleted).toHaveBeenCalledWith("review:1:window");
  });
});
