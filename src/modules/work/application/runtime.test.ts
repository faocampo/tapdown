import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { initiativeOperatingDetailSchema, projectOperatingDetailSchema, projectUpdateRecordSchema } from "./rollup-schemas";
import { workRuntime } from "./runtime";

const actor: TransitionActor = { userId: "u1", workspaceId: "workspace-curve", role: "admin", teamIds: ["team-web", "team-api"] };

describe("work runtime", () => {
  beforeEach(() => {
    process.env.KANBAN_PERSISTENCE_MODE = "demo";
  });
  afterEach(() => vi.unstubAllEnvs());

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
    const search = await workRuntime.search({ ...actor, role: "member" }, { query: "navigation", pageSize: 20 });
    const dashboard = await workRuntime.dashboard({ ...actor, role: "member" });
    expect(search.records.some((result) => result.type === "issue")).toBe(true);
    expect(search.records.some((result) => result.type === "project")).toBe(true);
    expect(search.records.every((result) => result.id !== "p4" && result.id !== "p5")).toBe(true);
    expect(dashboard.projects.every((project) => !["p4", "p5"].includes(project.id))).toBe(true);
    expect(dashboard.initiatives.map((initiative) => initiative.id)).toEqual(["i1"]);
    expect(dashboard.blockedCount).toBe(0);
    expect(dashboard.completedCount).toBeGreaterThanOrEqual(0);
    expect(dashboard.flow.dataQuality).toBe("unavailable");
    expect(dashboard.flow.daily).toEqual([]);
  });

  it("uses an opaque bounded search cursor without repeating results", async () => {
    const first = await workRuntime.search(actor, { query: "navigation", pageSize: 1 });
    expect(first.records).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const second = await workRuntime.search(actor, { query: "navigation", pageSize: 1, after: first.nextCursor ?? undefined });
    expect(second.records[0]?.id).not.toBe(first.records[0]?.id);
    await expect(workRuntime.search(actor, { query: "navigation", pageSize: 1, after: "invalid" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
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
      expect(after.records.length).toBe(before.records.length + 1);
    });

    it("rejects initiative creation for a member", async () => {
      await expect(workRuntime.createInitiative({ ...actor, role: "member" }, { name: "New" }, "key")).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("rejects workspace-wide initiative creation for a team manager", async () => {
      await expect(workRuntime.createInitiative({ ...actor, role: "manager" }, { name: "New" }, "key")).rejects.toMatchObject({ code: "FORBIDDEN" });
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

  it("archives and restores projects with optimistic versions", async () => {
    const created = await workRuntime.createProject(actor, {
      teamId: "team-web",
      workflowId: "wf-development",
      name: "Lifecycle project",
    }, "project-lifecycle-create");

    await expect(workRuntime.updateProject(actor, created.id, 99, { name: "Stale change" }, "project-lifecycle-stale")).rejects.toMatchObject({ code: "CONFLICT" });
    const archived = await workRuntime.updateProject(actor, created.id, 1, { archived: true }, "project-lifecycle-archive");
    expect(archived.version).toBe(2);
    expect((await workRuntime.listProjects(actor)).records.some((project) => project.id === created.id)).toBe(false);
    await expect(workRuntime.getProject(actor, created.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(workRuntime.updateProject(actor, created.id, 2, { name: "Hidden change" }, "project-lifecycle-hidden")).rejects.toMatchObject({ code: "NOT_FOUND" });

    const restored = await workRuntime.updateProject(actor, created.id, 2, { archived: false }, "project-lifecycle-restore");
    expect(restored.version).toBe(3);
    expect((await workRuntime.getProject(actor, created.id)).id).toBe(created.id);
  });

  it("archives and restores workspace initiatives with optimistic versions", async () => {
    const created = await workRuntime.createInitiative(actor, { name: "Lifecycle initiative" }, "initiative-lifecycle-create");
    const archived = await workRuntime.updateInitiative(actor, created.id, 1, { archived: true }, "initiative-lifecycle-archive");
    expect(archived.version).toBe(2);
    expect((await workRuntime.listInitiatives(actor)).records.some((initiative) => initiative.id === created.id)).toBe(false);
    await expect(workRuntime.getInitiative(actor, created.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(workRuntime.updateInitiative(actor, created.id, 2, { name: "Hidden change" }, "initiative-lifecycle-hidden")).rejects.toMatchObject({ code: "NOT_FOUND" });

    const restored = await workRuntime.updateInitiative(actor, created.id, 2, { archived: false }, "initiative-lifecycle-restore");
    expect(restored.version).toBe(3);
    expect((await workRuntime.getInitiative(actor, created.id)).id).toBe(created.id);
  });

  it("paginates projects and hides initiatives with no project in the actor's teams", async () => {
    const projects = await workRuntime.listProjects({ ...actor, role: "member" }, { pageSize: 1 });
    expect(projects.records).toHaveLength(1);
    expect(projects.nextCursor).toBeTruthy();
    const nextProjects = await workRuntime.listProjects({ ...actor, role: "member" }, { pageSize: 1, after: projects.nextCursor ?? undefined });
    expect(nextProjects.records[0]?.id).not.toBe(projects.records[0]?.id);
    const initiatives = await workRuntime.listInitiatives({ ...actor, role: "member" }, { pageSize: 100 });
    expect(initiatives.records.map((initiative) => initiative.id)).toEqual(["i1"]);
    await expect(workRuntime.listProjects(actor, { pageSize: 1, after: "invalid" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(workRuntime.listInitiatives(actor, { pageSize: 1, after: projects.nextCursor ?? undefined })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("derives project and initiative progress from canonical evidence", async () => {
    const projectPage = await workRuntime.listProjects(actor, { pageSize: 100 });
    const project = projectPage.records.find((candidate) => candidate.id === "p1");
    expect(project?.rollup).toMatchObject({
      projectId: "p1",
      progressSource: "issues",
      totalIssues: expect.any(Number),
      completedIssues: expect.any(Number),
      blockedIssues: expect.any(Number),
      datasetVersion: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(project?.progress).toBe(project?.rollup.progress);

    const initiative = await workRuntime.getInitiative(actor, "i1");
    expect(initiative.progress).toBe(initiative.rollup.progress);
    expect(initiative.rollup.projectIds).toEqual(initiative.projects.map((project) => project.id).sort());
    expect(initiative.rollup.projects.every((evidence) => /^[a-f0-9]{64}$/.test(evidence.datasetVersion))).toBe(true);
  });

  it("freezes server-authoritative project update evidence and detects later source changes", async () => {
    const project = await workRuntime.createProject(actor, {
      teamId: "team-web",
      workflowId: "wf-development",
      name: "Snapshot project",
    }, "snapshot-project-create");
    const issue = await workRuntime.createIssue(actor, {
      workspaceId: actor.workspaceId,
      teamId: "team-web",
      projectId: project.id,
      title: "Snapshot evidence",
      description: "",
      priority: "none",
      assigneeIds: [],
      labelIds: [],
    }, "snapshot-issue-create", "snapshot-request");

    const update = await workRuntime.createProjectUpdate(actor, project.id, {
      health: "at_risk",
      changeSummary: "Delivery risk changed.",
      confidence: 65,
      decisionsNeeded: ["Choose a mitigation"],
      ownerIds: [],
    }, "snapshot-update-create");
    const frozen = JSON.stringify(update.sourceSnapshot);
    expect(update).toMatchObject({
      projectId: project.id,
      healthTransition: { from: "on_track", to: "at_risk" },
      sourceSnapshot: {
        schemaVersion: 1,
        project: { id: project.id, version: 2, health: "at_risk" },
        rollup: { projectId: project.id, totalIssues: 1 },
      },
    });

    await workRuntime.updateIssue(actor, issue.id, { title: "Changed after publication" }, issue.version ?? 1, "snapshot-issue-change");
    const detail = await workRuntime.getProject(actor, project.id);
    expect(JSON.stringify(detail.latestUpdate?.sourceSnapshot)).toBe(frozen);
    expect(detail.updateStaleness).toMatchObject({ status: "stale", reasons: ["source_changed"] });
    expect(detail.currentSnapshotVersion).not.toBe(update.sourceSnapshot.datasetVersion);
    expect(() => projectUpdateRecordSchema.parse(JSON.parse(JSON.stringify(update)))).not.toThrow();
    expect(() => projectOperatingDetailSchema.parse(JSON.parse(JSON.stringify(detail)))).not.toThrow();
  });

  it("returns initiative detail that satisfies the published operating contract", async () => {
    const detail = await workRuntime.getInitiative(actor, "i1");
    expect(() => initiativeOperatingDetailSchema.parse(JSON.parse(JSON.stringify(detail)))).not.toThrow();
  });

  it("requires project management authority to publish an update", async () => {
    await expect(workRuntime.createProjectUpdate({ ...actor, role: "member" }, "p1", {
      health: "on_track",
      changeSummary: "Unauthorized update",
      confidence: 50,
      decisionsNeeded: [],
      ownerIds: [],
    }, "member-project-update")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects implicit fixture mode in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(workRuntime.listProjects(actor)).rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
  });
});
