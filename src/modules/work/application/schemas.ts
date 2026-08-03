import { z } from "zod";

export const issueCreateSchema = z.object({
  workspaceId: z.string().trim().min(1),
  teamId: z.string().trim().min(1),
  projectId: z.string().trim().min(1).optional(),
  stateId: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(240),
  description: z.string().max(100_000).default(""),
  priority: z.enum(["urgent", "high", "medium", "low", "none"]).default("none"),
  assigneeIds: z.array(z.string().trim().min(1)).max(24).default([]),
  labelIds: z.array(z.string().trim().min(1)).max(50).default([]),
  dueDate: z.iso.date().optional(),
});

// Browser and integration callers never choose tenant scope; the route derives it from the actor.
export const issueCreateRequestSchema = issueCreateSchema.omit({ workspaceId: true });

export const issueListQuerySchema = z.object({
  query: z.string().trim().max(200).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().trim().min(1).max(1_024).optional(),
  filter: z.string().trim().min(1).optional(),
  viewId: z.string().uuid().optional(),
})
  .refine(({ filter, viewId }) => !(filter && viewId), { message: "Use either filter or viewId, not both." })
  .refine(({ query, viewId }) => !(query && viewId), { message: "Saved-view scope cannot be combined with an ad hoc search query." });

export type IssueCreateInput = z.infer<typeof issueCreateSchema>;

const workListQuerySchema = z.object({
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().trim().min(1).max(1_024).optional(),
  filter: z.string().trim().min(1).optional(),
});

export const projectListQuerySchema = workListQuerySchema;
export const initiativeListQuerySchema = workListQuerySchema;
export const workspaceSearchQuerySchema = z.object({
  query: z.string().trim().min(1).max(200),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  after: z.string().trim().min(1).max(1_024).optional(),
});

export type ProjectListQueryInput = z.infer<typeof projectListQuerySchema>;
export type InitiativeListQueryInput = z.infer<typeof initiativeListQuerySchema>;
export type WorkspaceSearchQueryInput = z.infer<typeof workspaceSearchQuerySchema>;

export const projectCreateSchema = z.object({ teamId: z.string().min(1), workflowId: z.string().min(1), initiativeId: z.string().min(1).optional(), name: z.string().trim().min(1).max(200), description: z.string().max(10_000).default(""), state: z.enum(["planned", "active", "paused", "completed", "cancelled"]).default("planned"), health: z.enum(["on_track", "at_risk", "off_track"]).default("on_track"), startDate: z.iso.date().optional(), targetDate: z.iso.date().optional(), progressMode: z.enum(["manual", "automatic"]).default("automatic"), manualProgress: z.number().int().min(0).max(100).optional() });
export const projectPatchSchema = z.object({ version: z.number().int().positive(), name: z.string().trim().min(1).max(200).optional(), description: z.string().max(10_000).optional(), state: z.enum(["planned", "active", "paused", "completed", "cancelled"]).optional(), health: z.enum(["on_track", "at_risk", "off_track"]).optional(), targetDate: z.iso.date().nullable().optional(), progressMode: z.enum(["manual", "automatic"]).optional(), manualProgress: z.number().int().min(0).max(100).nullable().optional(), archived: z.boolean().optional() });
export const initiativeCreateSchema = z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(10_000).default(""), state: z.enum(["planned", "active", "completed", "cancelled"]).default("planned"), startDate: z.iso.date().optional(), targetDate: z.iso.date().optional(), progressMode: z.enum(["manual", "automatic"]).default("automatic"), manualProgress: z.number().int().min(0).max(100).optional() });
export const initiativePatchSchema = z.object({ version: z.number().int().positive(), name: z.string().trim().min(1).max(200).optional(), description: z.string().max(10_000).optional(), state: z.enum(["planned", "active", "completed", "cancelled"]).optional(), targetDate: z.iso.date().nullable().optional(), progressMode: z.enum(["manual", "automatic"]).optional(), manualProgress: z.number().int().min(0).max(100).nullable().optional(), archived: z.boolean().optional() });
export const projectUpdateSchema = z.object({ health: z.enum(["on_track", "at_risk", "off_track"]), changeSummary: z.string().trim().min(1).max(5_000), confidence: z.number().int().min(0).max(100), decisionsNeeded: z.array(z.string().trim().min(1).max(500)).max(30).default([]), ownerIds: z.array(z.string().uuid()).max(30).default([]), followUpAt: z.string().datetime().optional() }).strict();
export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;

export const issueTransitionSchema = z.object({
  toStateId: z.string().uuid(),
  reason: z.string().trim().max(500).optional(),
  expectedVersion: z.number().int().positive(),
});

export const aiProposalSchema = z.object({
  summary: z.string(),
  risks: z.array(z.string()),
  nextActions: z.array(z.string()),
  proposedChanges: z.array(
    z.object({
      field: z.enum(["title", "description", "priority", "labels", "state"]),
      before: z.unknown(),
      after: z.unknown(),
      reason: z.string(),
    }),
  ),
});

export const confirmedIssueChangeSchema = z.object({
  proposal: aiProposalSchema,
  confirmed: z.literal(true),
  expectedVersion: z.number().int().positive(),
});

export const filterSchema = z.object({
  groups: z.array(
    z.object({
      clauses: z.array(
        z.object({
          field: z.enum(["team", "initiative", "project", "state", "priority", "assignee", "label", "dueDate", "updatedAt"]),
          operator: z.enum(["is", "is_not", "contains", "before", "after"]),
          value: z.union([z.string(), z.array(z.string())]),
        }),
      ).min(1),
    }),
  ).min(1),
});
