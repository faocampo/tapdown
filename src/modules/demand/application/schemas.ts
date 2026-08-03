import { z } from "zod";
export const demandCreateSchema = z.object({ teamId: z.string().uuid().optional(), title: z.string().trim().min(1).max(240), description: z.string().max(10_000).optional(), classOfService: z.enum(["standard", "fixed_date", "expedite", "intangible"]).default("standard"), expectedValue: z.number().int().min(0).max(100).optional(), risk: z.number().int().min(0).max(100).optional(), dueDate: z.string().datetime().optional(), ownerId: z.string().uuid().optional(), projectId: z.string().uuid().optional(), metadata: z.record(z.string(), z.unknown()).default({}), source: z.object({ provider: z.string().trim().min(1).max(80), externalId: z.string().trim().max(300).optional(), sourceUrl: z.string().url().optional(), payload: z.record(z.string(), z.unknown()) }).optional() });
const futureSnooze = (value: { decision: string; snoozeUntil?: string }, context: z.RefinementCtx) => {
  if (value.decision !== "snoozed") return;
  if (!value.snoozeUntil || Date.parse(value.snoozeUntil) <= Date.now()) context.addIssue({ code: "custom", path: ["snoozeUntil"], message: "A future snoozeUntil timestamp is required." });
};
export const demandTriageSchema = z.object({ decision: z.enum(["accepted", "duplicate", "declined", "snoozed", "deferred"]), reason: z.string().trim().min(1).max(2_000), canonicalId: z.string().uuid().optional(), targetIssueId: z.string().uuid().optional(), snoozeUntil: z.string().datetime().optional() }).superRefine((value, context) => { futureSnooze(value, context); if (value.decision === "duplicate" && !value.canonicalId) context.addIssue({ code: "custom", path: ["canonicalId"], message: "A canonical demand item is required." }); });
export const bulkDemandTriageSchema = z.object({ demandIds: z.array(z.string().uuid()).min(1).max(50), decision: z.enum(["accepted", "declined", "deferred", "snoozed"]), reason: z.string().trim().min(1).max(2_000), snoozeUntil: z.string().datetime().optional() }).superRefine(futureSnooze);
export type DemandCreateInput = z.infer<typeof demandCreateSchema>;
export type DemandTriageInput = z.infer<typeof demandTriageSchema>;
export type BulkDemandTriageInput = z.infer<typeof bulkDemandTriageSchema>;
