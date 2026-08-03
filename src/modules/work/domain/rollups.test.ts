import { describe, expect, it } from "vitest";
import { buildInitiativeRollup, buildProjectRollup, buildProjectUpdateSourceSnapshot, evaluateProjectUpdateStaleness } from "./rollups";

const issue = (id: string, stateCategory: string, blocked = false) => ({
  id,
  stateId: `state-${stateCategory}`,
  stateCategory,
  blocked,
  version: 1,
  updatedAt: "2026-07-23T00:00:00.000Z",
});

describe("project and initiative rollups", () => {
  it("derives automatic project progress and evidence from canonical issues", () => {
    const rollup = buildProjectRollup({
      projectId: "project-1",
      progressMode: "automatic",
      issues: [issue("issue-3", "cancelled"), issue("issue-2", "started", true), issue("issue-1", "completed")],
    });
    expect(rollup).toMatchObject({
      progressSource: "issues",
      progress: 50,
      totalIssues: 2,
      completedIssues: 1,
      blockedIssues: 1,
      issueIds: ["issue-1", "issue-2"],
      completedIssueIds: ["issue-1"],
      blockedIssueIds: ["issue-2"],
    });
  });

  it("keeps manual progress explicit while retaining issue evidence", () => {
    const rollup = buildProjectRollup({ projectId: "project-1", progressMode: "manual", manualProgress: 73, issues: [issue("issue-1", "completed")] });
    expect(rollup).toMatchObject({ progressSource: "manual", progress: 73, totalIssues: 1, completedIssues: 1 });
  });

  it("derives initiative progress from contributing project rollups", () => {
    const first = buildProjectRollup({ projectId: "project-1", progressMode: "automatic", issues: [issue("issue-1", "completed")] });
    const second = buildProjectRollup({ projectId: "project-2", progressMode: "automatic", issues: [issue("issue-2", "started")] });
    const rollup = buildInitiativeRollup({
      initiativeId: "initiative-1",
      progressMode: "automatic",
      projects: [
        { id: "project-2", version: 1, updatedAt: "2026-07-23T00:00:00.000Z", state: "active", health: "at_risk", rollup: second },
        { id: "project-1", version: 1, updatedAt: "2026-07-23T00:00:00.000Z", state: "active", health: "on_track", rollup: first },
      ],
    });
    expect(rollup).toMatchObject({ progressSource: "projects", progress: 50, totalProjects: 2, projectIds: ["project-1", "project-2"], atRiskProjectIds: ["project-2"] });
  });

  it("freezes deterministic update evidence and detects material or elapsed staleness", () => {
    const rollup = buildProjectRollup({ projectId: "project-1", progressMode: "automatic", issues: [issue("issue-1", "completed")] });
    const snapshot = buildProjectUpdateSourceSnapshot({
      capturedAt: "2026-07-23T12:00:00.000Z",
      project: { id: "project-1", version: 2, state: "active", health: "on_track", updatedAt: "2026-07-23T12:00:00.000Z" },
      rollup,
      milestones: [{ id: "milestone-1", status: "planned" }],
      risks: [],
      decisions: [],
    });
    const repeat = buildProjectUpdateSourceSnapshot({ ...snapshot, capturedAt: "2026-07-24T12:00:00.000Z" });
    expect(repeat.datasetVersion).toBe(snapshot.datasetVersion);
    expect(evaluateProjectUpdateStaleness({ id: "update-1", createdAt: snapshot.capturedAt, sourceSnapshot: snapshot }, snapshot.datasetVersion, new Date("2026-07-24T12:00:00.000Z"))).toMatchObject({ status: "fresh", reasons: [] });
    expect(evaluateProjectUpdateStaleness({ id: "update-1", createdAt: snapshot.capturedAt, sourceSnapshot: snapshot }, "changed", new Date("2026-08-10T12:00:00.000Z"))).toMatchObject({ status: "stale", reasons: ["source_changed", "elapsed"] });
  });
});
