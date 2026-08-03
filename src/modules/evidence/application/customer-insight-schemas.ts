import { z } from "zod";
import {
  customerConsentClassSchema,
  evidenceReviewStatusSchema,
  evidenceTargetTypeSchema,
} from "./customer-schemas";

export const contextualEvidenceLinkSchema = z.object({
  id: z.string(),
  targetType: evidenceTargetTypeSchema,
  targetId: z.string(),
}).strict();

export const contextualEvidenceSchema = z.object({
  id: z.string(),
  kind: z.string(),
  quote: z.string(),
  sourceUrl: z.string().nullable(),
  sourceSystem: z.string(),
  sourceExternalId: z.string().nullable(),
  sensitivity: customerConsentClassSchema,
  reviewStatus: evidenceReviewStatusSchema,
  confidence: z.number().int().min(0).max(100).nullable(),
  customer: z.object({
    id: z.string(),
    name: z.string(),
    segment: z.string().nullable(),
  }).strict().nullable(),
  request: z.object({
    id: z.string(),
    title: z.string(),
    valueScore: z.number().int().min(0).max(100).nullable(),
    riskScore: z.number().int().min(0).max(100).nullable(),
  }).strict().nullable(),
  links: z.array(contextualEvidenceLinkSchema),
  themeIds: z.array(z.string()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();

export const customerThemeSchema = z.object({
  id: z.string(),
  themeKey: z.string(),
  title: z.string(),
  description: z.string(),
  evidenceIds: z.array(z.string()),
  datasetVersion: z.string(),
  modelVersion: z.string(),
  extractorVersion: z.string().nullable(),
  promptReference: z.string().nullable(),
  inputReferences: z.array(z.string()),
  confidence: z.number().int().min(0).max(100).nullable(),
  reviewStatus: evidenceReviewStatusSchema,
  reviewedBy: z.string().nullable(),
  reviewedAt: z.string().datetime().nullable(),
  reviewReason: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();

export const customerInsightResponseSchema = z.object({
  target: z.object({
    type: z.enum(["workspace", "project", "saved_view", "issue", "customer"]),
    id: z.string().nullable(),
  }).strict(),
  evidence: z.array(contextualEvidenceSchema),
  themes: z.array(customerThemeSchema),
  totalEvidence: z.number().int().nonnegative(),
  totalThemes: z.number().int().nonnegative(),
  datasetVersion: z.string().length(64),
  generatedAt: z.string().datetime(),
  privacy: z.object({
    policy: z.literal("manager_scoped_customer_evidence_v1"),
    restrictedExcluded: z.literal(true),
    expiredExcluded: z.literal(true),
    internalIncluded: z.boolean(),
  }).strict(),
}).strict();

export const customerThemeAggregationResponseSchema = z.object({
  datasetVersion: z.string().length(64),
  modelVersion: z.string(),
  extractorVersion: z.string(),
  promptReference: z.string(),
  evidenceCount: z.number().int().positive(),
  candidates: z.array(customerThemeSchema),
}).strict();

export const customerThemeReviewResponseSchema = customerThemeSchema;

export type CustomerInsightResponse = z.infer<typeof customerInsightResponseSchema>;
export type CustomerTheme = z.infer<typeof customerThemeSchema>;
