import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { setDbRequestContext } from "@/lib/db-context";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { enforceIntegrationRequestQuota } from "@/lib/request-quota";
import { normalizedPayloadHash } from "@/lib/api";
import { extractSlackDemandTitle } from "./demand-signal";
import {
  normalizedGitLabWebhookSchema,
  normalizedSlackWebhookSchema,
  type NormalizedIntegrationArtifact,
  type NormalizedSlackWebhook,
} from "./contracts";

type WebhookInput = { provider: "gitlab" | "slack"; workspaceId: string; providerEventId: string; payload: unknown; normalized: Record<string, unknown>; requestId: string; verificationResult?: string };

export const slackActionValueSchema = z.object({
  action: z.literal("issue.transition"),
  issueId: z.string().min(1).max(100),
  toStateId: z.string().min(1).max(100),
  expectedVersion: z.number().int().positive(),
  confirmed: z.literal(true),
  reason: z.string().trim().max(500).optional(),
  override: z.object({ limitIds: z.array(z.string().min(1)).min(1), reason: z.string().trim().min(1).max(500) }).optional(),
});

function unavailable(message: string): never { throw Object.assign(new Error(message), { code: "CONFIGURATION_INVALID" }); }

export async function persistWebhookEvent(input: WebhookInput) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { status: "persistence_disabled", providerEventId: input.providerEventId } as const;
  if (!input.workspaceId) unavailable("Webhook workspace routing is not configured.");
  const payloadHash = normalizedPayloadHash(input.payload);
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const integration = await tx.integration.findFirst({ where: { workspaceId: input.workspaceId, provider: input.provider, status: "active" }, select: { id: true, config: true } });
    if (!integration) unavailable(`No active ${input.provider} integration is configured for this workspace.`);
    await enforceIntegrationRequestQuota(tx, input.workspaceId, integration.id, Number(process.env.CURVE_INTEGRATION_REQUESTS_PER_MINUTE ?? 1_200));
    await tx.$executeRaw(Prisma.sql`select pg_advisory_xact_lock(hashtextextended(${`${integration.id}:${input.providerEventId}`}, 0))`);
    const existing = await tx.webhookEvent.findUnique({ where: { integrationId_providerEventId: { integrationId: integration.id, providerEventId: input.providerEventId } } });
    if (existing) {
      if (existing.payloadHash !== payloadHash) throw Object.assign(new Error("A provider event ID was received with a different payload."), { code: "CONFLICT", details: { providerEventId: input.providerEventId } });
      return { status: "duplicate", providerEventId: input.providerEventId, webhookEventId: existing.id } as const;
    }
    const receivedAt = new Date();
    const selfNoise = input.provider === "slack" && isSlackSelfNoise(normalizedSlackWebhookSchema.parse(input.normalized), integration.config);
    const normalized = selfNoise ? { ...input.normalized, selfGenerated: true } : input.normalized;
    const event = await tx.webhookEvent.create({
      data: {
        workspaceId: input.workspaceId,
        integrationId: integration.id,
        providerEventId: input.providerEventId,
        payloadHash,
        normalizedPayload: JSON.parse(JSON.stringify(normalized)) as Prisma.InputJsonValue,
        verificationResult: input.verificationResult ?? "verified",
        verifiedAt: receivedAt,
        receivedAt,
        status: selfNoise ? "completed" : "pending",
        processedAt: selfNoise ? receivedAt : undefined,
      },
    });
    if (selfNoise) return { status: "suppressed", providerEventId: input.providerEventId, webhookEventId: event.id } as const;
    await tx.outboxEvent.create({ data: { workspaceId: input.workspaceId, eventType: "integration.webhook.received", aggregateType: "webhook_event", aggregateId: event.id, payload: { provider: input.provider, providerEventId: input.providerEventId, webhookEventId: event.id, normalized: input.normalized, requestId: input.requestId } as Prisma.InputJsonValue, deduplicationKey: `webhook:${integration.id}:${input.providerEventId}` } });
    return { status: "accepted", providerEventId: input.providerEventId, webhookEventId: event.id } as const;
  });
}

