import { afterEach, describe, expect, it } from "vitest";
import { createUIEvidence } from "./runtime";
import { reviewUIEvidence } from "./advanced-runtime";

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
      featureFlags: {},
      metadata: {},
    }, "request-1", "key-1");
    expect(evidence).toMatchObject({ issueId: "issue-1", route: "/w/demo/issues", redactionStatus: "pending" });
  });

  it("requires a manager for redaction review and returns the reviewed status in demo mode", async () => {
    await expect(reviewUIEvidence(actor, "evidence-1", { status: "approved", reason: "Screenshot contains only seeded workspace data." }, "request-2", "key-2")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const manager = { ...actor, userId: "manager-1", role: "manager" as const };
    await expect(reviewUIEvidence(manager, "evidence-1", { status: "approved", reason: "Screenshot contains only seeded workspace data." }, "request-3", "key-3")).resolves.toMatchObject({ redactionStatus: "approved", reviewedBy: "manager-1" });
  });
});
