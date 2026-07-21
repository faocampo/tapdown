import { z } from "zod";

export const issueCreateSchema = z.object({
  workspaceId: z.string().uuid(),
  teamId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(240),
  description: z.string().max(100_000).default(""),
  priority: z.enum(["urgent", "high", "medium", "low", "none"]).default("none"),
  assigneeIds: z.array(z.string().uuid()).max(24).default([]),
  labelIds: z.array(z.string().uuid()).max(50).default([]),
  dueDate: z.iso.date().optional(),
});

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