export async function listIntegrationHealth(actor: TransitionActor) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return [];
  const prisma = getPrisma();
  const integrations = await prisma.integration.findMany({ where: { workspaceId: actor.workspaceId }, select: { id: true, provider: true, status: true, encryptedCredentialRef: true, ownerId: true, scopes: true, lastSuccessAt: true, lastFailureAt: true, lastErrorClass: true, cursor: true, secretRotationDueAt: true, webhookEvents: { orderBy: { receivedAt: "desc" }, take: 5, select: { id: true, providerEventId: true, status: true, attempts: true, receivedAt: true, processedAt: true, verificationResult: true, verifiedAt: true, failureClass: true, errorMessage: true } } }, orderBy: { provider: "asc" } });
  const deliveries = integrations.length
    ? await prisma.integrationDeliveryReceipt.findMany({
      where: { workspaceId: actor.workspaceId, integrationId: { in: integrations.map((integration) => integration.id) } },
      orderBy: { updatedAt: "desc" },
      take: 50,
    })
    : [];
  return integrations.map((integration) => {
    const latest = integration.webhookEvents[0];
    const scopeValues = Array.isArray(integration.scopes) ? integration.scopes.filter((scope): scope is string => typeof scope === "string") : [];
    const degraded = Boolean(integration.lastFailureAt && (!integration.lastSuccessAt || integration.lastFailureAt > integration.lastSuccessAt));
    const rotationOverdue = Boolean(integration.secretRotationDueAt && integration.secretRotationDueAt <= new Date());
    const latestFailed = latest?.status === "failed" || latest?.status === "dead_letter";
    const health = !integration.encryptedCredentialRef
      ? "needs_configuration"
      : degraded || latestFailed || rotationOverdue
        ? "degraded"
        : latest && (latest.status === "pending" || latest.status === "processing")
          ? "processing"
          : "healthy";
    const recentDeliveries = deliveries
      .filter((delivery) => delivery.integrationId === integration.id)
      .slice(0, 5)
      .map((delivery) => ({
        id: delivery.id,
        provider: delivery.provider,
        outcome: delivery.outcome,
        status: delivery.status,
        responseClass: delivery.responseClass,
        providerMessageId: delivery.providerMessageId,
        attempts: delivery.attempts,
        retryAt: delivery.retryAt?.toISOString() ?? null,
        deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
        deadLetterAt: delivery.deadLetterAt?.toISOString() ?? null,
        lastErrorClass: delivery.lastErrorClass,
        replayAvailable: delivery.status === "failed" || delivery.status === "dead_letter",
      }));
    return { id: integration.id, provider: integration.provider, status: integration.status, health, ownerId: integration.ownerId, scopes: scopeValues, credentialConfigured: Boolean(integration.encryptedCredentialRef), lastSuccessAt: integration.lastSuccessAt?.toISOString(), lastFailureAt: integration.lastFailureAt?.toISOString(), lastErrorClass: integration.lastErrorClass, cursor: integration.cursor, secretRotationDueAt: integration.secretRotationDueAt?.toISOString(), rotationOverdue, lastWebhook: latest ? { id: latest.id, providerEventId: latest.providerEventId, status: latest.status, attempts: latest.attempts, receivedAt: latest.receivedAt.toISOString(), processedAt: latest.processedAt?.toISOString(), verificationResult: latest.verificationResult, verifiedAt: latest.verifiedAt?.toISOString(), failureClass: latest.failureClass } : null, recentWebhooks: integration.webhookEvents.map((event) => ({ id: event.id, providerEventId: event.providerEventId, status: event.status, attempts: event.attempts, receivedAt: event.receivedAt.toISOString(), processedAt: event.processedAt?.toISOString(), verificationResult: event.verificationResult, verifiedAt: event.verifiedAt?.toISOString(), failureClass: event.failureClass, replayAvailable: event.status === "failed" || event.status === "dead_letter" })), recentDeliveries };
  });
}

export async function resolveSlackActor(workspaceId: string, slackUserId: string, slackTeamId?: string): Promise<TransitionActor> {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") throw Object.assign(new Error("Slack action identity mapping requires Postgres persistence."), { code: "CONFIGURATION_INVALID" });
  setDbRequestContext({ workspaceId });
  const prisma = getPrisma();
  const integration = await prisma.integration.findFirst({ where: { workspaceId, provider: "slack", status: "active" }, select: { config: true } });
  const config = integration?.config && typeof integration.config === "object" && !Array.isArray(integration.config) ? integration.config as Record<string, unknown> : {};
  if (typeof config.slackTeamId === "string" && slackTeamId && config.slackTeamId !== slackTeamId) throw Object.assign(new Error("The Slack team is not configured for this workspace."), { code: "FORBIDDEN" });
  const mapping = config.userMappings && typeof config.userMappings === "object" && !Array.isArray(config.userMappings) ? config.userMappings as Record<string, unknown> : {};
  const userId = typeof mapping[slackUserId] === "string" ? mapping[slackUserId] : undefined;
  if (!userId) throw Object.assign(new Error("The Slack user is not mapped to an active Curve workspace member."), { code: "FORBIDDEN" });
  const membership = await prisma.membership.findFirst({ where: { workspaceId, userId, status: "active" }, select: { userId: true, role: true } });
  if (!membership) throw Object.assign(new Error("The Slack user is not an active Curve workspace member."), { code: "FORBIDDEN" });
  setDbRequestContext({ userId: membership.userId, workspaceId });
  const teamMemberships = await prisma.teamMembership.findMany({ where: { userId: membership.userId, team: { workspaceId } }, select: { teamId: true, role: true } });
  return { userId: membership.userId, workspaceId, role: membership.role, teamIds: teamMemberships.map((entry) => entry.teamId), teamRoles: Object.fromEntries(teamMemberships.map((entry) => [entry.teamId, entry.role])) };
}

