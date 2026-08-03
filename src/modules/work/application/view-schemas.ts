import { z } from "zod";
import { filterAstSchema } from "./filter";

export const savedViewScopeIssueSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  teamId: z.string(),
  projectId: z.string().nullable(),
  stateId: z.string(),
  priority: z.string(),
  classOfService: z.string().optional(),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const savedViewScopeSchema = z.object({
  view: z.object({
    id: z.string().uuid(),
    name: z.string(),
    version: z.number().int().positive(),
    visibility: z.enum(["private", "team", "workspace"]),
    teamId: z.string().nullable(),
    definition: filterAstSchema,
  }),
  issueIds: z.array(z.string()),
  items: z.array(savedViewScopeIssueSchema),
  total: z.number().int().nonnegative(),
  filterHash: z.string().length(64),
  datasetVersion: z.string().length(64),
  generatedAt: z.string().datetime(),
});

export type SavedViewScope = z.infer<typeof savedViewScopeSchema>;
export type SavedViewScopeIssue = z.infer<typeof savedViewScopeIssueSchema>;
