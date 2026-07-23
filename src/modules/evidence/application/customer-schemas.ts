import { z } from "zod";

export const customerConsentClassSchema = z.enum(["internal", "customer_approved", "restricted"]);
export const customerRetentionClassSchema = z.enum(["standard", "extended", "legal_hold"]);
export const evidenceReviewStatusSchema = z.enum(["proposed", "accepted", "rejected"]);
export const evidenceTargetTypeSchema = z.enum(["issue", "project", "saved_view", "customer_request", "customer", "opportunity"]);

export const evidenceLinkInputSchema = z.object({
  targetType: evidenceTargetTypeSchema,
  targetId: z.string().min(1).max(200),
}).strict();

export const customerSchema = z.object({
  name: z.string().trim().min(1).max(200),
  segment: z.string().trim().max(120).optional(),
  consentClass: customerConsentClassSchema,
  retentionClass: customerRetentionClassSchema.default("standard"),
  retentionUntil: z.string().datetime().optional(),
}).strict();

export const customerRequestSchema = z.object({
  customerId: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(240),
  quote: z.string().max(10_000).optional(),
  sourceSystem: z.string().trim().min(1).max(100),
  sourceExternalId: z.string().trim().max(300).optional(),
  sensitivity: customerConsentClassSchema.default("internal"),
  retentionUntil: z.string().datetime().optional(),
  valueScore: z.number().int().min(0).max(100).optional(),
  riskScore: z.number().int().min(0).max(100).optional(),
  linkedIssueId: z.string().min(1).max(200).optional(),
  linkedProjectId: z.string().min(1).max(200).optional(),
}).strict();

export const evidenceSchema = z.object({
  customerId: z.string().min(1).max(200).optional(),
  requestId: z.string().min(1).max(200).optional(),
  kind: z.string().trim().min(1).max(80),
  quote: z.string().trim().min(1).max(10_000),
  sourceUrl: z.string().url().optional(),
  sourceSystem: z.string().trim().min(1).max(100).default("manual"),
  sourceExternalId: z.string().trim().max(300).optional(),
  sensitivity: customerConsentClassSchema,
  retentionUntil: z.string().datetime().optional(),
  modelVersion: z.string().trim().max(100).optional(),
  extractorVersion: z.string().trim().max(100).optional(),
  promptReference: z.string().trim().max(500).optional(),
  inputReferences: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  confidence: z.number().int().min(0).max(100).optional(),
  links: z.array(evidenceLinkInputSchema).max(100).default([]),
}).strict().superRefine((value, context) => {
  const seen = new Set<string>();
  for (const link of value.links) {
    const key = `${link.targetType}:${link.targetId}`;
    if (seen.has(key)) context.addIssue({ code: "custom", message: "Evidence links must be unique.", path: ["links"] });
    seen.add(key);
  }
});

export const customerInsightQuerySchema = z.object({
  customerId: z.string().min(1).max(200).optional(),
  projectId: z.string().min(1).max(200).optional(),
  viewId: z.string().min(1).max(200).optional(),
  issueId: z.string().min(1).max(200).optional(),
  segment: z.string().trim().max(120).optional(),
  theme: z.string().trim().max(120).optional(),
  sensitivity: customerConsentClassSchema.optional(),
  reviewStatus: evidenceReviewStatusSchema.optional(),
  opportunityReviewStatus: evidenceReviewStatusSchema.optional(),
  includeInternal: z.boolean().default(false),
  pageSize: z.number().int().min(1).max(200).default(50),
}).strict().superRefine((value, context) => {
  const contexts = [value.projectId, value.viewId, value.issueId].filter(Boolean);
  if (contexts.length > 1) context.addIssue({ code: "custom", message: "Only one contextual target may be queried at a time." });
});

export const customerInsightAggregationSchema = z.object({
  evidenceIds: z.array(z.string().min(1).max(200)).max(500).default([]),
  projectId: z.string().min(1).max(200).optional(),
  viewId: z.string().min(1).max(200).optional(),
  modelVersion: z.string().trim().min(1).max(100).default("curve-keyword-cluster-v1"),
  extractorVersion: z.string().trim().min(1).max(100).default("curve-evidence-extractor-v1"),
  promptReference: z.string().trim().min(1).max(500).default("builtin:customer-theme-v1"),
  inputReferences: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
}).strict().superRefine((value, context) => {
  if (value.projectId && value.viewId) context.addIssue({ code: "custom", message: "Aggregation may target a project or saved view, not both." });
});

export const opportunityReviewSchema = z.object({
  decision: z.enum(["accepted", "rejected"]),
  reason: z.string().trim().min(1).max(2_000),
}).strict();
export const evidenceReviewSchema = opportunityReviewSchema;

export type CustomerInput = z.infer<typeof customerSchema>;
export type CustomerRequestInput = z.infer<typeof customerRequestSchema>;
export type EvidenceInput = z.infer<typeof evidenceSchema>;
export type CustomerInsightQuery = z.infer<typeof customerInsightQuerySchema>;
export type CustomerInsightAggregationInput = z.infer<typeof customerInsightAggregationSchema>;
export type OpportunityReviewInput = z.infer<typeof opportunityReviewSchema>;

export function customerInsightQueryFromSearchParams(params: URLSearchParams) {
  const value = (name: string) => params.get(name) || undefined;
  const pageSize = value("pageSize");
  return customerInsightQuerySchema.parse({
    customerId: value("customerId"),
    projectId: value("projectId"),
    viewId: value("viewId"),
    issueId: value("issueId"),
    segment: value("segment"),
    theme: value("theme"),
    sensitivity: value("sensitivity"),
    reviewStatus: value("reviewStatus"),
    opportunityReviewStatus: value("opportunityReviewStatus"),
    includeInternal: value("includeInternal") === "true",
    pageSize: pageSize ? Number(pageSize) : undefined,
  });
}