export async function listWebhookEvents(actor: TransitionActor, integrationId: string) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return [];
  const prisma = getPrisma();
  const integration = await prisma.integration.findFirst({ where: { id: integrationId, workspaceId: actor.workspaceId }, select: { id: true } });
  if (!integration) throw Object.assign(new Error("Integration was not found."), { code: "NOT_FOUND" });
  return prisma.webhookEvent.findMany({ where: { integrationId, workspaceId: actor.workspaceId }, orderBy: { receivedAt: "desc" }, take: 100, select: { id: true, providerEventId: true, status: true, attempts: true, receivedAt: true, processedAt: true, verificationResult: true, verifiedAt: true, failureClass: true } });
}

export async function listIntegrationArtifacts(actor: TransitionActor, integrationId: string) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return [];
  const prisma = getPrisma();
  const integration = await prisma.integration.findFirst({ where: { id: integrationId, workspaceId: actor.workspaceId }, select: { id: true } });
  if (!integration) throw Object.assign(new Error("Integration was not found."), { code: "NOT_FOUND" });
  return prisma.integrationArtifact.findMany({
    where: { workspaceId: actor.workspaceId, integrationId },
    orderBy: [{ occurredAt: "desc" }, { updatedAt: "desc" }],
    take: 200,
  });
}

export async function replayWebhookEvent(actor: TransitionActor, integrationId: string, webhookEventId: string, requestId: string, idempotencyKey?: string) {
  if (actor.role === "member") throw Object.assign(new Error("A manager or administrator is required to replay webhook events."), { code: "FORBIDDEN" });
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { status: "persistence_disabled", webhookEventId } as const;
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ integrationId, webhookEventId })).digest("hex");
    if (idempotencyKey) {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
      if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); }
    }
    const integration = await tx.integration.findFirst({ where: { id: integrationId, workspaceId: actor.workspaceId }, select: { id: true, provider: true } });
    if (!integration) throw Object.assign(new Error("Integration was not found."), { code: "NOT_FOUND" });
    const event = await tx.webhookEvent.findFirst({ where: { id: webhookEventId, integrationId, workspaceId: actor.workspaceId }, select: { id: true, providerEventId: true, attempts: true } });
    if (!event) throw Object.assign(new Error("Webhook event was not found."), { code: "NOT_FOUND" });
    const original = await tx.outboxEvent.findUnique({ where: { deduplicationKey: `webhook:${integration.id}:${event.providerEventId}` }, select: { payload: true } });
    if (!original) throw Object.assign(new Error("The original webhook payload is unavailable for replay."), { code: "CONFLICT" });
    const replayKey = `webhook-replay:${event.id}:${event.attempts + 1}`;
    const replay = await tx.outboxEvent.upsert({ where: { deduplicationKey: replayKey }, update: {}, create: { workspaceId: actor.workspaceId, eventType: "integration.webhook.received", aggregateType: "webhook_event", aggregateId: event.id, payload: original.payload as Prisma.InputJsonValue, deduplicationKey: replayKey } });
    const updated = await tx.webhookEvent.update({ where: { id: event.id }, data: { status: "pending", processedAt: null, failureClass: null, errorMessage: null } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "integration.webhook.replayed", newValue: { integrationId, webhookEventId: event.id, replayId: replay.id, provider: integration.provider }, requestId } });
    if (idempotencyKey) {
      await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify({ id: updated.id, replayId: replay.id, status: "queued" })) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    }
    return { status: "queued" as const, webhookEventId: updated.id, replayId: replay.id };
  });
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown, maximum = 500) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maximum) : undefined;
}

