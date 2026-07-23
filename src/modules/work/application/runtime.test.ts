import { describe, expect, it, beforeEach } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { workRuntime } from "./runtime";

const actor: TransitionActor = { userId: "u1", workspaceId: "workspace-curve", role: "admin", teamIds: ["team-web", "team-api"] };

describe("work runtime", () => {
  beforeEach(() => {
    process.env.KANBAN_PERSISTENCE_MODE = "demo";
  });

  it("filters demo work by the actor's team scope", async () => {
    const page = await workRuntime.listIssues({ ...actor, role: "member" }, { size: 100 });
    expect(page.records.every((issue) => ["team-web", "team-api"].includes(issue.teamId))).toBe(true);
    expect(page.records.some((issue) => issue.teamId === "team-ai")).toBe(false);
  });

  it("requires the authenticated workspace route slug in bootstrap", async () => {
    const matching = await workRuntime.bootstrap(actor, "curve");
    expect(matching.workspace.slug).toBe("curve");
    await expect(workRuntime.bootstrap(actor, "other-workspace")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("returns a stable cursor for bounded issue pages", async () => {
    const first = await workRuntime.listIssues(actor, { size: 2 });
    expect(first.records).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = await workRuntime.listIssues(actor, { size: 2, cursor: first.nextCursor ?? undefined });
    expect(second.records).toHaveLength(2);
    expect(second.records.map((issue) => issue.id)).not.toEqual(expect.arrayContaining(first.records.map((issue) => issue.id)));
  });

  it("keeps search and dashboard scoped to the same visible dataset", async () => {
    const search = await workRuntime.search({ ...actor, role: "member" }, "web");
    const dashboard = await workRuntime.dashboard({ ...actor, role: "member" });
    expect(search.every((result) => result.type === "issue")).toBe(true);
    expect(dashboard.blockedCount).toBe(0);
    expect(dashboard.completedCount).toBeGreaterThanOrEqual(0);
    expect(dashboard.flow.dataQuality).toBe("unavailable");
    expect(dashboard.flow.daily).toEqual([]);
  });

  it("keeps explicit fixture-mode creation in the in-memory demo boundary", async () => {
    const issue = await workRuntime.createIssue(actor, { workspaceId: "workspace-curve", teamId: "team-web", title: "New", description: "", priority: "none", assigneeIds: [], labelIds: [] }, "key", "request");
    expect(issue.identifier).toMatch(/^WEB-/);
    expect((await workRuntime.findIssue(actor, issue.identifier))?.title).toBe("New");
  });

  describe("editComment", () => {
    it("updates a comment by its author", async () => {
      const comment = await workRuntime.editComment(actor, "issue-1", "c2", "Updated body", "key-1");
      expect(comment.body).toBe("Updated body");
      expect(comment.editedAt).toBeTruthy();
      const issue = await workRuntime.findIssue(actor, "issue-1");
      expect(issue?.comments.find((candidate) => candidate.id === "c2")?.body).toBe("Updated body");
    });

    it("rejects editing a comment by another user", async () => {
      await expect(workRuntime.editComment(actor, "issue-1", "c1", "Updated body", "key-2")).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("rejects an empty edited body", async () => {
      await expect(workRuntime.editComment(actor, "issue-1", "c2", "   ", "key-3")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    });
  });

  describe("createInitiative", () => {
    it("creates an initiative for an admin", async () => {
      const before = await workRuntime.listInitiatives(actor);
      const created = await workRuntime.createInitiative(actor, { name: "New initiative", description: "Desc", state: "planned", targetDate: "2026-12-31" }, "key");
      expect(created.name).toBe("New initiative");
      const after = await workRuntime.listInitiatives(actor);
      expect(after.length).toBe(before.length + 1);
    });

    it("rejects initiative creation for a member", async () => {
      await expect(workRuntime.createInitiative({ ...actor, role: "member" }, { name: "New" }, "key")).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });

  describe("updateInitiative", () => {
    it("updates an initiative for an admin", async () => {
      const updated = await workRuntime.updateInitiative(actor, "i1", 1, { name: "Renamed initiative", description: "Updated description", state: "active", targetDate: "2026-12-31", manualProgress: 75 }, "key");
      expect(updated.name).toBe("Renamed initiative");
      expect(updated.state).toBe("active");
      expect(updated.progress).toBe(75);
    });

    it("rejects initiative updates for a member", async () => {
      await expect(workRuntime.updateInitiative({ ...actor, role: "member" }, "i1", 1, { name: "Renamed" }, "key")).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });
});
