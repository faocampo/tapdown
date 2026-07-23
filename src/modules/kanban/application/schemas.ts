import { z } from "zod";
import { CLASSES_OF_SERVICE, KANBAN_FLOW_KINDS, KANBAN_LIMIT_SCOPES } from "../domain/types";

export const classOfServiceSchema = z.enum(CLASSES_OF_SERVICE);

export const transitionIssueSchema = z.object({
  toStateId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().max(2_000).optional(),
  override: z.object({
    limitIds: z.array(z.string().min(1)).min(1),
    reason: z.string().trim().min(1).max(2_000),
  }).optional(),
});

const statePolicySchema = z.object({
  stateId: z.string().min(1), flowKind: z.enum(KANBAN_FLOW_KINDS), entryPolicy: z.string(), exitPolicy: z.string(),
  pullPolicy: z.string(), blockingPolicy: z.string(), completionPolicy: z.string(),
});

const limitSchema = z.object({
  id: z.string().min(1).default(() => crypto.randomUUID()), name: z.string().trim().min(1), scope: z.enum(KANBAN_LIMIT_SCOPES),
  stateIds: z.array(z.string()), maxItems: z.number().int().min(1), classOfService: classOfServiceSchema.optional(), allowOverride: z.boolean().default(true),
});

const sleSchema = z.object({
  id: z.string().min(1).default(() => crypto.randomUUID()), probability: z.number().int().min(1).max(100),
  targetSeconds: z.number().int().positive(), classOfService: classOfServiceSchema.optional(),
});

export const kanbanPolicyInputSchema = z.object({
  unitOfValueName: z.string().trim().min(1).default("Issue"), unitOfValueDescription: z.string().default("A customer or product outcome represented by one issue."),
  workingAgreement: z.string().trim().min(1), commitmentStateId: z.string().min(1), deliveryStateId: z.string().min(1),
  statePolicies: z.array(statePolicySchema), limits: z.array(limitSchema).min(1), serviceLevels: z.array(sleSchema).min(1),
  classPolicies: z.array(z.object({ key: classOfServiceSchema, name: z.string().min(1), color: z.string().min(1), description: z.string(), enabled: z.boolean(), managerOnly: z.boolean() })),
});

export const flowMetricsQuerySchema = z.object({
  workflowId: z.string().optional(), projectId: z.string().optional(), classOfService: classOfServiceSchema.optional(),
  from: z.coerce.date().optional(), to: z.coerce.date().optional(),
});
export const kanbanBoardQuerySchema = z.object({
  stateIds: z.array(z.string().min(1)).max(20).default([]),
  laneLimit: z.coerce.number().int().min(1).max(100).default(100),
});
export const flowMetricsResponseSchema = z.object({
  datasetVersion: z.string().regex(/^[0-9a-f]{64}$/),
  dataQuality: z.object({ exact: z.number().int().nonnegative(), estimated: z.number().int().nonnegative(), unavailable: z.number().int().nonnegative() }),
}).passthrough();

export const forecastSchema = z.object({
  teamId: z.string().min(1), workflowId: z.string().min(1), classOfService: classOfServiceSchema.optional(),
  mode: z.enum(["items_by_date", "date_for_items"]), historyDays: z.number().int().min(30).max(365).default(90),
  simulations: z.number().int().min(1_000).max(10_000).default(10_000), seed: z.number().int().default(42),
  horizonDays: z.number().int().min(1).max(365).optional(), itemCount: z.number().int().min(1).max(10_000).optional(),
}).superRefine((value, context) => {
  if (value.mode === "items_by_date" && !value.horizonDays) context.addIssue({ code: "custom", message: "horizonDays is required for items_by_date." });
  if (value.mode === "date_for_items" && !value.itemCount) context.addIssue({ code: "custom", message: "itemCount is required for date_for_items." });
});

export const cadenceSchema = z.object({
  type: z.enum(["team_kanban", "replenishment", "delivery_planning", "service_delivery", "operations", "risk"]),
  title: z.string().trim().min(1).max(160), teamId: z.string().optional(), workflowId: z.string().optional(),
  frequency: z.string().min(1), nextReviewAt: z.string().datetime(), requiredMetrics: z.array(z.string()).default([]),
  agenda: z.array(z.string().min(1)).default([]), facilitatorId: z.string().min(1), participants: z.array(z.string()).default([]),
  slackChannelId: z.string().optional(), reminderLeadSeconds: z.number().int().min(60).default(3600),
});

export const reviewSchema = z.object({
  cadenceId: z.string().min(1), title: z.string().trim().min(1), scheduledAt: z.string().datetime(),
});

export const experimentSchema = z.object({
  workflowId: z.string().min(1), title: z.string().trim().min(1), problem: z.string().trim().min(1), hypothesis: z.string().trim().min(1),
  baseline: z.record(z.string(), z.number()), target: z.record(z.string(), z.number()), ownerId: z.string().min(1), reviewAt: z.string().datetime(),
});

export const notificationPreferenceSchema = z.object({
  scopeType: z.enum(["user", "team", "view"]),
  scopeId: z.string().uuid().optional(),
  outcome: z.enum(["sle_warning", "sle_breach", "wip_violation", "fixed_date_risk", "bottleneck", "blocker_escalation", "stale_work", "review_reminder", "report_delivery", "view_updates"]),
  channel: z.enum(["in_app", "slack", "email"]),
  enabled: z.boolean(),
}).superRefine((value, context) => {
  if (value.scopeType === "user" && value.scopeId) context.addIssue({ code: "custom", path: ["scopeId"], message: "User preferences do not accept a scopeId." });
  if (value.scopeType !== "user" && !value.scopeId) context.addIssue({ code: "custom", path: ["scopeId"], message: "A team or view scopeId is required." });
});

export type TransitionIssueInput = z.infer<typeof transitionIssueSchema>;
export type KanbanPolicyInput = z.infer<typeof kanbanPolicyInputSchema>;
export type ForecastInput = z.infer<typeof forecastSchema>;