function urlValue(value: unknown) {
  const candidate = stringValue(value, 2_000);
  if (!candidate) return undefined;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function isoValue(value: unknown) {
  const candidate = stringValue(value, 100);
  if (!candidate) return undefined;
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

function uniqueArtifacts(artifacts: NormalizedIntegrationArtifact[]) {
  const seen = new Set<string>();
  return artifacts.filter((artifact) => {
    const key = `${artifact.kind}:${artifact.externalId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function normalizeGitLabWebhook(payload: Record<string, unknown>) {
  const project = payload.project && typeof payload.project === "object" ? payload.project as Record<string, unknown> : {};
  const object = payload.object_attributes && typeof payload.object_attributes === "object" ? payload.object_attributes as Record<string, unknown> : {};
  const user = payload.user && typeof payload.user === "object" ? payload.user as Record<string, unknown> : {};
  const commits = Array.isArray(payload.commits) ? payload.commits.map(record) : [];
  const event = String(payload.object_kind ?? payload.event_name ?? "unknown").trim().slice(0, 80) || "unknown";
  const projectId = project.id !== undefined ? String(project.id).slice(0, 240) : undefined;
  const projectUrl = urlValue(project.web_url);
  const repositoryPath = stringValue(project.path_with_namespace, 500);
  const ref = stringValue(payload.ref ?? object.ref, 500);
  const branchName = ref?.replace(/^refs\/heads\//, "");
  const issueAction = typeof object.action === "string" && ["open", "reopen"].includes(object.action.toLowerCase()) ? object.action.toLowerCase() : undefined;
  const demandTitle = event === "issue" && issueAction && typeof object.title === "string" ? object.title.trim().replace(/\s+/g, " ").slice(0, 240) : undefined;
  const identifiers = typeof object.title === "string" || typeof object.description === "string"
    ? Array.from(new Set(`${object.title ?? ""} ${object.description ?? ""}`.match(/[A-Z][A-Z0-9]{1,9}-\d+/g) ?? [])).slice(0, 100)
    : [];
  const artifacts: NormalizedIntegrationArtifact[] = [];
  if (projectId) artifacts.push({
    kind: "repository",
    externalId: projectId,
    repositoryExternalId: projectId,
    url: projectUrl,
    ref: stringValue(project.default_branch, 500),
    metadata: { path: repositoryPath ?? null },
  });
  if (projectId && branchName) artifacts.push({
    kind: "branch",
    externalId: `${projectId}:branch:${branchName}`,
    parentExternalId: projectId,
    repositoryExternalId: projectId,
    ref: branchName,
    url: projectUrl ? `${projectUrl.replace(/\/$/, "")}/-/tree/${encodeURIComponent(branchName)}` : undefined,
    metadata: {},
  });
  for (const commit of commits.slice(0, 100)) {
    const commitId = stringValue(commit.id, 240);
    if (!commitId || !projectId) continue;
    artifacts.push({
      kind: "commit",
      externalId: `${projectId}:commit:${commitId}`,
      parentExternalId: branchName ? `${projectId}:branch:${branchName}` : projectId,
      repositoryExternalId: projectId,
      ref: branchName,
      url: urlValue(commit.url) ?? (projectUrl ? `${projectUrl.replace(/\/$/, "")}/-/commit/${commitId}` : undefined),
      occurredAt: isoValue(commit.timestamp),
      metadata: { sha: commitId },
    });
  }
  if (event === "merge_request" && projectId && object.iid !== undefined) {
    const iid = String(object.iid).slice(0, 240);
    artifacts.push({
      kind: "merge_request",
      externalId: `${projectId}:merge_request:${iid}`,
      parentExternalId: projectId,
      repositoryExternalId: projectId,
      ref: stringValue(object.source_branch, 500),
      status: stringValue(object.state ?? object.action, 80),
      url: urlValue(object.url),
      occurredAt: isoValue(object.updated_at ?? object.created_at),
      metadata: {
        iid,
        targetBranch: stringValue(object.target_branch, 500) ?? null,
        action: stringValue(object.action, 80) ?? null,
      },
    });
  }
  if (event === "pipeline" && projectId && object.id !== undefined) {
    const pipelineId = String(object.id).slice(0, 240);
    artifacts.push({
      kind: "pipeline",
      externalId: `${projectId}:pipeline:${pipelineId}`,
      parentExternalId: projectId,
      repositoryExternalId: projectId,
      ref: stringValue(object.ref, 500),
      status: stringValue(object.status, 80),
      url: urlValue(object.url),
      occurredAt: isoValue(object.finished_at ?? object.updated_at ?? object.created_at),
      metadata: { pipelineId, source: stringValue(object.source, 80) ?? null },
    });
  }
  if ((event === "deployment" || event === "deployment_status") && projectId && object.id !== undefined) {
    const deploymentId = String(object.id).slice(0, 240);
    const environment = record(object.environment);
    artifacts.push({
      kind: "deployment",
      externalId: `${projectId}:deployment:${deploymentId}`,
      parentExternalId: projectId,
      repositoryExternalId: projectId,
      ref: stringValue(object.ref, 500),
      status: stringValue(object.status, 80),
      url: urlValue(object.url),
      occurredAt: isoValue(object.finished_at ?? object.updated_at ?? object.created_at),
      metadata: {
        deploymentId,
        environment: stringValue(environment.name ?? object.environment, 240) ?? null,
      },
    });
  }
  if (event === "issue" && projectId && object.iid !== undefined) {
    const iid = String(object.iid).slice(0, 240);
    artifacts.push({
      kind: "issue",
      externalId: `${projectId}:issue:${iid}`,
      parentExternalId: projectId,
      repositoryExternalId: projectId,
      status: stringValue(object.state ?? object.action, 80),
      url: urlValue(object.url),
      occurredAt: isoValue(object.updated_at ?? object.created_at),
      metadata: { iid, action: stringValue(object.action, 80) ?? null },
    });
  }
  return normalizedGitLabWebhookSchema.parse({
    event,
    projectId,
    projectUrl,
    repositoryPath,
    userId: user.id !== undefined ? String(user.id) : payload.user_id !== undefined ? String(payload.user_id) : undefined,
    issueIdentifiers: identifiers,
    ...(event === "merge_request" && object.iid ? { mergeRequestId: String(object.iid) } : {}),
    ...(event === "merge_request" && object.state ? { mergeRequestState: String(object.state) } : {}),
    ...(event === "merge_request" && urlValue(object.url) ? { mergeRequestUrl: urlValue(object.url) } : {}),
    ...(event === "issue" && object.iid ? { issueId: String(object.iid) } : {}),
    ...(event === "issue" && issueAction ? { issueAction } : {}),
    ...(event === "issue" && urlValue(object.url) ? { issueUrl: urlValue(object.url) } : {}),
    ...(demandTitle ? { demandTitle } : {}),
    ref,
    commitIds: commits.map((commit) => stringValue(commit.id, 240)).filter((value): value is string => Boolean(value)).slice(0, 100),
    artifacts: uniqueArtifacts(artifacts),
  });
}

export function normalizeSlackWebhook(payload: Record<string, unknown>) {
  const event = payload.event && typeof payload.event === "object" ? payload.event as Record<string, unknown> : payload;
  const text = typeof event.text === "string" ? event.text : "";
  const demandTitle = extractSlackDemandTitle(text);
  const subtype = stringValue(event.subtype, 80);
  const botId = stringValue(event.bot_id, 240);
  const appId = stringValue(event.app_id, 240);
  return normalizedSlackWebhookSchema.parse({
    eventId: typeof payload.event_id === "string" ? payload.event_id : undefined,
    eventType: String(event.type ?? payload.type ?? "unknown"),
    teamId: typeof payload.team_id === "string" ? payload.team_id : undefined,
    channelId: typeof event.channel === "string" ? event.channel : undefined,
    threadId: typeof event.thread_ts === "string" ? event.thread_ts : typeof event.ts === "string" ? event.ts : undefined,
    userId: typeof event.user === "string" ? event.user : undefined,
    issueIdentifiers: text.match(/[A-Z][A-Z0-9]{1,9}-\d+/g) ?? [],
    textHash: createHash("sha256").update(text).digest("hex"),
    ...(demandTitle ? { demandTitle } : {}),
    botId,
    appId,
    subtype,
    selfGenerated: Boolean(botId || appId || subtype === "bot_message"),
  });
}

export function isSlackSelfNoise(normalized: NormalizedSlackWebhook, config: unknown) {
  const settings = record(config);
  const botUserId = stringValue(settings.botUserId, 240);
  const botId = stringValue(settings.botId, 240);
  const appId = stringValue(settings.appId, 240);
  return normalized.selfGenerated
    || Boolean(botUserId && normalized.userId === botUserId)
    || Boolean(botId && normalized.botId === botId)
    || Boolean(appId && normalized.appId === appId);
}
