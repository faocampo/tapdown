import { z } from "zod";

export const integrationProviderSchema = z.enum(["gitlab", "slack"]);
export const integrationArtifactKindSchema = z.enum([
  "repository",
  "branch",
  "commit",
  "merge_request",
  "pipeline",
  "deployment",
  "issue",
]);

export const normalizedIntegrationArtifactSchema = z.object({
  kind: integrationArtifactKindSchema,
  externalId: z.string().trim().min(1).max(240),
  parentExternalId: z.string().trim().min(1).max(240).optional(),
  repositoryExternalId: z.string().trim().min(1).max(240).optional(),
  ref: z.string().trim().min(1).max(500).optional(),
  status: z.string().trim().min(1).max(80).optional(),
  url: z.string().url().max(2_000).optional(),
  occurredAt: z.string().datetime().optional(),
  metadata: z.record(z.string().max(80), z.union([
    z.string().max(500),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(z.string().max(240)).max(100),
  ])).default({}),
}).strict();

export const normalizedGitLabWebhookSchema = z.object({
  event: z.string().trim().min(1).max(80),
  projectId: z.string().max(240).optional(),
  projectUrl: z.string().url().max(2_000).optional(),
  repositoryPath: z.string().max(500).optional(),
  userId: z.string().max(240).optional(),
  issueIdentifiers: z.array(z.string().regex(/^[A-Z][A-Z0-9]{1,9}-\d+$/)).max(100).default([]),
  mergeRequestId: z.string().max(240).optional(),
  mergeRequestState: z.string().max(80).optional(),
  mergeRequestUrl: z.string().url().max(2_000).optional(),
  issueId: z.string().max(240).optional(),
  issueAction: z.enum(["open", "reopen"]).optional(),
  issueUrl: z.string().url().max(2_000).optional(),
  demandTitle: z.string().trim().min(1).max(240).optional(),
  ref: z.string().max(500).optional(),
  commitIds: z.array(z.string().max(240)).max(100).default([]),
  artifacts: z.array(normalizedIntegrationArtifactSchema).max(250).default([]),
}).strict();

export const normalizedSlackWebhookSchema = z.object({
  eventId: z.string().max(240).optional(),
  eventType: z.string().trim().min(1).max(80),
  teamId: z.string().max(240).optional(),
  channelId: z.string().max(240).optional(),
  threadId: z.string().max(240).optional(),
  userId: z.string().max(240).optional(),
  botId: z.string().max(240).optional(),
  appId: z.string().max(240).optional(),
  subtype: z.string().max(80).optional(),
  issueIdentifiers: z.array(z.string().regex(/^[A-Z][A-Z0-9]{1,9}-\d+$/)).max(100).default([]),
  textHash: z.string().regex(/^[0-9a-f]{64}$/),
  demandTitle: z.string().trim().min(1).max(240).optional(),
  selfGenerated: z.boolean().default(false),
}).strict();

export const slackDeliveryPayloadSchema = z.object({
  channelId: z.string().trim().min(1).max(240),
  threadTs: z.string().trim().min(1).max(240).optional(),
  text: z.string().trim().min(1).max(4_000),
  outcome: z.string().trim().min(1).max(120),
  teamId: z.string().uuid().optional(),
  recipientId: z.string().uuid().optional(),
  scopeType: z.enum(["user", "team", "view", "cadence"]).optional(),
  scopeId: z.string().uuid().optional(),
  actionUrl: z.string().max(2_000).optional(),
  correlationId: z.string().max(128).optional(),
}).strict();

export const integrationDeliveryReceiptSchema = z.object({
  id: z.string(),
  provider: integrationProviderSchema,
  outcome: z.string(),
  status: z.enum(["pending", "processing", "delivered", "failed", "dead_letter"]),
  responseClass: z.string().nullable().optional(),
  providerMessageId: z.string().nullable().optional(),
  attempts: z.number().int().nonnegative(),
  retryAt: z.string().datetime().nullable().optional(),
  deliveredAt: z.string().datetime().nullable().optional(),
  deadLetterAt: z.string().datetime().nullable().optional(),
  lastErrorClass: z.string().nullable().optional(),
  replayAvailable: z.boolean(),
}).strict();

export const integrationArtifactReadSchema = z.object({
  id: z.string().uuid(),
  integrationId: z.string().uuid(),
  provider: integrationProviderSchema,
  kind: integrationArtifactKindSchema,
  externalId: z.string(),
  parentExternalId: z.string().nullable(),
  repositoryExternalId: z.string().nullable(),
  ref: z.string().nullable(),
  status: z.string().nullable(),
  url: z.string().nullable(),
  occurredAt: z.string().datetime().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();

export const integrationDeliveryReplayResponseSchema = z.object({
  status: z.enum(["queued", "persistence_disabled"]),
  deliveryId: z.string(),
  replayOutboxEventId: z.string().uuid().optional(),
}).strict();

export type NormalizedIntegrationArtifact = z.infer<typeof normalizedIntegrationArtifactSchema>;
export type NormalizedGitLabWebhook = z.infer<typeof normalizedGitLabWebhookSchema>;
export type NormalizedSlackWebhook = z.infer<typeof normalizedSlackWebhookSchema>;
export type SlackDeliveryPayload = z.infer<typeof slackDeliveryPayloadSchema>;
