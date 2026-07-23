import { z } from "zod";

const draftSchema = z.object({ title: z.string().max(240), description: z.string().max(100_000), teamId: z.string().max(128), priority: z.enum(["urgent", "high", "medium", "low", "none"]) });
export type IssueDraft = z.infer<typeof draftSchema>;

export function parseIssueDraft(value: string | null): IssueDraft | null {
  if (!value) return null;
  try { return draftSchema.parse(JSON.parse(value)); } catch { return null; }
}

export function issueDraftKey(workspaceId: string) { return `curve:issue-draft:${workspaceId}`; }
