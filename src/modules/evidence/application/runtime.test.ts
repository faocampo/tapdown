import { afterEach, describe, expect, it } from "vitest";
import { createUIEvidence } from "./runtime";
import { listVisualComparisons, reviewUIEvidence, reviewVisualComparison } from "./advanced-runtime";

const actor = { userId: "member-1", workspaceId: "workspace-curve", role: "member" as const, teamIds: ["team-web"] };

describe("UI evidence runtime", () => {
  const originalPersistence = process.env.KANBAN_PERSISTENCE_MODE;

  afterEach(() => {
    if (originalPersistence === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
    else process.env.KANBAN_PERSISTENCE_MODE = originalPersistence;
  });

  it("captures demo issue identifiers without weakening the persistent UUID boundary", async () => {
    delete process.env.KANBAN_PERSISTENCE_MODE;
    const evidence = await createUIEvidence(actor, {
      issueId: "issue-1",
      route: "/w/demo/issues",
      viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
      browser: "Chromium",
      environment: "local",
      commitRevision: "working tree",
      actorRole: "workspace-member",
      scenarioKey: "issue-board-regression",
      testRunId: "run-42",
      consoleErrors: ["Unexpected console error"],
      networkFailures: [{ url: "https://curve.example.test/api/issues", method: "GET", status: 500 }],
      accessibilitySnapshot: { violations: [] },
      sensitiveDataClass: "internal",
      featureFlags: {},
      metadata: {},
    }, "request-1", "key-1");
    expect(evidence).toMatchObject({ issueId: "issue-1", route: "/w/demo/issues", scenarioKey: "issue-board-regression", testRunId: "run-42", consoleErrors: ["Unexpected console error"], redactionStatus: "pending" });
  });

  it("requires a manager for redaction review and returns the reviewed status in demo mode", async () => {
    await expect(reviewUIEvidence(actor, "evidence-1", { status: "approved", reason: "Screenshot contains only seeded workspace data." }, "request-2", "key-2")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const manager = { ...actor, userId: "manager-1", role: "manager" as const };
    await expect(reviewUIEvidence(manager, "evidence-1", { status: "approved", reason: "Screenshot contains only seeded workspace data." }, "request-3", "key-3")).resolves.toMatchObject({ redactionStatus: "approved", reviewedBy: "manager-1" });
  });

  it("requires manager acceptance for visual comparisons", async () => {
    await expect(reviewVisualComparison(actor, "comparison-1", { outcome: "accepted", reason: "Before and after satisfy the approved threshold." }, "request-4", "key-4")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const manager = { ...actor, userId: "manager-1", role: "manager" as const };
    await expect(reviewVisualComparison(manager, "comparison-1", { outcome: "accepted", reason: "Before and after satisfy the approved threshold." }, "request-5", "key-5")).resolves.toMatchObject({ outcome: "accepted", reviewerId: "manager-1" });
  });

  it("returns an empty comparison list when persistent evidence is unavailable", async () => {
    await expect(listVisualComparisons(actor, "evidence-1")).resolves.toEqual([]);
  });
});
