import { z } from "zod";

export const projectRollupSchema = z.object({
  projectId: z.string(),
  progressSource: z.enum(["issues", "manual"]),
  progress: z.number().int().min(0).max(100),
  totalIssues: z.number().int().nonnegative(),
  completedIssues: z.number().int().nonnegative(),
  blockedIssues: z.number().int().nonnegative(),
  issueIds: z.array(z.string()),
  completedIssueIds: z.array(z.string()),
  blockedIssueIds: z.array(z.string()),
  datasetVersion: z.string().length(64),
}).strict();

export const initiativeRollupSchema = z.object({
  initiativeId: z.string(),
  progressSource: z.enum(["projects", "manual"]),
  progress: z.number().int().min(0).max(100),
  totalProjects: z.number().int().nonnegative(),
  projectIds: z.array(z.string()),
  atRiskProjectIds: z.array(z.string()),
  datasetVersion: z.string().length(64),
  projects: z.array(z.object({
    id: z.string(),
    progress: z.number().int().min(0).max(100),
    progressSource: z.enum(["issues", "manual"]),
    totalIssues: z.number().int().nonnegative(),
    completedIssues: z.number().int().nonnegative(),
    blockedIssues: z.number().int().nonnegative(),
    datasetVersion: z.string().length(64),
  }).strict()),
}).strict();

const frozenRecordSchema = z.record(z.string(), z.unknown());

export const projectUpdateSourceSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  datasetVersion: z.string().length(64),
  capturedAt: z.string().datetime(),
  project: z.object({
    id: z.string(),
    version: z.number().int().positive(),
    state: z.string(),
    health: z.string(),
    updatedAt: z.string().datetime(),
  }).strict(),
  rollup: projectRollupSchema,
  milestones: z.array(frozenRecordSchema),
  risks: z.array(frozenRecordSchema),
  decisions: z.array(frozenRecordSchema),
}).strict();

export const projectUpdateStalenessSchema = z.object({
  status: z.enum(["missing", "fresh", "stale"]),
  reasons: z.array(z.enum(["no_update", "source_changed", "elapsed"])),
  ageSeconds: z.number().int().nonnegative().nullable(),
  thresholdSeconds: z.number().int().positive(),
  latestUpdateId: z.string().nullable(),
  snapshotDatasetVersion: z.string().length(64).nullable(),
  currentDatasetVersion: z.string().length(64),
}).strict();

export const projectUpdateRecordSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  projectId: z.string(),
  sourceSnapshot: projectUpdateSourceSnapshotSchema,
  health: z.enum(["on_track", "at_risk", "off_track"]),
  changeSummary: z.string(),
  confidence: z.number().int().min(0).max(100),
  decisionsNeeded: z.array(z.string()),
  ownerIds: z.array(z.string()),
  followUpAt: z.string().datetime().nullable().optional(),
  createdBy: z.string(),
  createdAt: z.string().datetime(),
  healthTransition: z.object({ from: z.string(), to: z.string() }).strict().optional(),
}).strict();

export const projectOperatingDetailSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  name: z.string(),
  state: z.string(),
  health: z.string(),
  progressMode: z.enum(["manual", "automatic"]),
  progress: z.number().int().min(0).max(100),
  rollup: projectRollupSchema,
  currentSnapshotVersion: z.string().length(64),
  updateStaleness: projectUpdateStalenessSchema,
  latestUpdate: projectUpdateRecordSchema.nullable(),
  issues: z.array(z.object({ id: z.string(), identifier: z.string(), title: z.string() }).passthrough()),
  milestones: z.array(frozenRecordSchema),
  risks: z.array(frozenRecordSchema),
  decisions: z.array(frozenRecordSchema),
  updates: z.array(projectUpdateRecordSchema),
}).passthrough();

export const initiativeOperatingDetailSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  name: z.string(),
  state: z.string(),
  progressMode: z.enum(["manual", "automatic"]),
  progress: z.number().int().min(0).max(100),
  rollup: initiativeRollupSchema,
  projects: z.array(z.object({
    id: z.string(),
    name: z.string(),
    progress: z.number().int().min(0).max(100),
    rollup: projectRollupSchema,
  }).passthrough()),
}).passthrough();
