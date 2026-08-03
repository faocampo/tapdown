import { createHash } from "node:crypto";

export type ProjectIssueEvidence = {
  id: string;
  stateId: string;
  stateCategory: string;
  blocked: boolean;
  version: number;
  updatedAt: string;
};

export type ProjectRollup = {
  projectId: string;
  progressSource: "issues" | "manual";
  progress: number;
  totalIssues: number;
  completedIssues: number;
  blockedIssues: number;
  issueIds: string[];
  completedIssueIds: string[];
  blockedIssueIds: string[];
  datasetVersion: string;
};

export type InitiativeProjectEvidence = {
  id: string;
  version: number;
  updatedAt: string;
  state: string;
  health: string;
  rollup: ProjectRollup;
};

export type InitiativeRollup = {
  initiativeId: string;
  progressSource: "projects" | "manual";
  progress: number;
  totalProjects: number;
  projectIds: string[];
  atRiskProjectIds: string[];
  datasetVersion: string;
  projects: Array<{
    id: string;
    progress: number;
    progressSource: ProjectRollup["progressSource"];
    totalIssues: number;
    completedIssues: number;
    blockedIssues: number;
    datasetVersion: string;
  }>;
};

export type ProjectUpdateSourceSnapshot = {
  schemaVersion: 1;
  datasetVersion: string;
  capturedAt: string;
  project: {
    id: string;
    version: number;
    state: string;
    health: string;
    updatedAt: string;
  };
  rollup: ProjectRollup;
  milestones: Array<Record<string, unknown>>;
  risks: Array<Record<string, unknown>>;
  decisions: Array<Record<string, unknown>>;
};

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const boundedProgress = (value: number | null | undefined) => Math.max(0, Math.min(100, Math.round(value ?? 0)));
const orderedIds = (values: string[]) => values.slice().sort((left, right) => left.localeCompare(right));

export function buildProjectRollup(input: {
  projectId: string;
  progressMode: "automatic" | "manual";
  manualProgress?: number | null;
  issues: ProjectIssueEvidence[];
}): ProjectRollup {
  const issues = input.issues
    .filter((issue) => issue.stateCategory !== "cancelled")
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id));
  const completed = issues.filter((issue) => issue.stateCategory === "completed");
  const blocked = issues.filter((issue) => issue.blocked);
  const progress = input.progressMode === "manual"
    ? boundedProgress(input.manualProgress)
    : issues.length ? Math.round((completed.length / issues.length) * 100) : 0;
  const evidence = {
    projectId: input.projectId,
    progressMode: input.progressMode,
    manualProgress: input.progressMode === "manual" ? boundedProgress(input.manualProgress) : null,
    issues: issues.map(({ id, stateId, stateCategory, blocked: isBlocked, version, updatedAt }) => ({
      id,
      stateId,
      stateCategory,
      blocked: isBlocked,
      version,
      updatedAt,
    })),
  };
  return {
    projectId: input.projectId,
    progressSource: input.progressMode === "manual" ? "manual" : "issues",
    progress,
    totalIssues: issues.length,
    completedIssues: completed.length,
    blockedIssues: blocked.length,
    issueIds: issues.map(({ id }) => id),
    completedIssueIds: completed.map(({ id }) => id),
    blockedIssueIds: blocked.map(({ id }) => id),
    datasetVersion: sha256(evidence),
  };
}

