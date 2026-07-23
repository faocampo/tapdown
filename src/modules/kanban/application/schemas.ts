import { z } from "zod";
import { CLASSES_OF_SERVICE, KANBAN_FLOW_KINDS, KANBAN_LIMIT_SCOPES } from "../domain/types";

export const classOfServiceSchema = z.enum(CLASSES_OF_SERVICE);

export const transitionIssueSchema = z.object({
  toStateId: z.string().min(1).max(100),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().max(2_000).optional(),
  override: z.object({
    limitIds: z.array(z.string().min(1).max(100)).min(1).max(100),
    reason: z.string().trim().min(1).max(2_000),
  }).optional(),
});

const statePolicySchema = z.object({
  stateId: z.string().min(1).max(100), flowKind: z.enum(KANBAN_FLOW_KINDS), entryPolicy: z.string().max(5_000), exitPolicy: z.string().max(5_000),
  pullPolicy: z.string().max(5_000), blockingPolicy: z.string().max(5_000), completionPolicy: z.string().max(5_000),
});

const limitSchema = z.object({
  id: z.string().min(1).max(100).default(() => crypto.randomUUID()), name: z.string().trim().min(1).max(160), scope: z.enum(KANBAN_LIMIT_SCOPES),
  stateIds: z.array(z.string().min(1).max(100)).max(100), maxItems: z.number().int().min(1).max(100_000), classOfService: classOfServiceSchema.optional(), allowOverride: z.boolean().default(true),
});

const sleSchema = z.object({
  id: z.string().min(1).max(100).default(() => crypto.randomUUID()), probability: z.number().int().min(1).max(100),
  targetSeconds: z.number().int().positive().max(315_360_000), classOfService: classOfServiceSchema.optional(),
});

export const kanbanPolicyInputSchema = z.object({
  unitOfValueName: z.string().trim().min(1).max(120).default("Issue"), unitOfValueDescription: z.string().max(2_000).default("A customer or product outcome represented by one issue."),
  workingAgreement: z.string().trim().min(1).max(20_000), commitmentStateId: z.string().min(1).max(100), deliveryStateId: z.string().min(1).max(100),
  statePolicies: z.array(statePolicySchema).min(1).max(100), limits: z.array(limitSchema).min(1).max(100), serviceLevels: z.array(sleSchema).min(1).max(5),
  classPolicies: z.array(z.object({ key: classOfServiceSchema, name: z.string().min(1).max(120), color: z.string().min(1).max(40), description: z.string().max(2_000), enabled: z.boolean(), managerOnly: z.boolean() })).max(4),
});

export const flowMetricsQuerySchema = z.object({
  workflowId: z.string().max(100).optional(), projectId: z.string().max(100).optional(), classOfService: classOfServiceSchema.optional(),
  from: z.coerce.date().optional(), to: z.coerce.date().optional(),
}).superRefine((input, context) => {
  if (input.from && input.to && input.from > input.to) context.addIssue({ code: "custom", path: ["from"], message: "from must not be after to." });
  if (input.from && input.to && input.to.getTime() - input.from.getTime() > 366 * 86_400_000) context.addIssue({ code: "custom", path: ["to"], message: "Metric ranges cannot exceed 366 days." });
});
export const kanbanBoardQuerySchema = z.object({
  stateIds: z.array(z.string().min(1)).max(20).default([]),
  laneLimit: z.coerce.number().int().min(1).max(100).default(100),
});
export const flowMetricsResponseSchema = z.object({
  datasetVersion: z.string().regex(/^[0-9a-f]{64}$/),
  generatedAt: z.string().datetime(),
  sourceWatermark: z.string().datetime().nullable(),
  dataQuality: z.object({ exact: z.number().int().nonnegative(), estimated: z.number().int().nonnegative(), unavailable: z.number().int().nonnegative() }),
  exclusions: z.object({
    estimatedHistory: z.number().int().nonnegative(),
    unavailableHistory: z.number().int().nonnegative(),
    cancelledRuns: z.number().int().nonnegative(),
    cycleTimePolicy: z.string().min(1),
    forecastPolicy: z.string().min(1),
  }),
}).passthrough();

export const forecastSchema = z.object({
  teamId: z.string().min(1).max(100), workflowId: z.string().min(1).max(100), classOfService: classOfServiceSchema.optional(),
  mode: z.enum(["items_by_date", "date_for_items"]), historyDays: z.number().int().min(30).max(365).default(90),
  simulations: z.number().int().min(1_000).max(10_000).default(10_000), seed: z.number().int().default(42),
  horizonDays: z.number().int().min(1).max(365).optional(), itemCount: z.number().int().min(1).max(10_000).optional(),
}).superRefine((value, context) => {
  if (value.mode === "items_by_date" && !value.horizonDays) context.addIssue({ code: "custom", message: "horizonDays is required for items_by_date." });
  if (value.mode === "date_for_items" && !value.itemCount) context.addIssue({ code: "custom", message: "itemCount is required for date_for_items." });
});

