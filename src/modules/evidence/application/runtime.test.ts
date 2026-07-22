import { afterEach, describe, expect, it } from "vitest";
import { createUIEvidence } from "./runtime";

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
});