export function buildInitiativeRollup(input: {
  initiativeId: string;
  progressMode: "automatic" | "manual";
  manualProgress?: number | null;
  projects: InitiativeProjectEvidence[];
}): InitiativeRollup {
  const projects = input.projects.slice().sort((left, right) => left.id.localeCompare(right.id));
  const progress = input.progressMode === "manual"
    ? boundedProgress(input.manualProgress)
    : projects.length
      ? (() => {
          const weighted = projects.map((project) => ({
            weight: project.rollup.progressSource === "manual" ? 1 : Math.max(project.rollup.totalIssues, 1),
            progress: project.state === "completed" ? 100 : project.rollup.progress,
          }));
          const denominator = weighted.reduce((total, project) => total + project.weight, 0);
          return Math.round(weighted.reduce((total, project) => total + project.progress * project.weight, 0) / denominator);
        })()
      : 0;
  const projectEvidence = projects.map((project) => ({
    id: project.id,
    progress: project.rollup.progress,
    progressSource: project.rollup.progressSource,
    totalIssues: project.rollup.totalIssues,
    completedIssues: project.rollup.completedIssues,
    blockedIssues: project.rollup.blockedIssues,
    datasetVersion: project.rollup.datasetVersion,
  }));
  return {
    initiativeId: input.initiativeId,
    progressSource: input.progressMode === "manual" ? "manual" : "projects",
    progress,
    totalProjects: projects.length,
    projectIds: projects.map(({ id }) => id),
    atRiskProjectIds: orderedIds(projects.filter((project) => project.health !== "on_track").map(({ id }) => id)),
    datasetVersion: sha256({
      initiativeId: input.initiativeId,
      progressMode: input.progressMode,
      manualProgress: input.progressMode === "manual" ? boundedProgress(input.manualProgress) : null,
      projects: projects.map((project) => ({
        id: project.id,
        version: project.version,
        updatedAt: project.updatedAt,
        state: project.state,
        health: project.health,
        datasetVersion: project.rollup.datasetVersion,
      })),
    }),
    projects: projectEvidence,
  };
}

function normalizedRecords(records: Array<Record<string, unknown>>) {
  return records
    .map((record) => JSON.parse(JSON.stringify(record)) as Record<string, unknown>)
    .sort((left, right) => String(left.id ?? "").localeCompare(String(right.id ?? "")));
}

export function buildProjectUpdateSourceSnapshot(input: {
  capturedAt: string;
  project: ProjectUpdateSourceSnapshot["project"];
  rollup: ProjectRollup;
  milestones: Array<Record<string, unknown>>;
  risks: Array<Record<string, unknown>>;
  decisions: Array<Record<string, unknown>>;
}): ProjectUpdateSourceSnapshot {
  const milestones = normalizedRecords(input.milestones);
  const risks = normalizedRecords(input.risks);
  const decisions = normalizedRecords(input.decisions);
  const canonical = {
    schemaVersion: 1 as const,
    project: input.project,
    rollup: input.rollup,
    milestones,
    risks,
    decisions,
  };
  return {
    ...canonical,
    datasetVersion: sha256(canonical),
    capturedAt: new Date(input.capturedAt).toISOString(),
  };
}

export function evaluateProjectUpdateStaleness(
  latestUpdate: { id: string; createdAt: string | Date; sourceSnapshot: unknown } | null | undefined,
  currentDatasetVersion: string,
  now = new Date(),
  thresholdSeconds = 14 * 24 * 60 * 60,
) {
  if (!latestUpdate) {
    return {
      status: "missing" as const,
      reasons: ["no_update"] as const,
      ageSeconds: null,
      thresholdSeconds,
      latestUpdateId: null,
      snapshotDatasetVersion: null,
      currentDatasetVersion,
    };
  }
  const snapshot = latestUpdate.sourceSnapshot && typeof latestUpdate.sourceSnapshot === "object" && !Array.isArray(latestUpdate.sourceSnapshot)
    ? latestUpdate.sourceSnapshot as Record<string, unknown>
    : {};
  const snapshotDatasetVersion = typeof snapshot.datasetVersion === "string" ? snapshot.datasetVersion : null;
  const createdAt = new Date(latestUpdate.createdAt);
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / 1000));
  const reasons: Array<"source_changed" | "elapsed"> = [];
  if (snapshotDatasetVersion !== currentDatasetVersion) reasons.push("source_changed");
  if (ageSeconds >= thresholdSeconds) reasons.push("elapsed");
  return {
    status: reasons.length ? "stale" as const : "fresh" as const,
    reasons,
    ageSeconds,
    thresholdSeconds,
    latestUpdateId: latestUpdate.id,
    snapshotDatasetVersion,
    currentDatasetVersion,
  };
}