export const cadenceSchema = z.object({
  type: z.enum(["team_kanban", "replenishment", "delivery_planning", "service_delivery", "operations", "risk"]),
  title: z.string().trim().min(1).max(160), teamId: z.string().max(100).optional(), workflowId: z.string().max(100).optional(),
  frequency: z.string().min(1).max(100), nextReviewAt: z.string().datetime(), requiredMetrics: z.array(z.string().min(1).max(80)).max(30).default([]),
  agenda: z.array(z.string().min(1).max(1_000)).max(50).default([]), facilitatorId: z.string().min(1).max(100), participants: z.array(z.string().min(1).max(100)).max(100).default([]),
  slackChannelId: z.string().max(100).optional(), reminderLeadSeconds: z.number().int().min(60).max(2_592_000).default(3600),
});

export const cadenceUpdateSchema = cadenceSchema.partial().extend({
  id: z.string().min(1).max(100),
  requiredMetrics: z.array(z.string().min(1).max(80)).max(30).optional(),
  agenda: z.array(z.string().min(1).max(1_000)).max(50).optional(),
  participants: z.array(z.string().min(1).max(100)).max(100).optional(),
  reminderLeadSeconds: z.number().int().min(60).max(2_592_000).optional(),
}).refine((value) => Object.keys(value).some((key) => key !== "id"), {
  message: "At least one cadence field is required.",
});

export const reviewSchema = z.object({
  cadenceId: z.string().min(1).max(100), title: z.string().trim().min(1).max(160), scheduledAt: z.string().datetime(),
});

export const reviewStartSchema = z.object({
  teamId: z.string().min(1).max(100),
});

export const reviewDecisionSchema = z.object({
  text: z.string().trim().min(1).max(5_000),
  ownerId: z.string().min(1).max(100),
  dueAt: z.string().datetime().optional(),
  links: z.array(z.object({
    targetType: z.enum(["issue", "project", "initiative", "experiment", "policy"]),
    targetId: z.string().uuid(),
  }).strict()).max(50).default([]),
}).strict();

export const reviewDecisionUpdateSchema = z.object({
  completed: z.boolean(),
}).strict();

export const reviewDecisionRecordSchema = z.object({
  id: z.string().uuid(),
  reviewId: z.string().uuid(),
  text: z.string(),
  ownerId: z.string().uuid(),
  dueAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  links: z.array(z.object({
    targetType: z.enum(["issue", "project", "initiative", "experiment", "policy"]),
    targetId: z.string().uuid(),
  }).strict()),
  createdAt: z.string().datetime(),
}).strict();

export const replenishmentDecisionRecordSchema = z.object({
  id: z.string().uuid(),
  teamId: z.string().uuid(),
  workflowId: z.string().uuid(),
  issueId: z.string().uuid(),
  decision: z.enum(["selected", "deferred", "rejected"]),
  rank: z.number().int().nullable(),
  reason: z.string().nullable(),
  actorId: z.string().uuid(),
  decidedAt: z.string().datetime(),
}).strict();

const metricRecordSchema = z.record(z.string().min(1).max(80), z.number().finite()).superRefine((value, context) => {
  if (Object.keys(value).length > 50) context.addIssue({ code: "custom", message: "At most 50 metrics are allowed." });
});

export const experimentSchema = z.object({
  workflowId: z.string().min(1).max(100), title: z.string().trim().min(1).max(160), problem: z.string().trim().min(1).max(10_000), hypothesis: z.string().trim().min(1).max(10_000),
  baseline: metricRecordSchema, target: metricRecordSchema, ownerId: z.string().min(1).max(100), reviewAt: z.string().datetime(),
  baselineStart: z.string().datetime().optional(), baselineEnd: z.string().datetime().optional(),
  proposedChange: z.record(z.string().min(1).max(80), z.union([z.string().max(2_000), z.number().finite(), z.boolean(), z.null()])).superRefine((value, context) => {
    if (Object.keys(value).length > 50) context.addIssue({ code: "custom", message: "At most 50 proposed change fields are allowed." });
  }).default({}),
});

export const experimentUpdateSchema = z.object({
  id: z.string().min(1).max(100),
  status: z.enum(["draft", "running", "concluded", "adopted", "reverted"]).optional(),
  resultSnapshot: metricRecordSchema.optional(),
  conclusion: z.string().trim().max(10_000).optional(),
}).refine((value) => value.status !== undefined || value.resultSnapshot !== undefined || value.conclusion !== undefined, {
  message: "At least one experiment field is required.",
});

export const notificationPreferenceSchema = z.object({
  scopeType: z.enum(["user", "team", "view"]),
  scopeId: z.string().uuid().optional(),
  outcome: z.enum(["sle_warning", "sle_breach", "wip_violation", "wip_override_overdue", "fixed_date_risk", "bottleneck", "blocker_escalation", "stale_work", "review_reminder", "report_delivery", "view_updates"]),
  channel: z.enum(["in_app", "slack", "email"]),
  enabled: z.boolean(),
}).superRefine((value, context) => {
  if (value.scopeType === "user" && value.scopeId) context.addIssue({ code: "custom", path: ["scopeId"], message: "User preferences do not accept a scopeId." });
  if (value.scopeType !== "user" && !value.scopeId) context.addIssue({ code: "custom", path: ["scopeId"], message: "A team or view scopeId is required." });
});

export type TransitionIssueInput = z.infer<typeof transitionIssueSchema>;
export type KanbanPolicyInput = z.infer<typeof kanbanPolicyInputSchema>;
export type ForecastInput = z.infer<typeof forecastSchema>;
